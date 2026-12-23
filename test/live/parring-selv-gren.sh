#!/bin/bash
# Koer accept-proeven mod en samlet gren eller commit:  test/live/parring-selv-gren.sh <ref> [repo] [ud-mappe]
# Pakker <ref> og v1.35.0 ud i en ny mappe under <ud-mappe>, laegger node_modules i, koerer alle dele parallelt og derefter P19
# (kun laesning). Sletter intet. BMCP_NODE_MODULES=<mappe> kopierer pakker i stedet for npm ci.
set -euo pipefail
ref=${1:?brug: parring-selv-gren.sh <ref> [repo] [ud-mappe]}
her=$(cd "$(dirname "$0")" && pwd)
repo=${2:-$(cd "$her/../.." && pwd)}
mkdir -p "${3:-${TMPDIR:-/tmp}}"
ud=$(cd "${3:-${TMPDIR:-/tmp}}" && pwd)
ud=$(mktemp -d "$ud/gren-XXXXXX")
sha=$(GIT_OPTIONAL_LOCKS=0 git -C "$repo" rev-parse --verify "$ref^{commit}")
echo "proever $ref = $sha i $ud"
for par in "ny:$sha" "v135:v1.35.0"; do
  d="$ud/${par%%:*}"
  mkdir "$d"
  GIT_OPTIONAL_LOCKS=0 git -C "$repo" archive "${par#*:}" extension mcp-server | tar -x -C "$d"
  if [ -n "${BMCP_NODE_MODULES:-}" ]; then cp -R "$BMCP_NODE_MODULES" "$d/mcp-server/node_modules"
  else (cd "$d/mcp-server" && npm ci --silent --ignore-scripts); fi
done
fejl=0
node "$her/parring-selv.mjs" "$ud/ny/extension" "$ud/ny/mcp-server" \
  --gammel-udvidelse "$ud/v135/extension" --gammel-server "$ud/v135/mcp-server" --ud "$ud" || fejl=1
node "$her/parring-selv.mjs" --p19 || fejl=1
exit $fejl
