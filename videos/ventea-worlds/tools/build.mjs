// Writes index.html (16:9) and vertical/index.html (9:16) from one template.
// vertical/ carries its own copies because a HyperFrames project cannot read files above its root.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = (w, h) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${w}, height=${h}" />
    <title>Ventea — One core. Any business.</title>
    <script src="assets/gsap.min.js"></script>
    <style>
      @font-face { font-family: "Geist"; src: url("assets/fonts/geist.woff2") format("woff2"); font-weight: 100 900; }
      @font-face { font-family: "Geist Mono"; src: url("assets/fonts/geist-mono.woff2") format("woff2"); font-weight: 100 900; }
      html, body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; background: #030d18; }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; background: #030d18; font-family: "Geist", sans-serif; }
      #stage { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="36" data-width="${w}" data-height="${h}">
      <canvas id="stage" data-layout-allow-overflow width="${w}" height="${h}" role="img" aria-label="The Ventea mark changes material across four worlds while its teal core stays the same"></canvas>
      <audio id="music" src="assets/audio/mix.wav" data-start="0" data-duration="36" data-track-index="9"></audio>
    </div>
    <script src="src/scene.js"></script>
    <script>
      const ctx = document.getElementById("stage").getContext("2d");
      const clock = { t: 0 };
      const paint = () => VW.draw(ctx, clock.t, ${w}, ${h});
      // Canvas text needs both fonts decoded before anything is drawn or cached.
      Promise.all([document.fonts.load('600 40px "Geist"'), document.fonts.load('600 40px "Geist Mono"')]).then(() => {
        const tl = gsap.timeline({ paused: true, onUpdate: paint });
        tl.to(clock, { t: VW.DUR, duration: VW.DUR, ease: "none" }, 0);
        window.__timelines = window.__timelines || {};
        window.__timelines["main"] = tl;
        paint();
        window.__ready = true;
      });
    </script>
  </body>
</html>
`;
const meta = (id) => JSON.stringify({ id, name: id }, null, 2) + '\n';
for (const [dir, w, h, id] of [['.', 1920, 1080, 'ventea-worlds'], ['vertical', 1080, 1920, 'ventea-worlds-vertical']]) {
  const d = join(root, dir);
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'index.html'), page(w, h));
  writeFileSync(join(d, 'meta.json'), meta(id));
  writeFileSync(join(d, 'hyperframes.json'), JSON.stringify({ paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' }, authoringSkill: 'general-video' }, null, 2) + '\n');
}
cpSync(join(root, 'src'), join(root, 'vertical/src'), { recursive: true });
cpSync(join(root, 'assets'), join(root, 'vertical/assets'), { recursive: true });
