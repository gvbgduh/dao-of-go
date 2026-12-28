#!/usr/bin/env bash
set -euo pipefail

REPOSITORY_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NODE_BIN="${NODE_BIN:-/home/gvbgduh/.local/bin/node}"

export HOST="${HOST:-127.0.0.1}"
export PORT="${PORT:-5179}"
export DAO_OF_GO_STATIC_DIR="${DAO_OF_GO_STATIC_DIR:-$REPOSITORY_ROOT/apps/web/dist}"
export DAO_OF_GO_DATA_DIR="${DAO_OF_GO_DATA_DIR:-$REPOSITORY_ROOT/data/games}"
export DAO_OF_GO_AUTO_PROBE_CLIS="${DAO_OF_GO_AUTO_PROBE_CLIS:-true}"
DEFAULT_PATH="/home/gvbgduh/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export PATH="${PATH:+$PATH:}$DEFAULT_PATH"
if [ -d /usr/lib/wsl/lib ]; then
  export PATH="$PATH:/usr/lib/wsl/lib"
fi

cd "$REPOSITORY_ROOT"
exec "$NODE_BIN" "$REPOSITORY_ROOT/apps/server/dist/index.js"
