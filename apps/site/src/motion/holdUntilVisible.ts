/**
 * En una columna (móvil) el dibujo del hero queda debajo del texto y suele cargar fuera de pantalla.
 * Sus animaciones CSS arrancan en el primer pintado (HTML prerenderizado), antes de hidratar: si al
 * montar el dibujo no está a la vista, se rebobinan al inicio y se pausan (Web Animations API), y
 * corren desde cero cuando entra en pantalla. Sin `getAnimations` o sin IntersectionObserver no se
 * toca nada: las animaciones siguen hasta su estado final.
 */
const VISIBLE_RATIO = 0.25;

export function holdUntilVisible(svg: SVGSVGElement): () => void {
  if (typeof IntersectionObserver === 'undefined' || typeof svg.getAnimations !== 'function') {
    return () => {};
  }
  const box = svg.getBoundingClientRect();
  if (box.top < window.innerHeight - box.height * VISIBLE_RATIO) return () => {};

  const animations = svg.getAnimations({ subtree: true });
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = 0;
  }
  let released = false;
  // Solo las que siguen en pausa: si CSS las canceló (p. ej. se activó reduced-motion mientras
  // esperaban) quedan en `idle` y no se reviven.
  const release = () => {
    if (released) return;
    released = true;
    for (const animation of animations) {
      if (animation.playState === 'paused') animation.play();
    }
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      // Por spec `isIntersecting` es true con cualquier intersección: exigir el umbral (con margen
      // por redondeo; los umbrales extra dan otra oportunidad si el cruce quedó justo por debajo).
      if (!entry?.isIntersecting || entry.intersectionRatio < VISIBLE_RATIO - 0.01) return;
      observer.disconnect();
      release();
    },
    { threshold: [VISIBLE_RATIO, 0.5, 0.75, 1] },
  );
  observer.observe(svg);
  return () => {
    observer.disconnect();
    release();
  };
}
