#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo 'Uso: pnpm local [--devtools] [--watch] [--engine opencode|langgraph|pi] [--model proveedor/modelo] /ruta/al/clon-descartable' >&2
  exit 1
}

repo=''
export WOLLOKIA_DEVTOOLS=0
export WOLLOKIA_WATCH=0
export WOLLOKIA_ENGINE=opencode
unset WOLLOKIA_MODEL
while [[ $# -gt 0 ]]; do
  case "$1" in
    --devtools) WOLLOKIA_DEVTOOLS=1 ;;
    --watch) WOLLOKIA_WATCH=1 ;;
    --engine)
      [[ ${2:-} == opencode || ${2:-} == langgraph || ${2:-} == pi ]] || usage
      export WOLLOKIA_ENGINE="$2"
      shift
      ;;
    --model)
      [[ $# -ge 2 && -z "${WOLLOKIA_MODEL:-}" ]] || usage
      [[ "$2" =~ ^[[:alnum:]_.-]+/[[:alnum:]_.:/-]+$ ]] || usage
      export WOLLOKIA_MODEL="$2"
      shift
      ;;
    -*) usage ;;
    *) [[ -z "$repo" ]] || usage; repo="$1" ;;
  esac
  shift
done
[[ -n "$repo" ]] || usage

project_dir="$(cd "$(dirname "$0")" && pwd -P)"
export WOLLOKIA_REPO="$(cd "$repo" && pwd -P)"
export OPENCODE_SERVER_USERNAME=opencode
export OPENCODE_SERVER_PASSWORD="$(node -p "require('node:crypto').randomBytes(24).toString('hex')")"
opencode_port="${WOLLOKIA_OPENCODE_PORT:-49172}"
export OPENCODE_URL="http://127.0.0.1:$opencode_port"

cd "$project_dir"
if [[ "$WOLLOKIA_WATCH" == 0 ]]; then pnpm build; fi
repo_key="$(node -p "require('node:crypto').createHash('sha256').update(process.env.WOLLOKIA_REPO).digest('hex')")"
state_dir="$project_dir/.local-state/$repo_key"
if [[ "$WOLLOKIA_ENGINE" != opencode ]]; then state_dir="$state_dir/$WOLLOKIA_ENGINE"; fi
export WOLLOKIA_STATE_DIR="${WOLLOKIA_STATE_DIR:-$state_dir}"
mkdir -p -m 700 "$WOLLOKIA_STATE_DIR"
if [[ "$WOLLOKIA_ENGINE" != opencode ]]; then
  exec node src/server/main.mjs
fi
export OPENCODE_DB="$WOLLOKIA_STATE_DIR/opencode.sqlite"
(
  cd "$WOLLOKIA_REPO"
  exec node "$project_dir/src/server/opencode/launch.mjs" "$opencode_port"
) &
launcher_pid=$!
server_pid=''
restart=0
cleanup() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  kill "$launcher_pid" 2>/dev/null || true
  wait "$launcher_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'restart=1; if [[ -n "$server_pid" ]]; then kill "$server_pid" 2>/dev/null || true; fi' HUP
for ((attempt=0; attempt<240; attempt++)); do
  if curl -fsS -u "opencode:$OPENCODE_SERVER_PASSWORD" "$OPENCODE_URL/global/health" >/dev/null 2>&1; then
    echo "Para reiniciar Wollok.ia conservando OpenCode: kill -HUP $$"
    while true; do
      restart=0
      node src/server/main.mjs &
      server_pid=$!
      status=0
      wait "$server_pid" || status=$?
      if [[ "$restart" == 0 ]]; then
        server_pid=''
        exit "$status"
      fi
      wait "$server_pid" 2>/dev/null || true
    done
  fi
  kill -0 "$launcher_pid" 2>/dev/null || break
  sleep 0.5
done
echo 'OpenCode no arrancó. Revisá el puerto y la salida anterior.' >&2
exit 1
