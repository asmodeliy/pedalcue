#!/usr/bin/env bash
# Builds the PedalCue firmware from public sources only. Linux x86_64.
# usage: firmware/build.sh [work folder]
#        firmware/build.sh --test    runs the host tests instead
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
TEST=0
if [ "${1:-}" = --test ]; then TEST=1; shift; fi
WORK=${1:-$HERE/../build/firmware}
FROST_COMMIT=565819f
BETA=12
CAB_SHA=48b4e8dc8bde8595f8b8153128e99debd981c30b2b7a427e8bf8f3db0a84f49f

mkdir -p "$WORK"
WORK=$(cd "$WORK" && pwd)
export PYTHONDONTWRITEBYTECODE=1

if [ ! -d "$WORK/frost" ]; then
  git clone -q https://github.com/freelender/frost-gp5.git "$WORK/frost"
  git -C "$WORK/frost" checkout -q --detach "$FROST_COMMIT"
  git -C "$WORK/frost" apply --whitespace=nowarn "$HERE/frost-gp5.patch"
fi
cd "$WORK/frost"

[ -d "$WORK/OpenGP5" ] || python3 tools/fetch_platform.py --destination "$WORK/OpenGP5"
[ -d "$WORK/OpenGP5Media" ] || python3 tools/fetch_platform.py --component media --destination "$WORK/OpenGP5Media"
if [ "$TEST" = 1 ]; then
  export CC=clang FROST_MEDIA_PLATFORM="$WORK/OpenGP5Media"
  COPIES=$(mktemp -d)
  (cd tests && ls test_*.py) | xargs -P "$(nproc)" -n1 "$HERE/test-file.sh" "$COPIES"
  exit
fi

if [ ! -d "$WORK/toolchains" ]; then
  python3 tools/fetch_pinned_toolchains.py --output "$WORK/archives"
  bash tools/setup_toolchains.sh "$WORK/archives" "$WORK/toolchains"
fi

CAB="$WORK/01-cookie-monster.wav"
[ -f "$CAB" ] || curl -fsSL -o "$CAB" \
  https://github.com/freelender/frost-gp5/releases/download/v0.1.1/01-cookie-monster.wav
echo "$CAB_SHA  $CAB" | sha256sum --check

STAGE=$(mktemp -d "$WORK/stage.XXXXXX")
rmdir "$STAGE" # The stage tool only writes to a new folder.
python3 tools/prepare_gp5.py --platform "$WORK/OpenGP5" --media-platform "$WORK/OpenGP5Media" --stage "$STAGE" \
  --channel beta --beta-number "$BETA" --audio-input adc --audio-output line-test --control-scheduler --large-code \
  --xflash --overlays --reverb-int16 --dsp-usage --ir-link --cab-ir "$CAB" --cab-ir-taps 512
bash tools/build_gp5.sh "$STAGE" "$WORK/toolchains"

mkdir -p "$WORK/out"
cp "$STAGE/build/GP5_Frost_line_test.bin" "$WORK/out/PedalCue-GP5-firmware.bin"
cp "$STAGE/frost-input.json" "$WORK/out/PedalCue-GP5-firmware.inputs.json"
(cd "$WORK/out" && sha256sum PedalCue-GP5-firmware.* | tee SHA256SUMS.txt)
