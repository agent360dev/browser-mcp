#!/usr/bin/env bash
# Called by the credential-free, hosted macOS candidate job.
set -euo pipefail
base_sha="$(cat kontrol/scripts/kandidat-live/base-sha)"
logs="$RUNNER_TEMP/kandidat-live"
zip="$RUNNER_TEMP/indsendelse/agent360-browser-mcp-${VERSION}.zip"
run="$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
driver="$PWD/kontrol/scripts/kandidat-live/koer.mjs"
mkdir "$logs" "$RUNNER_TEMP/kandidat-live-driver-home"
[[ "$ZIP_ARTIFACT_ID" =~ ^[1-9][0-9]*$ && "$ZIP_ATTEMPT" =~ ^[1-9][0-9]*$ ]]
[[ "$(sed -n '1p' "$RUNNER_TEMP/indsendelse/producent.txt")" == "$GITHUB_RUN_ID-$ZIP_ATTEMPT" ]]
[[ "$(sed -n '3p' "$RUNNER_TEMP/indsendelse/producent.txt")" == "$CONTROL_SHA" ]]
args=(--ci-run "$run" --repo "$PWD/kilde" --source-sha "$SOURCE_SHA"
      --version "$VERSION" --zip "$zip" --sha256 "$ZIP_SHA256" --artifact "$ZIP_ARTIFACT_ID"
      --node-modules "$PWD/kilde/mcp-server/node_modules"
      --base-sha "$base_sha" --base-node-modules "$RUNNER_TEMP/kandidat-basis/mcp-server/node_modules")
status=0
for scenario in frisk reload cli; do
  # The driver and its children get no GitHub environment, tokens, npm configuration, or real HOME.
  env -i HOME="$RUNNER_TEMP/kandidat-live-driver-home" TMPDIR="$RUNNER_TEMP" PATH="$PATH" \
    node "$driver" "$scenario" "${args[@]}" | tee "$logs/$scenario.ndjson" || status=1
done
(( status == 0 ))
ruby kontrol/scripts/kandidat-live/evidence.rb "$logs" "$SOURCE_SHA" "$ZIP_SHA256" "$ZIP_ARTIFACT_ID" "$run" "$VERSION"
printf '%s\n' "$run" "$ZIP_ATTEMPT" "$ZIP_ARTIFACT_ID" "$CONTROL_SHA" > "$logs/producent.txt"
printf 'sha=%s\nsha256=%s\nzip_id=%s\nzip_attempt=%s\nattempt=%s\n' \
  "$SOURCE_SHA" "$ZIP_SHA256" "$ZIP_ARTIFACT_ID" "$ZIP_ATTEMPT" "$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"
