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
  const release = () => {
    for (const animation of animations) animation.play();
  };
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      release();
    },
    { threshold: VISIBLE_RATIO },
  );
  observer.observe(svg);
  return () => {
    observer.disconnect();
    release();
  };
}
