#!/bin/sh
# Cuervo's head from his packed model: sh tools/face_cuervo.sh PACKED.glb PACKED.bin   (what pack_cuervo.mjs wrote, before male.mjs)
set -e
W=tmp/face; mkdir -p $W/out
node tools/dump_parts.mjs "$1" $W/raw
python3 tools/face_cuervo.py $W/raw $W/new
python3 tools/face_paint.py $W/raw $W/new $W/out
node tools/face_put.mjs "$1" $W/new $W/out/cuervo.glb 0.0505,0.8160,0.4060 1.28
node tools/male.mjs cuervo $W/out/cuervo.glb "$2"
python3 tools/male_skin.py cuervo $W/out
