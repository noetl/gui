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
#              Refused (exit 13) unless the tag is the latest GitHub release of
#              noetl/gui, checked before the build and again right before the
#              alias tags are pushed, so an older tag never moves latest back.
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
# Typical run from a workstation (script, lock, work dirs and logs all live in
# ~/builds/gui-arm64/ on the Spark box):
#   ssh kadyapam@spark-734e 'mkdir -p ~/builds/gui-arm64'
#   scp scripts/build-arm64-spark.sh kadyapam@spark-734e:builds/gui-arm64/
#   printf '%s\n' "$TOK" | ssh kadyapam@spark-734e 'bash ~/builds/gui-arm64/build-arm64-spark.sh v1.15.0'
#
# Flow: build + push :TAG-arm64, re-push the workflow's amd64 image as
# :TAG-amd64, join both into a local manifest list, push it to the staging tag
# :TAG-multiarch and verify it in the registry (amd64 + arm64, digests of the
# two pushed images). Only then push the same list to :TAG and :X.Y.Z (plus
# aliases) and verify :TAG and :X.Y.Z again. If staging fails, no final tag is
# touched and :TAG-amd64 is the rollback source. Re-runs converge.
#
# Exit codes (the last stdout line is always a RESULT line:
# RESULT pushed|dry-run|help ... or RESULT failed reason=...):
#   0 pushed / dry-run / help   7 git clone failed           13 not the latest release
#   1 unexpected error          8 arm64 build/arch check     129/130/143 interrupted
#   2 usage/invalid tag         9 arm64 push failed              (HUP/INT/TERM)
#   3 missing prereqs          10 amd64 image step failed
#   4 no token                 11 manifest join/push failed
#   5 another build holds lock 12 registry verification failed
#   6 registry login failed
set +x
umask 077
set +a
set -Eeuo pipefail

# --- RESULT contract, cleanup and traps (builtins only, nothing spawned) -----
RESULT_DONE=0
CLEAN_AUTH_DIR=""
CLEAN_WORK_DIR=""

emit_result() {
  # Print the RESULT line exactly once.
  if [[ "$RESULT_DONE" -eq 1 ]]; then return 0; fi
  RESULT_DONE=1
  printf 'RESULT %s\n' "$*"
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
BUILD_ROOT="${HOME}/builds/gui-arm64"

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

FINAL_TAGS=("$TAG" "$VERSION")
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
  if ! latest="$(latest_release_tag)" || [[ -z "$latest" ]]; then
    echo "--aliases refused: could not read the latest release from ${LATEST_URL}" >&2
    result_fail 13 not-latest-release
  fi
  if [[ "$latest" != "$TAG" ]]; then
    echo "--aliases refused: latest release is '${latest}', not ${TAG}" >&2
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
  echo "# dry-run: lock ${BUILD_ROOT}/.lock, log ${BUILD_ROOT}/${TAG}-<timestamp>.log"
else
  # --- prerequisites -------------------------------------------------------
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
  # tee ignores the signals so the final RESULT line still reaches the log
  # after an ssh hangup, and does not hold the lock.
  exec > >(trap '' HUP INT TERM PIPE; exec tee -a "$LOG_FILE" 9>&-) 2>&1
  echo "# log: ${LOG_FILE}"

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
run git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$TAG" "$REPO_URL" "$SRC_DIR" \
  || result_fail 7 clone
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

# --- arm64: native build + push ----------------------------------------------
run podman build --platform linux/arm64 --pull=newer --layers \
  --build-arg "APP_VERSION=${TAG}" \
  -t "$ARM_REF" -f Dockerfile . \
  || result_fail 8 build-arm64
check_arch "$ARM_REF" arm64 8 arm64-arch-mismatch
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
  # $1 destination tag
  run podman manifest push --all --authfile "$AUTHFILE" "$LIST_NAME" "docker://${IMAGE}:$1" \
    || result_fail 11 "manifest-push-$1"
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

verify_remote() {
  # $1 tag, $2 stage (staging|final). Uses the prefix-less name: podman 4.9's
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
    result_fail 12 "verify-$2-inspect"
  fi
  if ! archs="$(printf '%s' "$json" | list_archs)"; then
    echo "could not parse the manifest list of ${ref}" >&2
    result_fail 12 "verify-$2-parse"
  fi
  echo "# ${ref} architectures: ${archs:-none}"
  if [[ ",${archs}," != *",amd64,"* || ",${archs}," != *",arm64,"* ]]; then
    echo "${ref} does not list both amd64 and arm64" >&2
    result_fail 12 "verify-$2-missing-arch"
  fi
  for d in "$AMD_DIGEST" "$ARM_DIGEST"; do
    if [[ "$json" != *"\"${d}\""* ]]; then
      echo "${ref} does not list the pushed image ${d}" >&2
      result_fail 12 "verify-$2-digest-mismatch"
    fi
  done
  echo "# ${ref} lists the pushed amd64 and arm64 images"
}

# --- stage, verify, then promote ---------------------------------------------
push_list "$STAGE_TAG"
verify_remote "$STAGE_TAG" staging

for t in "${FINAL_TAGS[@]}"; do
  push_list "$t"
done
if [[ "$ALIASES" -eq 1 ]]; then
  require_latest_release "before pushing the alias tags"
  for t in "${ALIAS_TAGS[@]}"; do
    push_list "$t"
  done
fi
for t in "${FINAL_TAGS[@]}"; do
  verify_remote "$t" final
done

if [[ "$DRY_RUN" -eq 1 ]]; then
  emit_result "dry-run tag=${TAG} staging=${STAGE_TAG} tags=${ALL_TAGS} archs=amd64,arm64"
  exit 0
fi
emit_result "pushed tag=${TAG} tags=${ALL_TAGS} archs=amd64,arm64"
exit 0
