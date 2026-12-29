#!/usr/bin/env sh
set -eu

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$SCRIPT_DIR"

node_is_supported() {
  "$1" -e "const m=process.versions.node.match(/^(\d+)\.(\d+)\.(\d+)$/); if(!m)process.exit(1); const [M,n,p]=[Number(m[1]),Number(m[2]),Number(m[3])]; process.exit((M>26||(M===26&&(n>13||(n===13&&p>=1))))?0:1)" >/dev/null 2>&1
}

compute_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    echo "Error: Need sha256sum or shasum to verify portable Node.js checksum." >&2
    exit 1
  fi
}

bootstrap_portable_node() {
  if ! command -v curl >/dev/null 2>&1; then
    echo "Error: Node.js >= 26.13.1 is missing and 'curl' is required for portable Node.js bootstrap." >&2
    exit 1
  fi
  if ! command -v tar >/dev/null 2>&1; then
    echo "Error: Node.js >= 26.13.1 is missing and 'tar' is required for portable Node.js bootstrap." >&2
    exit 1
  fi

  OS_NAME="$(uname -s)"
  ARCH_NAME="$(uname -m)"
  case "$OS_NAME:$ARCH_NAME" in
    Linux:x86_64|Linux:amd64) NODE_TARGET="linux-x64" ;;
    Linux:aarch64|Linux:arm64) NODE_TARGET="linux-arm64" ;;
    Darwin:arm64) NODE_TARGET="darwin-arm64" ;;
    Darwin:x86_64) NODE_TARGET="darwin-x64" ;;
    *)
      echo "Error: Node.js >= 26.13.1 is required; portable bootstrap is unsupported on ${OS_NAME}/${ARCH_NAME}." >&2
      exit 1
      ;;
  esac

  PORTABLE_DIR="$SCRIPT_DIR/data/node"
  mkdir -p "$PORTABLE_DIR"
  STAGE_DIR="$PORTABLE_DIR/.stage-$$"
  rm -rf "$STAGE_DIR"
  mkdir -p "$STAGE_DIR"
  trap 'rm -rf "$STAGE_DIR"' EXIT HUP INT TERM

  echo "System Node.js >= 26.13.1 not found; bootstrapping portable Node.js 26 into data/node/ (zero sudo)..."
  SHASUMS_FILE="$STAGE_DIR/SHASUMS256.txt"
  curl -fsSL --retry 2 "https://nodejs.org/dist/latest-v26.x/SHASUMS256.txt" -o "$SHASUMS_FILE"

  MATCH_LINE="$(grep -E "^[0-9a-f]{64}[[:space:]]+node-v26\.[0-9.]*-${NODE_TARGET}\.tar\.gz$" "$SHASUMS_FILE" | head -n 1 || true)"
  if [ -z "$MATCH_LINE" ]; then
    echo "Error: Could not find a Node 26 archive entry for ${NODE_TARGET} in SHASUMS256.txt." >&2
    exit 1
  fi
  EXPECTED_SHA="$(printf '%s\n' "$MATCH_LINE" | awk '{print $1}')"
  ARCHIVE_NAME="$(printf '%s\n' "$MATCH_LINE" | awk '{print $2}')"
  NODE_VER="$(printf '%s\n' "$ARCHIVE_NAME" | sed -E 's/^node-(v[0-9.]+)-.*/\1/')"
  ARCHIVE_PATH="$STAGE_DIR/$ARCHIVE_NAME"

  echo "Downloading $ARCHIVE_NAME..."
  curl -fsSL --retry 2 "https://nodejs.org/dist/${NODE_VER}/${ARCHIVE_NAME}" -o "$ARCHIVE_PATH"
  ACTUAL_SHA="$(compute_sha256 "$ARCHIVE_PATH")"
  if [ "$ACTUAL_SHA" != "$EXPECTED_SHA" ]; then
    echo "Error: SHA256 mismatch for $ARCHIVE_NAME (expected $EXPECTED_SHA, got $ACTUAL_SHA)." >&2
    exit 1
  fi

  tar -xzf "$ARCHIVE_PATH" -C "$STAGE_DIR"
  EXTRACTED_DIR="$STAGE_DIR/node-${NODE_VER}-${NODE_TARGET}"
  if [ ! -x "$EXTRACTED_DIR/bin/node" ] || ! node_is_supported "$EXTRACTED_DIR/bin/node"; then
    echo "Error: Extracted portable Node binary failed version verification." >&2
    exit 1
  fi

  DEST_DIR="$PORTABLE_DIR/$NODE_VER"
  BACKUP_DIR="$STAGE_DIR/prev-version"
  PREV_CURRENT="$(readlink "$PORTABLE_DIR/current" 2>/dev/null || true)"
  MOVED_BACKUP=0
  if [ -e "$DEST_DIR" ]; then
    mv "$DEST_DIR" "$BACKUP_DIR"
    MOVED_BACKUP=1
  fi
  if ! mv "$EXTRACTED_DIR" "$DEST_DIR" || ! ln -sfn "$NODE_VER" "$PORTABLE_DIR/current" || ! node_is_supported "$PORTABLE_DIR/current/bin/node"; then
    rm -rf "$DEST_DIR"
    if [ -n "$PREV_CURRENT" ]; then
      ln -sfn "$PREV_CURRENT" "$PORTABLE_DIR/current"
    else
      rm -f "$PORTABLE_DIR/current"
    fi
    if [ "$MOVED_BACKUP" = "1" ] && [ -e "$BACKUP_DIR" ]; then
      mv "$BACKUP_DIR" "$DEST_DIR"
    fi
    echo "Error: Failed to activate portable Node.js $NODE_VER cleanly." >&2
    exit 1
  fi

  "$PORTABLE_DIR/current/bin/node" -e "
    const fs = require('node:fs');
    const path = require('node:path');
    const dir = process.argv[1];
    const manifest = {
      version: process.argv[2],
      source: 'portable',
      platform: process.platform,
      arch: process.arch,
      binaryPath: path.join(dir, 'current', 'bin', 'node'),
      versionDir: path.join(dir, process.argv[2]),
      sha256: process.argv[3],
      installedAt: new Date().toISOString(),
    };
    const tmp = path.join(dir, '.install.json.tmp');
    fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n');
    fs.renameSync(tmp, path.join(dir, 'install.json'));
  " "$PORTABLE_DIR" "$NODE_VER" "$EXPECTED_SHA"

  rm -rf "$STAGE_DIR"
  trap - EXIT HUP INT TERM
  echo "Portable Node.js $NODE_VER verified and installed under data/node/current."
}

UPGRADE_NODE=0
HAS_SETUP_FLAGS=0
for arg in "$@"; do
  case "$arg" in
    --upgrade-node) UPGRADE_NODE=1 ;;
    --with-katago|--skip-katago|--upgrade-gpu|--skip-gpu|--backend|--backend=*|--skip-install) HAS_SETUP_FLAGS=1 ;;
  esac
done

USE_NODE=""
if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 && node_is_supported "$(command -v node)"; then
  USE_NODE="$(command -v node)"
elif [ -x "$SCRIPT_DIR/data/node/current/bin/node" ] && [ -x "$SCRIPT_DIR/data/node/current/bin/npm" ] && node_is_supported "$SCRIPT_DIR/data/node/current/bin/node"; then
  PATH="$SCRIPT_DIR/data/node/current/bin:$PATH"
  export PATH
  USE_NODE="$SCRIPT_DIR/data/node/current/bin/node"
else
  bootstrap_portable_node
  PATH="$SCRIPT_DIR/data/node/current/bin:$PATH"
  export PATH
  USE_NODE="$SCRIPT_DIR/data/node/current/bin/node"
fi

if [ "$UPGRADE_NODE" = "1" ] && [ "$HAS_SETUP_FLAGS" = "0" ]; then
  exec "$USE_NODE" scripts/setup.mjs "$@"
fi

exec "$USE_NODE" scripts/setup.mjs "$@"
