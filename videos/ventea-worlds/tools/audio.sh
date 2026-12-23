#!/usr/bin/env bash
# Track and effects -> two-pass loudness (-14 LUFS, -1.5 dBTP): mix.wav (electro) and mix-tech.wav
set -euo pipefail
cd "$(dirname "$0")/.."
n="loudnorm=I=-14:TP=-1.5:LRA=11"
master() {
  local raw=assets/audio/raw-$1.wav out=assets/audio/$2 j
  python -I tools/synth.py "$1" "$raw"
  j=$(ffmpeg -hide_banner -i "$raw" -af "$n:print_format=json" -f null - 2>&1 | tr -d '\r')
  v() { echo "$j" | sed -n "s/.*\"$1\" : \"\(.*\)\".*/\1/p"; }
  ffmpeg -v error -y -i "$raw" -af "$n:measured_I=$(v input_i):measured_TP=$(v input_tp):measured_LRA=$(v input_lra):measured_thresh=$(v input_thresh):offset=$(v target_offset):linear=true" -ar 48000 "$out"
  rm "$raw"
  echo "$2"; ffmpeg -hide_banner -i "$out" -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|Peak|LRA):"
}
master electro mix.wav
master tech mix-tech.wav
