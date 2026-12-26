#!/usr/bin/env bash
# Type checks and tests a temporary copy against an installed Pi Roam runtime.
# Usage: PI_ROAM_MODULES=<node_modules holding @earendil-works/pi-roam> PI_ROAM_NODE=<node 26> bash scripts/test.sh
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${PI_ROAM_MODULES:?set it to the node_modules folder that holds @earendil-works/pi-roam}"
node="${PI_ROAM_NODE:-node}"
tsc_bin="${TSC:-$(command -v tsc || true)}"
if [ -z "$tsc_bin" ]; then
	echo "error: tsc not found (set TSC or install typescript on PATH)" >&2
	exit 1
fi

work="$(cd "$(mktemp -d)" && pwd -P)"
trap 'rm -rf "$work"' EXIT
cp -R "$repo/." "$work/"
rm -rf "$work/.git" "$work/node_modules"

mkdir -p "$work/node_modules" "$work/.test-bots"
for entry in "$PI_ROAM_MODULES"/*; do
	base="$(basename "$entry")"
	if [ "$base" != "@meowsora" ]; then
		ln -s "$entry" "$work/node_modules/$base"
	fi
done
if [ -d "$repo/node_modules/@meowsora" ]; then
	cp -R "$repo/node_modules/@meowsora" "$work/node_modules/@meowsora"
fi

cd "$work"
export PI_ROAM_BOTS_DIR="$work/.test-bots"
export WORK_BOTS_VOICE_CONFIG="$work/.nonexistent-voice.json"
export PI_ROAM_BROWSER_TESTS=1

"$tsc_bin" -p . --noEmit
"$node" --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
	--test --test-timeout=120000 --test-force-exit "test/*.test.ts"
