/**
 * En una columna (móvil) el dibujo queda debajo del texto y suele cargar fuera de pantalla: si al
 * montar está debajo del viewport, sus animaciones quedan en pausa (`hero-art--waiting`, estado
 * inicial) y arrancan al entrar. Sin IntersectionObserver no se pausa nada.
 */
export function holdUntilVisible(svg: SVGSVGElement): () => void {
  if (typeof IntersectionObserver === 'undefined') return () => {};
  if (svg.getBoundingClientRect().top < window.innerHeight) return () => {};
  svg.classList.add('hero-art--waiting');
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      svg.classList.remove('hero-art--waiting');
      observer.disconnect();
    },
    { threshold: 0.25 },
  );
  observer.observe(svg);
  return () => {
    observer.disconnect();
    svg.classList.remove('hero-art--waiting');
  };
}
