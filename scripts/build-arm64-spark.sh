#!/usr/bin/env bash
# Build the arm64 NoETL GUI image natively on the Spark box (aarch64, rootless
# podman) and join it with the amd64 image that the "Build image on Release"
# GitHub workflow pushed, so the release tags become multi-arch.
#
# Usage:
#   build-arm64-spark.sh <tag like v1.15.0> [--aliases] [--dry-run]
#
#   --aliases  also move :MAJOR.MINOR, :MAJOR and :latest to the joined list.
#              Off by default so publishing an older tag never moves latest
#              backwards. Use it for the newest release only.
#   --dry-run  print the podman/git commands that would run and exit. Needs
#              neither podman nor a token.
#
# Token: env GHCR_TOKEN, or (if unset and stdin is not a TTY) the first line of
# stdin. User: env GHCR_USER (default kadyapam). The token is never printed,
# logged or put on a command line; it goes to `podman login --password-stdin`
# with a throwaway authfile that is deleted on exit.
#
# Typical run from a workstation, with the script copied to the Spark box once
# (scp scripts/build-arm64-spark.sh kadyapam@spark-734e:bin/) and the token
# piped from a secret manager over ssh stdin:
#   <secret-manager-cmd> | ssh kadyapam@spark-734e 'bin/build-arm64-spark.sh v1.15.0'
#
# Re-run safe: every step overwrites/recreates its own outputs.
#
# Exit codes (the last stdout line is always a RESULT line):
#   0 pushed            5 another build holds the lock   9  arm64 push failed
#   2 usage/invalid tag 6 registry login failed          10 amd64 image step failed
#   3 missing prereqs   7 git clone failed               11 manifest join/push failed
#   4 no token          8 arm64 build/arch check failed  12 remote verification failed
set +x
set -euo pipefail

IMAGE="ghcr.io/noetl/gui"
REPO_URL="https://github.com/noetl/gui.git"
BUILD_ROOT="${HOME}/builds/gui-arm64"

TAG=""
ALIASES=0
DRY_RUN=0

result_fail() {
  # $1 exit code, $2 reason (no spaces)
  echo "RESULT failed reason=$2"
  exit "$1"
}

usage() {
  sed -n '2,/^set +x$/{/^set +x$/d;s/^# \{0,1\}//;p}' "$0" >&2
}

for arg in "$@"; do
  case "$arg" in
    --aliases) ALIASES=1 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; result_fail 2 usage ;;
    *)
      if [[ -n "$TAG" ]]; then echo "only one tag allowed" >&2; result_fail 2 usage; fi
      TAG="$arg"
      ;;
  esac
done

if [[ -z "$TAG" ]]; then
  echo "usage: $(basename "$0") <vX.Y.Z> [--aliases] [--dry-run]" >&2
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

# Keep the token in a non-exported shell variable only, so no child process
# (git, podman build, ...) inherits it through its environment.
token="${GHCR_TOKEN:-}"
unset GHCR_TOKEN

ARM_REF="${IMAGE}:${TAG}-arm64"
AMD_REF="${IMAGE}:${TAG}-amd64"
SRC_REF="${IMAGE}:${TAG}"
LIST_NAME="localhost/noetl-gui-release:${TAG}"

PUSH_TAGS=("$TAG" "$VERSION")
if [[ "$ALIASES" -eq 1 ]]; then
  PUSH_TAGS+=("${MAJOR}.${MINOR}" "$MAJOR" "latest")
fi

# Print a command (shell-quoted) in dry-run mode, run it otherwise.
run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '+'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

if [[ "$DRY_RUN" -eq 1 ]]; then
  RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  AUTH_DIR="${RUNTIME_DIR}/gui-arm64.XXXXXX"
  WORK_DIR="${BUILD_ROOT}/work.XXXXXX"
  echo "# dry-run: tag=${TAG} version=${VERSION} aliases=${ALIASES} user=${GHCR_USER}"
  echo "# dry-run: lock ${BUILD_ROOT}/.lock, log ${BUILD_ROOT}/${TAG}-<timestamp>.log"
else
  # --- prerequisites -------------------------------------------------------
  for cmd in podman git flock mktemp; do
    command -v "$cmd" >/dev/null 2>&1 || { echo "missing command: $cmd" >&2; result_fail 3 "missing-${cmd}"; }
  done

  # --- token -----------------------------------------------------------------
  if [[ -z "$token" && ! -t 0 ]]; then
    IFS= read -r token || true
    token="${token%$'\r'}"
  fi
  exec 0</dev/null
  if [[ -z "$token" ]]; then
    echo "no token: set GHCR_TOKEN or pipe it on stdin" >&2
    result_fail 4 no-token
  fi

  # --- one build at a time, logs ---------------------------------------------
  mkdir -p "$BUILD_ROOT"
  exec 9>"${BUILD_ROOT}/.lock"
  if ! flock -n 9; then
    echo "another gui-arm64 build is running (lock ${BUILD_ROOT}/.lock)" >&2
    result_fail 5 locked
  fi
  LOG_FILE="${BUILD_ROOT}/${TAG}-$(date -u +%Y%m%dT%H%M%SZ).log"
  exec > >(tee -a "$LOG_FILE") 2>&1
  echo "# log: ${LOG_FILE}"

  # --- throwaway authfile + work dir, removed on exit ------------------------
  RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
  [[ -d "$RUNTIME_DIR" ]] || result_fail 3 no-runtime-dir
  umask 077
  AUTH_DIR="$(mktemp -d "${RUNTIME_DIR}/gui-arm64.XXXXXX")"
  chmod 700 "$AUTH_DIR"
  WORK_DIR="$(mktemp -d "${BUILD_ROOT}/work.XXXXXX")"
  cleanup() {
    rm -rf -- "$AUTH_DIR" "$WORK_DIR"
  }
  trap cleanup EXIT
  trap 'exit 130' INT TERM
fi
AUTHFILE="${AUTH_DIR}/auth.json"
SRC_DIR="${WORK_DIR}/gui"

# --- login (token only ever travels over a pipe from a shell builtin) --------
if [[ "$DRY_RUN" -eq 1 ]]; then
  printf "+ printf '%%s\\\\n' '<GHCR_TOKEN redacted>' | podman login ghcr.io -u %q --password-stdin --authfile %q\n" \
    "$GHCR_USER" "$AUTHFILE"
else
  if ! printf '%s\n' "$token" | podman login ghcr.io -u "$GHCR_USER" --password-stdin --authfile "$AUTHFILE" >/dev/null; then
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
  got="$(podman image inspect --format '{{.Architecture}}' "$1")" || result_fail "$3" "$4"
  if [[ "$got" != "$2" ]]; then
    echo "$1 has architecture '${got}', expected '$2'" >&2
    result_fail "$3" "$4"
  fi
  echo "# $1 architecture: ${got}"
}

# --- arm64: native build + push ----------------------------------------------
run podman build --platform linux/arm64 --layers \
  --build-arg "APP_VERSION=${TAG}" \
  -t "$ARM_REF" -f Dockerfile . \
  || result_fail 8 build-arm64
check_arch "$ARM_REF" arm64 8 arm64-arch-mismatch
run podman push --authfile "$AUTHFILE" "$ARM_REF" || result_fail 9 push-arm64

# --- amd64: take it from the tag the workflow pushed, give it a stable tag ----
run podman pull --platform linux/amd64 --authfile "$AUTHFILE" "$SRC_REF" || result_fail 10 pull-amd64
check_arch "$SRC_REF" amd64 10 amd64-arch-mismatch
run podman tag "$SRC_REF" "$AMD_REF" || result_fail 10 tag-amd64
run podman push --authfile "$AUTHFILE" "$AMD_REF" || result_fail 10 push-amd64

# --- join into a manifest list and push it to every tag ----------------------
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "+ podman manifest exists $(printf '%q' "$LIST_NAME") && podman manifest rm $(printf '%q' "$LIST_NAME")"
elif podman manifest exists "$LIST_NAME"; then
  podman manifest rm "$LIST_NAME" >/dev/null || result_fail 11 manifest-rm
fi
run podman manifest create "$LIST_NAME" || result_fail 11 manifest-create
run podman manifest add --authfile "$AUTHFILE" "$LIST_NAME" "docker://${AMD_REF}" || result_fail 11 manifest-add-amd64
run podman manifest add --authfile "$AUTHFILE" "$LIST_NAME" "docker://${ARM_REF}" || result_fail 11 manifest-add-arm64
for t in "${PUSH_TAGS[@]}"; do
  run podman manifest push --all --authfile "$AUTHFILE" "$LIST_NAME" "docker://${IMAGE}:${t}" \
    || result_fail 11 "manifest-push-${t}"
done

# --- verify what the registry now serves -------------------------------------
list_archs() {
  # stdin: manifest list JSON; stdout: comma-separated sorted architectures
  if command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys
d=json.load(sys.stdin)
print(",".join(sorted({m.get("platform",{}).get("architecture","") for m in d.get("manifests",[])} - {"", "unknown"})))'
  else
    grep -o '"architecture"[[:space:]]*:[[:space:]]*"[a-z0-9]*"' \
      | sed 's/.*"\([a-z0-9]*\)"$/\1/' | grep -v '^unknown$' | sort -u | paste -sd, -
  fi
}

for t in "${PUSH_TAGS[@]}"; do
  ref="docker://${IMAGE}:${t}"
  if [[ "$DRY_RUN" -eq 1 ]]; then
    run podman manifest inspect --authfile "$AUTHFILE" "$ref"
    echo "# expect architectures: amd64,arm64"
    continue
  fi
  json="$(podman manifest inspect --authfile "$AUTHFILE" "$ref")" || result_fail 12 "inspect-${t}"
  archs="$(printf '%s' "$json" | list_archs)" || result_fail 12 "parse-${t}"
  echo "# ${IMAGE}:${t} architectures: ${archs}"
  if [[ ",${archs}," != *",amd64,"* || ",${archs}," != *",arm64,"* ]]; then
    result_fail 12 "missing-arch-${t}"
  fi
done

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "RESULT dry-run tag=${TAG} tags=$(IFS=,; echo "${PUSH_TAGS[*]}") archs=amd64,arm64"
  exit 0
fi
echo "RESULT pushed tag=${TAG} archs=amd64,arm64"
