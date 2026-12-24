#!/usr/bin/env bash
# Tries the arm64 simulator slice for real: links it into a small program, runs
# that in an iOS Simulator, and points the package's end-to-end helper tests at
# it. Needs an Apple silicon Mac with a simulator runtime, and Node 24.
#
#   ./run-in-simulator.sh <libmunimffmpeg.a>
set -euo pipefail

LIB="$1"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

podspec_list() {
  grep -E "^[[:space:]]*s\.$1[[:space:]]*=" "$ROOT/NitroMunimFfmpeg.podspec" | grep -oE '"[^"]+"' | tr -d '"'
}
LINK=(-framework Foundation)
for framework in $(podspec_list frameworks); do LINK+=(-framework "$framework"); done
for library in $(podspec_list libraries); do LINK+=("-l$library"); done

xcrun --sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=15.1 -O1 \
  -I "$HERE/../src" "$HERE/cli.c" "$LIB" "${LINK[@]}" -o "$WORK/cli"

DEVICE="$(xcrun simctl list devices available -j | node -e '
  const { devices } = JSON.parse(require("fs").readFileSync(0, "utf8"))
  const phones = Object.values(devices).flat().filter((d) => d.name.startsWith("iPhone"))
  console.log((phones.find((d) => d.state === "Booted") ?? phones[0])?.udid ?? "")
')"
[ -n "$DEVICE" ] || { echo "no iPhone simulator available" >&2; exit 1; }
xcrun simctl bootstatus "$DEVICE" -b > /dev/null

for tool in ffmpeg ffprobe; do
  cat > "$WORK/$tool" <<EOF
#!/bin/bash
exec xcrun simctl spawn "$DEVICE" "$WORK/cli" $tool "\$@"
EOF
  chmod +x "$WORK/$tool"
done

echo "==> several runs in one process"
CLIP="$WORK/clip.mp4"
xcrun simctl spawn "$DEVICE" "$WORK/cli" \
  ffmpeg -hide_banner -y -filter_complex 'testsrc2=s=320x240:r=30:d=1[v]' -map '[v]' \
    -c:v libopenh264 -pix_fmt yuv420p "$CLIP" \
  --then ffmpeg -hide_banner -y -i "$CLIP" -c copy "$WORK/copy.mkv" \
  --then ffprobe -v error -show_entries stream=codec_name -of csv=p=0 "$WORK/copy.mkv" \
  --then ffmpeg -hide_banner -y -i "$WORK/copy.mkv" -frames:v 1 -c:v libwebp "$WORK/frame.webp" \
  --then ffprobe -v error -show_entries stream=codec_name -of csv=p=0 "$WORK/frame.webp" \
  2> "$WORK/log.txt" | tee "$WORK/codecs.txt" || { cat "$WORK/log.txt" >&2; exit 1; }
[ "$(tr '\n' ' ' < "$WORK/codecs.txt")" = "h264 webp " ] || { cat "$WORK/log.txt" >&2; exit 1; }

echo "==> helper tests"
cd "$ROOT"
MUNIM_FFMPEG_TEST_FFMPEG="$WORK/ffmpeg" MUNIM_FFMPEG_TEST_FFPROBE="$WORK/ffprobe" \
  node --test test/helpers.test.ts | tee "$WORK/tests.txt"
# Without a working ffmpeg the tests skip themselves; here that is a failure.
grep -Eq '^(#|ℹ) skipped 0$' "$WORK/tests.txt"
