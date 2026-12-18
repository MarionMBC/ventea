import { afterEach, describe, expect, it, vi } from 'vitest';

import { holdUntilVisible } from './holdUntilVisible';

type Callback = (entries: Partial<IntersectionObserverEntry>[]) => void;

let observers: { callback: Callback; disconnect: ReturnType<typeof vi.fn> }[] = [];

function stubObserver() {
  observers = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      disconnect = vi.fn();
      observe = vi.fn();
      constructor(callback: Callback) {
        observers.push({ callback, disconnect: this.disconnect });
      }
    },
  );
}

function svgAt(top: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.getBoundingClientRect = () => ({ top }) as DOMRect;
  return svg;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('holdUntilVisible', () => {
  it('no pausa un dibujo que ya está en pantalla al cargar', () => {
    stubObserver();
    const svg = svgAt(100);
    holdUntilVisible(svg);
    expect(svg.classList.contains('hero-art--waiting')).toBe(false);
    expect(observers).toHaveLength(0);
  });

  it('pausa el dibujo debajo del viewport y lo suelta al entrar en pantalla', () => {
    stubObserver();
    const svg = svgAt(window.innerHeight + 200);
    holdUntilVisible(svg);
    expect(svg.classList.contains('hero-art--waiting')).toBe(true);

    observers[0]!.callback([{ isIntersecting: false }]);
    expect(svg.classList.contains('hero-art--waiting')).toBe(true);

    observers[0]!.callback([{ isIntersecting: true }]);
    expect(svg.classList.contains('hero-art--waiting')).toBe(false);
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it('al desmontar quita la pausa y desconecta el observer', () => {
    stubObserver();
    const svg = svgAt(window.innerHeight + 200);
    const stop = holdUntilVisible(svg);
    stop();
    expect(svg.classList.contains('hero-art--waiting')).toBe(false);
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it('sin IntersectionObserver no pausa nada (el dibujo nunca queda oculto)', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const svg = svgAt(window.innerHeight + 200);
    holdUntilVisible(svg);
    expect(svg.classList.contains('hero-art--waiting')).toBe(false);
  });
});
