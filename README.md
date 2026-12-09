# noetl/gui

React + Vite frontend for NoETL GUI.

## Local development

Requirements:
- Node.js 20+
- npm

Run locally:

```bash
npm ci
npm run dev
```

Default dev URL: `http://localhost:3001`

### Against a local kind cluster (direct mode, no gateway)

The default `npm run dev` targets the gateway at `http://localhost:8090`.
A local kind cluster typically runs only `noetl-server-rust` (+ worker)
with **no gateway**, exposed on `http://localhost:8082`.  Use the
`dev:kind` script to talk straight to the server and skip the Auth0
login flow:

```bash
npm run dev:kind
# = VITE_API_MODE=direct VITE_ALLOW_SKIP_AUTH=true VITE_API_BASE_URL=http://localhost:8082 vite
```

Then open `http://localhost:3001`.  Requires the server reachable at
`localhost:8082` (the standard kind port mapping); confirm with
`curl http://localhost:8082/api/health`.

## Build

```bash
npm ci
npm run build
```

Build output: `dist/`

## Docker image

Build image locally:

```bash
docker build \
  --build-arg APP_VERSION=dev \
  -t local/noetl-gui:dev \
  .
```

Run image locally:

```bash
docker run --rm -p 8080:8080 local/noetl-gui:dev
```

Open: `http://localhost:8080`

## Runtime/API routing

- API base defaults to `gateway.<host>` in browser runtime (for public deployments).
- For local browser host (`localhost` / `127.0.0.1`), GUI uses `http://localhost:8090`.

## Runtime environment configuration (no rebuild)

The container writes `/env-config.js` at startup from environment variables, so API/auth settings can be changed at deploy/run time without rebuilding the image.
The startup script also adds a timestamp query string to the `/env-config.js` script tag in `index.html`, matching the deploy-time environment injection pattern used by the health-vax UI reference while keeping NoETL's Vite/nginx layout.

Supported runtime variables:

- `VITE_API_MODE` (`gateway` or `direct`)
- `VITE_API_BASE_URL` (for direct mode)
- `VITE_ALLOW_SKIP_AUTH` (`true`/`false`, limited to local/private browser and API hosts)
- `VITE_GATEWAY_URL`
- `VITE_AUTH0_DOMAIN`
- `VITE_AUTH0_CLIENT_ID`
- `VITE_AUTH0_REDIRECT_URI`
- `VITE_APP_VERSION` / `APP_VERSION` (optional build/runtime version surfaced to MCP server client info)

The GUI never proxies or calls MCP servers directly. Terminal MCP commands discover
registered catalog resources and launch NoETL agent playbooks, so MCP activity is
recorded in NoETL execution/event state.

Example:

```bash
docker run --rm -p 8080:8080 \
  -e VITE_API_MODE=direct \
  -e VITE_API_BASE_URL=http://722-2.local:8082 \
  -e VITE_ALLOW_SKIP_AUTH=true \
  local/noetl-gui:dev
```

## Release and publish

This repo uses these workflows:

- `Semantic Release ⚙️` (`.github/workflows/release.yml`)
  - Trigger: push to `main`
  - Uses conventional commits (`feat:`, `fix:`) to determine next version
  - Updates `package.json`, `package-lock.json`, and `CHANGELOG.md`
  - Creates/pushes git tag `v<version>`

- `Build image on Release` (`.github/workflows/build_on_release.yml`)
  - Trigger: GitHub Release published, or manual dispatch with a release tag such as `v1.2.3`
  - Builds/pushes container image to GHCR:
    - `ghcr.io/noetl/gui:v<version>`
    - `ghcr.io/noetl/gui:<version>`
    - `ghcr.io/noetl/gui:<major>.<minor>`
    - `ghcr.io/noetl/gui:<major>`
    - `ghcr.io/noetl/gui:latest`
  - Builds the `linux/amd64` image only (no QEMU emulation on GitHub Actions)
  - The `linux/arm64` image is built natively on the Spark box, see
    [arm64 image](#arm64-image-spark-box). Until that has run for a release,
    the release tags are amd64-only.

- `Validate GUI` (`.github/workflows/validate.yml`)
  - Trigger: pull requests and pushes to `main`
  - Runs `npm ci`, `npm run type-check`, `npm run build`, and a Docker container build

### Normal publish path

1. Merge PR to `main` with conventional commit message (`feat:` or `fix:`).
2. Wait for semantic-release to create the GitHub Release and tag.
3. Wait for `Build image on Release` to publish the semver-tagged amd64 image.
4. Run `scripts/build-arm64-spark.sh` on the Spark box to add arm64, with `--aliases`
   only for the newest release (see [arm64 image](#arm64-image-spark-box) for the exact command).

### Manual publish path

If needed, you can run `Build image on Release` manually from GitHub Actions:

- Workflow: `Build image on Release`
- Input: `version` (release tag, for example `v1.2.3`)

### arm64 image (Spark box)

`scripts/build-arm64-spark.sh` runs on the Spark box (aarch64, rootless podman).
For a release tag it builds the image natively and pushes `:v<version>-arm64`.
It pulls the amd64 image the workflow pushed and re-pushes it as
`:v<version>-amd64`. It joins both into a manifest list and pushes it to the
staging tag `:v<version>-multiarch`, then checks that the registry lists amd64
and arm64 with the digests it just pushed. If the staging check fails, no
release tag is touched.

After that, it promotes one tag at a time. It checks each tag right after its
push: both architectures and both image digests read back from the registry, plus the
list digest reported by that push matching the staged list. The order is `:<version>`, then with `--aliases`
`:<major>.<minor>`, `:<major>` and `:latest`, and the canonical `:v<version>`
last. On the first failure it stops with `reason=promote-<tag>`, naming the
tag. Every intermediate state is a valid image: each tag is either still the
workflow's amd64-only image or the multi-arch list for the same release.
Nothing is deleted, `:v<version>-amd64` stays as the rollback source, and a
re-run converges. Promotion replaces the index the workflow pushed, so the
joined tags do not keep the CI provenance attestation or the exact amd64
manifest digest from CI.

The clone and the build run with umask 022, and the clone is also made
`go+rX`. Before pushing, the script checks in a throwaway container that every
file under `/usr/share/nginx/html` is world-readable. If not, it stops with
exit 8 and `reason=bad-file-modes`. Without this, nginx would answer 403 for
`/env-config.js`.

Rootless podman on the Spark box has no unqualified-search registries, so
short image names do not resolve by default. When
`~/builds/noetl-arm64/registries.conf` exists, the script uses it
automatically by exporting `CONTAINERS_REGISTRIES_CONF`. That file sets
`unqualified-search-registries = ["docker.io"]`, so short names like
`nginx:1.27-alpine` and `node:20-alpine` resolve. To use another file, set
`CONTAINERS_REGISTRIES_CONF` yourself; the script never changes a value that is
already set. The log (and `--dry-run`) shows which config is in effect:
`# registries config: CONTAINERS_REGISTRIES_CONF=<path>` or
`# registries config: default (podman system config)`.

The script, its lock, work dirs and logs all live in `~/builds/gui-arm64/` on
the Spark box. Copy the script there first, then pipe the GHCR token over ssh
stdin. The token is read only from the first line of stdin (not a terminal).
There is no environment variable for it, and it never goes on a command line:

```bash
ssh kadyapam@spark-734e 'mkdir -p ~/builds/gui-arm64'
scp scripts/build-arm64-spark.sh kadyapam@spark-734e:builds/gui-arm64/
TOK="$(<secret-manager-command>)"
# --aliases only when v1.15.0 is the newest release:
printf '%s\n' "$TOK" | ssh kadyapam@spark-734e 'bash ~/builds/gui-arm64/build-arm64-spark.sh v1.15.0 --aliases'
unset TOK
```

- `--aliases` also moves `:<major>.<minor>`, `:<major>` and `:latest` to the
  multi-arch list. The script refuses (exit 13, `reason=not-latest-release`)
  unless the tag is the `tag_name` of
  `https://api.github.com/repos/noetl/gui/releases/latest`. It checks this
  before the build, right before each alias push, and once more after the last
  one, so an older tag never moves `latest` backwards. If the lookup fails, it
  also refuses. If a newer release appears during the run, the script stops
  there and does not repair anything. The newer release's CI build re-pushes the
  aliases itself a few minutes later, so a brief move fixes itself. Then run the
  script for the newer tag. The workflow moves these tags on every release, so
  they stay amd64-only until the script runs with `--aliases`.
- `--dry-run` prints the commands without running anything. It does not read
  stdin or need a token.
- The script is safe to re-run. Logs are in `~/builds/gui-arm64/` on the Spark
  box and are readable only by the owner. It prints exactly one `RESULT` line,
  unless the shell is killed with SIGKILL: `RESULT pushed ...` or
  `RESULT failed reason=...`, including for unexpected errors
  (`reason=unexpected`) and interrupts (`reason=interrupted`). It is the last
  stdout line and also goes to the log. If stdout is closed, for example after an
  ssh hangup, the line still reaches the log. With GNU tee
  (`--output-error`), progress goes to both stdout and the log. Otherwise
  progress goes only to the log and stdout gets just the `RESULT` line. The
  header of the script lists the exit codes.

## Pull published image

```bash
docker pull ghcr.io/noetl/gui:latest
# or
docker pull ghcr.io/noetl/gui:v<version>
# or
docker pull ghcr.io/noetl/gui:<version>
```
