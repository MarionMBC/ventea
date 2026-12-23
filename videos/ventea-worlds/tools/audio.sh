#!/usr/bin/env bash
# Track and effects -> two-pass loudness (-14 LUFS, -1.5 dBTP) -> assets/audio/mix.wav
set -euo pipefail
cd "$(dirname "$0")/.."
raw=assets/audio/raw.wav; n="loudnorm=I=-14:TP=-1.5:LRA=11"
python -I tools/synth.py $raw
j=$(ffmpeg -hide_banner -i $raw -af "$n:print_format=json" -f null - 2>&1 | tr -d '\r')
v() { echo "$j" | sed -n "s/.*\"$1\" : \"\(.*\)\".*/\1/p"; }
ffmpeg -v error -y -i $raw -af "$n:measured_I=$(v input_i):measured_TP=$(v input_tp):measured_LRA=$(v input_lra):measured_thresh=$(v input_thresh):offset=$(v target_offset):linear=true" -ar 48000 assets/audio/mix.wav
rm $raw
ffmpeg -hide_banner -i assets/audio/mix.wav -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|Peak|LRA):"
