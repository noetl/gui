#!/usr/bin/env bash
# Build the arm64 NoETL GUI image natively on the Spark box (aarch64, rootless
# podman) and join it with the amd64 image that the "Build image on Release"
# GitHub workflow pushed, so the release tags become multi-arch.
#
# Usage:
#   printf '%s\n' "$TOKEN" | build-arm64-spark.sh <tag like v1.15.0> [--aliases]
#   build-arm64-spark.sh <tag like v1.15.0> [--aliases] --dry-run
#
#   --aliases  also move :MAJOR.MINOR, :MAJOR and :latest to the joined list.
#              Use it only for the newest release. Refused (exit 13,
#              reason=not-latest-release) unless the tag is the latest GitHub
#              release of noetl/gui. That is checked before the build, right
#              before EACH alias push and once more after the last one. If a
#              newer release appears mid-run, the script stops there: that
#              release's CI build re-pushes the aliases itself minutes later, so
#              a transient move is self-correcting; then run this script for
#              the newer tag. There is no repair logic.
#   --dry-run  print the podman/git/curl commands that would run and exit.
#              Needs neither podman nor a token, and does not read stdin.
#
# Token: ONLY the first line of stdin, which must be a pipe or file (not a
# TTY). There is no environment variable or argument for it. It is read by a
# shell builtin before anything else runs, stdin is then reopened on
# /dev/null, and the token lives in an unexported shell variable that is
# cleared after `podman login --password-stdin` (throwaway authfile, deleted on
# exit). It is never printed, logged, exported or put on a command line.
# User: env GHCR_USER (default kadyapam).
#
# Registries: if CONTAINERS_REGISTRIES_CONF is unset or empty and
# ~/builds/noetl-arm64/registries.conf is a readable file, it is exported for
# podman, so short names like nginx:1.27-alpine and node:20-alpine resolve
# (that file sets unqualified-search-registries = ["docker.io"]). Set
# CONTAINERS_REGISTRIES_CONF yourself to override; a set value is never
# changed. The config in effect is logged (also in --dry-run).
#
# Typical run from a workstation (script, lock, work dirs and logs all live in
# ~/builds/gui-arm64/ on the Spark box):
#   ssh kadyapam@spark-734e 'mkdir -p ~/builds/gui-arm64'
#   scp scripts/build-arm64-spark.sh kadyapam@spark-734e:builds/gui-arm64/
#   # --aliases only when v1.15.0 is the newest release:
#   printf '%s\n' "$TOK" | ssh kadyapam@spark-734e 'bash ~/builds/gui-arm64/build-arm64-spark.sh v1.15.0 --aliases'
#
# Flow: build :TAG-arm64 (clone and build run with umask 022, and the clone is
# made go+rX, so nginx can read every file), check that every file under
# /usr/share/nginx/html in the image is world-readable, push :TAG-arm64,
# re-push the workflow's amd64 image as :TAG-amd64, join both into a local
# manifest list, push it to the staging tag :TAG-multiarch and verify it in
# the registry (amd64 + arm64, digests of the two pushed images).
# Then promote one tag at a time, verifying each right after its push (both
# archs, both image digests, list digest reported by that push equal to the staged one): :X.Y.Z,
# then with --aliases :X.Y, :X, :latest, and the canonical :TAG LAST. The
# first failure stops the run with reason=promote-<tag>.
# Every intermediate state is a valid image: a tag is either still the
# workflow's amd64-only image or the multi-arch list for the same release.
# Nothing is deleted, :TAG-amd64 stays as the rollback source, and a re-run
# converges. Promotion replaces the workflow's index, so the CI provenance
# attestation and the exact amd64 index digest are not kept in joined tags.
#
# Exit codes. Exactly one RESULT line is printed (RESULT pushed|dry-run|help
# ... or RESULT failed reason=...) as the last stdout line and, once the log is
# open, in the log, unless the shell is killed with SIGKILL. Write errors on a
# closed stdout are ignored for it, so it still reaches the log.
#   0 pushed / dry-run / help   7 git clone failed           13 not the latest release
#   1 unexpected error          8 arm64 build/arch/file-mode 129/130/143 interrupted
#   2 usage/invalid tag         9 arm64 push failed              (HUP/INT/TERM)
#   3 missing prereqs          10 amd64 image step failed
#   4 no token                 11 manifest join/push failed
#   5 another build holds lock 12 registry verification failed
#   6 registry login failed
# Logs: with GNU tee (--output-error) the output goes to stdout and the log.
# Without it, progress goes only to the log and stdout gets the RESULT line.
set +x
# 077 protects the lock, the log, the authfile dir and the work dir root.
# git clone and podman build run with umask 022 (run_open) so the image does
# not ship files the nginx user cannot read.
umask 077
set +a
set -Eeuo pipefail

# --- RESULT contract, cleanup and traps (builtins only, nothing spawned) -----
RESULT_DONE=0
RESULT_FD=""
CLEAN_AUTH_DIR=""
CLEAN_WORK_DIR=""

emit_result() {
  # Print the RESULT line exactly once, to stdout (the tee to the log, or the
  # log itself) and, when stdout goes only to the log, to the saved original
  # stdout on fd 8. A closed stdout must neither kill the shell nor keep the
  # line out of the log: SIGPIPE is ignored and write errors are dropped.
  if [[ "$RESULT_DONE" -eq 1 ]]; then return 0; fi
  RESULT_DONE=1
  trap '' PIPE
  printf 'RESULT %s\n' "$*" 2>/dev/null || true
  if [[ -n "$RESULT_FD" ]]; then
    printf 'RESULT %s\n' "$*" >&8 2>/dev/null || true
  fi
}

result_fail() {
  # $1 exit code, $2 reason (no spaces)
  emit_result "failed reason=$2"
  exit "$1"
}

# shellcheck disable=SC2329 # invoked from a trap
cleanup() {
  cd / || true
  if [[ -n "$CLEAN_AUTH_DIR" ]]; then rm -rf -- "$CLEAN_AUTH_DIR" || true; CLEAN_AUTH_DIR=""; fi
  if [[ -n "$CLEAN_WORK_DIR" ]]; then rm -rf -- "$CLEAN_WORK_DIR" || true; CLEAN_WORK_DIR=""; fi
}

# shellcheck disable=SC2329 # invoked from a trap
on_err() {
  local rc=$?
  # In a $(...) or pipeline subshell let the status propagate to the main
  # shell, which reports it (once) if nothing there handles it.
  if [[ "$BASH_SUBSHELL" -ne 0 ]]; then return "$rc"; fi
  trap - ERR
  emit_result "failed reason=unexpected line=$1"
  exit 1
}

# shellcheck disable=SC2329 # invoked from a trap
on_signal() {
  # $1 exit code
  trap - ERR INT TERM HUP
  cleanup
  emit_result "failed reason=interrupted"
  exit "$1"
}

# shellcheck disable=SC2329 # invoked from a trap
on_exit() {
  local rc=$?
  trap - ERR
  cleanup
  emit_result "failed reason=unexpected exit=${rc}"
}

trap 'on_err "$LINENO"' ERR
trap 'on_signal 129' HUP
trap 'on_signal 130' INT
trap 'on_signal 143' TERM
trap on_exit EXIT

# --- token: first line of stdin, read before any child process exists -------
# GHCR_TOKEN is not an input; drop it (and any inherited `token`) so no child
# can inherit them through the environment.
unset GHCR_TOKEN token
token=""
READ_STDIN=1
for arg in "$@"; do
  case "$arg" in -h|--help|--dry-run) READ_STDIN=0 ;; esac
done
STDIN_TTY=0
if [[ -t 0 ]]; then STDIN_TTY=1; fi
if [[ "$READ_STDIN" -eq 1 && "$STDIN_TTY" -eq 0 ]]; then
  IFS= read -r token || true
  token="${token%$'\r'}"
fi
exec 0</dev/null

# --- arguments ---------------------------------------------------------------
IMAGE="ghcr.io/noetl/gui"
REPO_URL="https://github.com/noetl/gui.git"
LATEST_URL="https://api.github.com/repos/noetl/gui/releases/latest"
# HOME may be unset (set -u): BUILD_ROOT is then empty and a real run stops
# with exit 3 (reason=no-home); a dry-run still prints its plan.
BUILD_ROOT=""
if [[ -n "${HOME:-}" ]]; then BUILD_ROOT="${HOME}/builds/gui-arm64"; fi
# User-level podman registries config, used when present (see the header).
SPARK_REGISTRIES_CONF=""
if [[ -n "${HOME:-}" ]]; then SPARK_REGISTRIES_CONF="${HOME}/builds/noetl-arm64/registries.conf"; fi

TAG=""
ALIASES=0
DRY_RUN=0

usage() {
  sed -n '2,/^set +x$/{/^set +x$/d;s/^# \{0,1\}//;p;}' "$0" >&2
}

for arg in "$@"; do
  case "$arg" in
    --aliases) ALIASES=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) token=""; usage; emit_result help; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; result_fail 2 usage ;;
    *)
      if [[ -n "$TAG" ]]; then echo "only one tag allowed" >&2; result_fail 2 usage; fi
      TAG="$arg"
      ;;
  esac
done

if [[ -z "$TAG" ]]; then
  echo "usage: build-arm64-spark.sh <vX.Y.Z> [--aliases] [--dry-run] (token on stdin)" >&2
  result_fail 2 usage
fi
if [[ ! "$TAG" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "invalid tag '$TAG': expected vMAJOR.MINOR.PATCH, e.g. v1.15.0" >&2
  result_fail 2 invalid-tag
fi
MAJOR="${BASH_REMATCH[1]}"
MINOR="${BASH_REMATCH[2]}"
VERSION="${TAG#v}"

GHCR_USER="${GHCR_USER:-kadyapam}"
if [[ ! "$GHCR_USER" =~ ^[A-Za-z0-9][A-Za-z0-9-]*$ ]]; then
  echo "invalid GHCR_USER" >&2
  result_fail 2 invalid-user
fi

if [[ "$DRY_RUN" -eq 0 ]]; then
  if [[ "$STDIN_TTY" -eq 1 ]]; then
    echo "no token: stdin is a terminal; pipe the token as the first line of stdin" >&2
    result_fail 4 no-token
  fi
  if [[ -z "$token" ]]; then
    echo "no token: pipe the token as the first line of stdin" >&2
    result_fail 4 no-token
  fi
fi

ARM_REF="${IMAGE}:${TAG}-arm64"
AMD_REF="${IMAGE}:${TAG}-amd64"
SRC_REF="${IMAGE}:${TAG}"
STAGE_TAG="${TAG}-multiarch"
LIST_NAME="localhost/noetl-gui-release:${TAG}"

ALIAS_TAGS=("${MAJOR}.${MINOR}" "$MAJOR" "latest")
ALL_TAGS="${TAG},${VERSION}"
if [[ "$ALIASES" -eq 1 ]]; then
  ALL_TAGS+=",${MAJOR}.${MINOR},${MAJOR},latest"
fi

# Print a command (shell-quoted) in dry-run mode, run it otherwise. Children
# never inherit the lock fd 9.
run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '+'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@" 9>&-
  fi
}

# Like run, but with umask 022, for everything that produces files that end up
# in the image (git clone, podman build).
run_open() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '+ (umask 022;'
    printf ' %q' "$@"
    printf ')\n'
  else
    ( umask 022; exec "$@" 9>&- )
  fi
}

# --- --aliases guard: TAG must be the latest GitHub release ------------------
latest_release_tag() {
  # stdout: tag_name of the latest release
  local body
  body="$(curl -fsSL --max-time 30 -H 'Accept: application/vnd.github+json' "$LATEST_URL" 9>&-)" || return 1
  if command -v python3 >/dev/null 2>&1; then
    printf '%s' "$body" | python3 -c 'import json,sys
print(json.load(sys.stdin)["tag_name"])' 9>&-
  else
    printf '%s' "$body" | grep -o '"tag_name"[[:space:]]*:[[:space:]]*"[^"]*"' \
      | head -n 1 | sed 's/.*"\([^"]*\)"$/\1/'
  fi
}

require_latest_release() {
  # $1 when (for the log)
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "# dry-run: would check (${1}) that ${TAG} is tag_name of ${LATEST_URL}, else exit 13"
    return 0
  fi
  local latest=""
  # The command substitution subshell closes the lock fd before doing anything.
  if ! latest="$(exec 9>&-; latest_release_tag)" || [[ -z "$latest" ]]; then
    echo "--aliases refused (${1}): could not read the latest release from ${LATEST_URL}" >&2
    result_fail 13 not-latest-release
  fi
  if [[ "$latest" != "$TAG" ]]; then
    echo "--aliases refused (${1}): latest release is '${latest}', not ${TAG}." >&2
    echo "The ${latest} release build re-pushes the alias tags itself; run this script for ${latest}." >&2
    result_fail 13 not-latest-release
  fi
  echo "# ${TAG} is the latest release (${1})"
}

if [[ "$DRY_RUN" -eq 1 ]]; then
  RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  AUTH_DIR="${RUNTIME_DIR}/gui-arm64.XXXXXX"
  WORK_DIR="${BUILD_ROOT}/work.XXXXXX"
  echo "# dry-run: tag=${TAG} version=${VERSION} aliases=${ALIASES} user=${GHCR_USER}"
  echo "# dry-run: token = first line of stdin (not read in dry-run)"
  echo "# dry-run: lock ${BUILD_ROOT:-<HOME unset>}/.lock, log ${BUILD_ROOT:-<HOME unset>}/${TAG}-<timestamp>.log"
else
  # --- prerequisites -------------------------------------------------------
  [[ -n "$BUILD_ROOT" ]] || { echo "HOME is not set: cannot place ~/builds/gui-arm64" >&2; result_fail 3 no-home; }
  prereqs=(podman git flock mktemp tee date id)
  if [[ "$ALIASES" -eq 1 ]]; then prereqs+=(curl); fi
  for cmd in "${prereqs[@]}"; do
    command -v "$cmd" >/dev/null 2>&1 || { echo "missing command: $cmd" >&2; result_fail 3 "missing-${cmd}"; }
  done

  # --- one build at a time, logs -------------------------------------------
  mkdir -p "$BUILD_ROOT"
  exec 9>"${BUILD_ROOT}/.lock"
  if ! flock -n 9; then
    echo "another gui-arm64 build is running (lock ${BUILD_ROOT}/.lock)" >&2
    result_fail 5 locked
  fi
  LOG_FILE="${BUILD_ROOT}/${TAG}-$(date -u +%Y%m%dT%H%M%SZ).log"
  if tee --output-error=warn-nopipe </dev/null >/dev/null 2>&1 9>&-; then
    # tee ignores the signals and a closed stdout (warn-nopipe), so the final
    # RESULT line still reaches the log after an ssh hangup; it does not hold
    # the lock.
    exec > >(trap '' HUP INT TERM PIPE; exec tee -a --output-error=warn-nopipe "$LOG_FILE" 9>&-) 2>&1
    echo "# log: ${LOG_FILE}"
  else
    # This tee cannot survive a closed stdout: write to the log directly and
    # send only the RESULT line to the original stdout (fd 8).
    exec 8>&1
    exec >>"$LOG_FILE" 2>&1
    RESULT_FD=8
    echo "# log: ${LOG_FILE} (tee has no --output-error: progress goes only to this log)"
  fi

  # --- throwaway authfile + work dir, removed on exit ----------------------
  RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  [[ -d "$RUNTIME_DIR" ]] || result_fail 3 no-runtime-dir
  AUTH_DIR="$(mktemp -d "${RUNTIME_DIR}/gui-arm64.XXXXXX")"
  CLEAN_AUTH_DIR="$AUTH_DIR"
  chmod 700 "$AUTH_DIR"
  WORK_DIR="$(mktemp -d "${BUILD_ROOT}/work.XXXXXX")"
  CLEAN_WORK_DIR="$WORK_DIR"
fi
AUTHFILE="${AUTH_DIR}/auth.json"
SRC_DIR="${WORK_DIR}/gui"

# --- registries config (builtins only; logged, also in dry-run) ---------------
# Rootless podman 4.9 on the Spark box has no unqualified-search registries,
# so short names such as nginx:1.27-alpine do not resolve. Use the user-level
# file when it exists, unless the caller set CONTAINERS_REGISTRIES_CONF.
if [[ -z "${CONTAINERS_REGISTRIES_CONF:-}" && -n "$SPARK_REGISTRIES_CONF" \
      && -f "$SPARK_REGISTRIES_CONF" && -r "$SPARK_REGISTRIES_CONF" ]]; then
  export CONTAINERS_REGISTRIES_CONF="$SPARK_REGISTRIES_CONF"
fi
if [[ -n "${CONTAINERS_REGISTRIES_CONF:-}" ]]; then
  echo "# registries config: CONTAINERS_REGISTRIES_CONF=${CONTAINERS_REGISTRIES_CONF}"
else
  echo "# registries config: default (podman system config)"
fi

if [[ "$ALIASES" -eq 1 ]]; then
  require_latest_release "before the build"
fi

# --- login (token only ever travels over a pipe from a shell builtin) --------
if [[ "$DRY_RUN" -eq 1 ]]; then
  printf "+ printf '%%s\\\\n' '<token from stdin, redacted>' | podman login ghcr.io -u %q --password-stdin --authfile %q\n" \
    "$GHCR_USER" "$AUTHFILE"
else
  if ! printf '%s\n' "$token" | podman login ghcr.io -u "$GHCR_USER" --password-stdin --authfile "$AUTHFILE" >/dev/null 9>&-; then
    token=""
    result_fail 6 login
  fi
  echo "# logged in to ghcr.io as ${GHCR_USER}"
fi
token=""

# --- source ------------------------------------------------------------------
run_open git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$TAG" "$REPO_URL" "$SRC_DIR" \
  || result_fail 7 clone
# Belt and braces: whatever the umask did, the build context is readable.
run chmod -R go+rX "$SRC_DIR" || result_fail 7 chmod-source
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "+ cd $(printf '%q' "$SRC_DIR")"
else
  cd "$SRC_DIR"
  [[ -f Dockerfile ]] || result_fail 7 no-dockerfile
fi

# Check the architecture of a local image.
check_arch() {
  # $1 image ref, $2 expected arch, $3 exit code, $4 reason
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "+ podman image inspect --format '{{.Architecture}}' $(printf '%q' "$1")   # expect: $2"
    return 0
  fi
  local got
  got="$(podman image inspect --format '{{.Architecture}}' "$1" 9>&-)" || result_fail "$3" "$4"
  if [[ "$got" != "$2" ]]; then
    echo "$1 has architecture '${got}', expected '$2'" >&2
    result_fail "$3" "$4"
  fi
  echo "# $1 architecture: ${got}"
}

# Read the digest `podman push --digestfile` wrote.
read_digest() {
  # $1 digest file, $2 name of the variable to set
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf -v "$2" '%s' "<digest in ${1##*/}>"
    return 0
  fi
  local d=""
  IFS= read -r d <"$1" || [[ -n "$d" ]] || return 1
  [[ "$d" =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
  printf -v "$2" '%s' "$d"
  echo "# pushed ${1##*/}: ${d}"
}

# nginx workers run as user nginx, and the entrypoint rewrites env-config.js
# and index.html in place (keeping their modes): every file under the web root
# must be world-readable and every directory world-searchable.
WEB_ROOT=/usr/share/nginx/html
# shellcheck disable=SC2016 # expanded by the container's sh, not here
MODE_CHECK='set -e; test -d "$1"; find "$1" ! -perm -004 -print; find "$1" -type d ! -perm -001 -print'
check_file_modes() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    run podman run --rm --pull=never --network=none --entrypoint /bin/sh "$ARM_REF" -c "$MODE_CHECK" sh "$WEB_ROOT"
    echo "# expect: no output, else exit 8 reason=bad-file-modes"
    return 0
  fi
  local bad
  if ! bad="$(podman run --rm --pull=never --network=none --entrypoint /bin/sh \
      "$ARM_REF" -c "$MODE_CHECK" sh "$WEB_ROOT" 9>&-)"; then
    echo "could not check the file modes under ${WEB_ROOT} in ${ARM_REF}" >&2
    result_fail 8 file-mode-check
  fi
  if [[ -n "$bad" ]]; then
    echo "${ARM_REF}: not readable by the nginx user (need o+r, dirs o+x):" >&2
    printf '%s\n' "$bad" >&2
    result_fail 8 bad-file-modes
  fi
  echo "# ${ARM_REF}: everything under ${WEB_ROOT} is world-readable"
}

# --- arm64: native build + push ----------------------------------------------
run_open podman build --platform linux/arm64 --pull=newer --layers \
  --build-arg "APP_VERSION=${TAG}" \
  -t "$ARM_REF" -f Dockerfile . \
  || result_fail 8 build-arm64
check_arch "$ARM_REF" arm64 8 arm64-arch-mismatch
check_file_modes
run podman push --authfile "$AUTHFILE" --digestfile "${WORK_DIR}/arm64.digest" "$ARM_REF" \
  || result_fail 9 push-arm64
read_digest "${WORK_DIR}/arm64.digest" ARM_DIGEST || result_fail 9 push-arm64-digest

# --- amd64: take it from the tag the workflow pushed, give it a stable tag ----
run podman pull --platform linux/amd64 --authfile "$AUTHFILE" "$SRC_REF" || result_fail 10 pull-amd64
check_arch "$SRC_REF" amd64 10 amd64-arch-mismatch
run podman tag "$SRC_REF" "$AMD_REF" || result_fail 10 tag-amd64
# Drop the local :TAG name so a later `podman manifest inspect` of :TAG can
# only resolve to the registry.
run podman untag "$AMD_REF" "$SRC_REF" || result_fail 10 untag-amd64
run podman push --authfile "$AUTHFILE" --digestfile "${WORK_DIR}/amd64.digest" "$AMD_REF" \
  || result_fail 10 push-amd64
read_digest "${WORK_DIR}/amd64.digest" AMD_DIGEST || result_fail 10 push-amd64-digest

# --- join into a local manifest list -----------------------------------------
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "+ podman manifest exists $(printf '%q' "$LIST_NAME") && podman manifest rm $(printf '%q' "$LIST_NAME")"
elif podman manifest exists "$LIST_NAME" 9>&-; then
  podman manifest rm "$LIST_NAME" >/dev/null 9>&- || result_fail 11 manifest-rm
fi
run podman manifest create "$LIST_NAME" || result_fail 11 manifest-create
run podman manifest add --authfile "$AUTHFILE" "$LIST_NAME" "docker://${AMD_REF}" || result_fail 11 manifest-add-amd64
run podman manifest add --authfile "$AUTHFILE" "$LIST_NAME" "docker://${ARM_REF}" || result_fail 11 manifest-add-arm64

push_list() {
  # $1 destination tag, $2 failure reason. Records the pushed list digest in
  # ${WORK_DIR}/list-<tag>.digest.
  run podman manifest push --all --authfile "$AUTHFILE" --digestfile "${WORK_DIR}/list-$1.digest" \
    "$LIST_NAME" "docker://${IMAGE}:$1" \
    || result_fail 11 "$2"
}

# --- verify what the registry serves for a tag --------------------------------
list_archs() {
  # stdin: manifest list JSON; stdout: comma-separated sorted architectures
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
d=json.load(sys.stdin)
print(",".join(sorted({m.get("platform",{}).get("architecture","") for m in d.get("manifests",[])} - {"", "unknown"})))' 9>&-
  else
    grep -o '"architecture"[[:space:]]*:[[:space:]]*"[a-z0-9]*"' \
      | sed 's/.*"\([a-z0-9]*\)"$/\1/' | grep -v '^unknown$' | sort -u | paste -sd, -
  fi
}

verify_fail() {
  # $1 tag, $2 stage (staging|promote), $3 what failed
  if [[ "$2" == staging ]]; then result_fail 12 "verify-staging-$3"; fi
  result_fail 12 "promote-$1"
}

verify_remote() {
  # $1 tag, $2 stage (staging|promote). Uses the prefix-less name: podman 4.9's
  # `manifest inspect` rejects docker:// but reads the registry for a name
  # that is not a local manifest list.
  local ref="${IMAGE}:$1" json archs d
  if [[ "$DRY_RUN" -eq 1 ]]; then
    run podman manifest inspect --authfile "$AUTHFILE" "$ref"
    echo "# expect: amd64 ${AMD_DIGEST} and arm64 ${ARM_DIGEST}"
    return 0
  fi
  if ! json="$(podman manifest inspect --authfile "$AUTHFILE" "$ref" 9>&-)"; then
    echo "could not inspect ${ref}" >&2
    verify_fail "$1" "$2" inspect
  fi
  if ! archs="$(printf '%s' "$json" | list_archs)"; then
    echo "could not parse the manifest list of ${ref}" >&2
    verify_fail "$1" "$2" parse
  fi
  echo "# ${ref} architectures: ${archs:-none}"
  if [[ ",${archs}," != *",amd64,"* || ",${archs}," != *",arm64,"* ]]; then
    echo "${ref} does not list both amd64 and arm64" >&2
    verify_fail "$1" "$2" missing-arch
  fi
  for d in "$AMD_DIGEST" "$ARM_DIGEST"; do
    if [[ "$json" != *"\"${d}\""* ]]; then
      echo "${ref} does not list the pushed image ${d}" >&2
      verify_fail "$1" "$2" digest-mismatch
    fi
  done
  echo "# ${ref} lists the pushed amd64 and arm64 images"
}

# --- stage and verify ---------------------------------------------------------
push_list "$STAGE_TAG" "manifest-push-${STAGE_TAG}"
read_digest "${WORK_DIR}/list-${STAGE_TAG}.digest" STAGE_DIGEST \
  || result_fail 11 "manifest-push-${STAGE_TAG}-digest"
verify_remote "$STAGE_TAG" staging

# --- promote one tag at a time, each verified right after its push -----------
# A tag is either still the workflow's amd64-only image or the verified
# multi-arch list of the same release, so every intermediate state is valid
# and a re-run converges. The canonical :TAG moves last.
promote() {
  # $1 tag
  push_list "$1" "promote-$1"
  read_digest "${WORK_DIR}/list-$1.digest" PROMOTED_DIGEST || result_fail 11 "promote-$1"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "# expect: list digest of :$1 == staged list digest of :${STAGE_TAG}"
  elif [[ "$PROMOTED_DIGEST" != "$STAGE_DIGEST" ]]; then
    echo ":$1 got list digest ${PROMOTED_DIGEST}, the staged list is ${STAGE_DIGEST}" >&2
    result_fail 12 "promote-$1"
  fi
  verify_remote "$1" promote
  echo "# promoted :$1"
}

promote "$VERSION"
if [[ "$ALIASES" -eq 1 ]]; then
  for t in "${ALIAS_TAGS[@]}"; do
    require_latest_release "before pushing :${t}"
    promote "$t"
  done
  require_latest_release "after the alias pushes"
fi
promote "$TAG"

if [[ "$DRY_RUN" -eq 1 ]]; then
  emit_result "dry-run tag=${TAG} staging=${STAGE_TAG} tags=${ALL_TAGS} archs=amd64,arm64"
  exit 0
fi
emit_result "pushed tag=${TAG} tags=${ALL_TAGS} archs=amd64,arm64"
exit 0
