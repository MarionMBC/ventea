# Ventea — One core, four worlds

36 s brand film. The official Ventea mark changes material across four worlds, one per service published on
ventea.tech (architecture, automation, web & mobile apps, custom software), while its teal stroke, the core, stays the same.

Everything is drawn and synthesized in code: no stock, no AI media, no paid services.

| File | Role |
|---|---|
| `src/scene.js` | The whole film as a pure function: `VW.draw(ctx, t, W, H)` |
| `tools/build.mjs` | Writes the 16:9 and 9:16 HyperFrames projects from one template |
| `tools/synth.py`, `tools/audio.sh` | Score and effects on the same beat numbers, mastered to -14 LUFS |
| `tools/still.mjs` | One frame (`--t 6.9`) or a contact sheet (`--sheet 0,36,0.5`) |
| `tools/test.mjs` | Same time gives the same pixels, no blank frames, teal core present |

```bash
npm run audio && npm run build && npm test && npm run check
npm run render -- -o renders/ventea-worlds-16x9.mp4
cd vertical && npx hyperframes@0.8.169 render --fps 60 --quality delivery -o ../renders/ventea-worlds-9x16.mp4
```

Needs Node 22, Python with numpy and scipy, ffmpeg, and `npm ci` at the repo root (playwright-core).
Generated files (`index.html`, `vertical/`, `renders/`, `assets/audio/`) are not versioned.
