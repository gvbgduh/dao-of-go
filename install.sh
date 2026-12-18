#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 26.13.1 is required, but 'node' was not found in PATH." >&2
  echo "Install Node.js 26+ (e.g. via nvm or https://nodejs.org/) and re-run ./install.sh" >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: 'npm' was not found in PATH. Install Node.js 26+ with npm and re-run ./install.sh" >&2
  exit 1
fi

NODE_OK="$(node -e "const [M,m,p]=process.versions.node.split('.').map(Number); console.log((M>26||(M===26&&(m>13||(m===13&&p>=1))))?'1':'0')")"
if [ "$NODE_OK" != "1" ]; then
  echo "Error: Node.js >= 26.13.1 is required (found $(node -v))." >&2
  echo "Upgrade Node.js (e.g. nvm install 26) and re-run ./install.sh" >&2
  exit 1
fi

exec node scripts/setup.mjs "$@"
