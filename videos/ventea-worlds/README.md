# Ventea — One core, four worlds

36 s brand film. The official Ventea mark changes material across four worlds, one per service published on
ventea.tech (architecture, automation, web & mobile apps, custom software), while its teal stroke, the core, stays the same.

The picture and the sound effects are made in code. The music is one track generated with Eleven Music
(`music_v2_5`, 39 s, seed 54, list price about $0.10); the exact request is in `music/electro-120bpm.plan.json`.

| File | Role |
|---|---|
| `src/scene.js` | The whole film as a pure function: `VW.draw(ctx, t, W, H)` |
| `tools/build.mjs` | Writes the 16:9 and 9:16 HyperFrames projects from one template |
| `tools/synth.py`, `tools/audio.sh` | Lays the track on the film's beats without stopping it, adds the effects, masters to -14 LUFS |
| `music/` | Source track and the composition plan that produced it |
| `tools/still.mjs` | One frame (`--t 6.9`) or a contact sheet (`--sheet 0,36,0.5`) |
| `tools/test.mjs` | Same time gives the same pixels, no blank frames, teal core present, mark the same size and position in every world |

```bash
npm run audio && npm run build && npm test && npm run check
npm run render -- -o renders/ventea-worlds-16x9.mp4
cd vertical && npx hyperframes@0.8.169 render --fps 60 --quality delivery -o ../renders/ventea-worlds-9x16.mp4
```

Needs Node 22, Python with numpy and scipy, ffmpeg, and `npm ci` at the repo root (playwright-core).
Generated files (`index.html`, `vertical/`, `renders/`, `assets/audio/`) are not versioned.
