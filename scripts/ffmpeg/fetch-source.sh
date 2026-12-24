#!/usr/bin/env bash
# Downloads the FFmpeg release the package builds against.
set -euo pipefail
VERSION="${FFMPEG_VERSION:-9.1}"
WORKSPACE="${FFMPEG_WORKSPACE:-$HOME/.munim-ffmpeg-build}"
mkdir -p "$WORKSPACE"
cd "$WORKSPACE"
if [ ! -f "ffmpeg-$VERSION.tar.xz" ]; then
  # -f and the .part file keep an error page or a partial download from being
  # taken for the archive on the next run.
  curl -fsSL --retry 3 -o "ffmpeg-$VERSION.tar.xz.part" "https://ffmpeg.org/releases/ffmpeg-$VERSION.tar.xz"
  mv "ffmpeg-$VERSION.tar.xz.part" "ffmpeg-$VERSION.tar.xz"
fi
[ -d "ffmpeg-$VERSION" ] || tar xf "ffmpeg-$VERSION.tar.xz"
echo "FFmpeg $VERSION source at $WORKSPACE/ffmpeg-$VERSION"
