#!/usr/bin/env bash
# Collects the source code that vendor/ffmpeg/ffmpeg-core.wasm was built from, into one tar file.
# The GPL requires anyone who publishes that file to offer its source too, so the deploy workflow
# attaches the result to a GitHub release.
#
#   bash tools/core-source.sh out.tar
#
# The commits come from the Dockerfile of ffmpeg.wasm v0.13.0. Update them together with the core.
set -euo pipefail
out=$(realpath -m "${1:?Usage: core-source.sh <out.tar>}")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/ffmpeg-core-source"
export work

fetch() { # name, repository, commit
  git init -q --bare "$work/$1.git"
  git -C "$work/$1.git" fetch -q --depth 1 "$2" "$3"
  git -C "$work/$1.git" archive --format=tar.gz --prefix="$1/" -o "$work/ffmpeg-core-source/$1-${3:0:12}.tar.gz" "$3"
  echo "$1 $2 $3"
}
export -f fetch

xargs -P 6 -L 1 bash -euc 'fetch "$@"' _ <<'LIST'
ffmpeg.wasm https://github.com/ffmpegwasm/ffmpeg.wasm.git 446408e72652486ca7f759ee777440e93cc81d40
ffmpeg https://github.com/FFmpeg/FFmpeg.git 946fcce07b6dcd0331c8cc609192aeff5e1924f8
x264 https://code.videolan.org/videolan/x264.git b35605ace3ddf7c1a5d67a2eb553f034aef41d55
libvpx https://github.com/webmproject/libvpx.git 6df3ec34557879fff673706f4a1d9fbd0f3a6f0e
lame https://github.com/ffmpegwasm/lame.git 2badea1974ae36cb8312afe99cff1e6b3b5decee
ogg https://github.com/xiph/ogg.git be05b13e98b048f0b5a0f5fa8ce514d56db5f822
theora https://github.com/xiph/theora.git 8e4808736e9c181b971306cc3f05df9e61354004
vorbis https://github.com/xiph/vorbis.git 0657aee69dec8508a0011f47f3b69d7538e9d262
zlib https://github.com/madler/zlib.git da607da739fa6047df13e66a2af6b8bec7c2a498
libwebp https://github.com/webmproject/libwebp.git 4fa21912338357f89e4fd51cf2368325b59e9bd9
freetype https://github.com/freetype/freetype.git 0a0221a1347e2f1e07c395263540026e9a0aa7c7
fribidi https://github.com/fribidi/fribidi.git b93119f5fdc7ea47672cc304c1455ffa6dfe7536
harfbuzz https://github.com/harfbuzz/harfbuzz.git 863d3f7787c6df18d20e4535c5906bf3eb803bd5
libass https://github.com/libass/libass.git 4a05d8127f525943ebf45fdc6497c9e665947f0d
zimg https://github.com/sekrit-twc/zimg.git f819b14e8f39d1282400b0d9543e8ef73c1b2bbd
dav1d https://code.videolan.org/videolan/dav1d.git 54706fc6bc0cdecab7e9593974a4039cc038fca7
emscripten https://github.com/emscripten-core/emscripten.git d6c521a7f05449857c76bd99e396895583cf2083
LIST

# Opus is built from its release archive, which holds data the repository does not.
opus="$work/ffmpeg-core-source/opus-1.6.1.tar.gz"
curl -fsSL --retry 3 -o "$opus" https://downloads.xiph.org/releases/opus/opus-1.6.1.tar.gz
echo "6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1  $opus" | sha256sum -c - > /dev/null

tar -cf "$out" -C "$work" ffmpeg-core-source
echo "Wrote $out"
