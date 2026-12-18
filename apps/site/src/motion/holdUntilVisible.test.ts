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

/** Animación CSS a medio correr (como queda si la hidratación llega tarde). */
function fakeAnimation() {
  const animation = {
    currentTime: 700 as number | null,
    playState: 'running' as AnimationPlayState,
    pause: vi.fn(() => {
      animation.playState = 'paused';
    }),
    play: vi.fn(() => {
      animation.playState = 'running';
    }),
  };
  return animation;
}

function svgAt(top: number, animations = [fakeAnimation(), fakeAnimation()]) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.getBoundingClientRect = () => ({ top, height: 400 }) as DOMRect;
  const getAnimations = vi.fn(() => animations as unknown as Animation[]);
  svg.getAnimations = getAnimations;
  return { svg, animations, getAnimations };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('holdUntilVisible', () => {
  it('no toca un dibujo que ya está a la vista al cargar', () => {
    stubObserver();
    const { svg, animations } = svgAt(100);
    holdUntilVisible(svg);
    expect(animations[0]!.pause).not.toHaveBeenCalled();
    expect(animations[0]!.currentTime).toBe(700);
    expect(observers).toHaveLength(0);
  });

  it('rebobina y pausa el dibujo fuera de pantalla, y lo corre al entrar', () => {
    stubObserver();
    const { svg, animations, getAnimations } = svgAt(window.innerHeight + 200);
    holdUntilVisible(svg);
    expect(getAnimations).toHaveBeenCalledWith({ subtree: true });
    for (const animation of animations) {
      expect(animation.pause).toHaveBeenCalled();
      expect(animation.currentTime).toBe(0);
    }

    observers[0]!.callback([{ isIntersecting: false }]);
    expect(animations[0]!.play).not.toHaveBeenCalled();

    observers[0]!.callback([{ isIntersecting: true, intersectionRatio: 0.1 }]);
    expect(animations[0]!.play).not.toHaveBeenCalled();

    observers[0]!.callback([{ isIntersecting: true, intersectionRatio: 0.3 }]);
    for (const animation of animations) expect(animation.play).toHaveBeenCalled();
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it('con menos de un cuarto del dibujo a la vista también espera (mismo umbral que el observer)', () => {
    stubObserver();
    const { svg, animations } = svgAt(window.innerHeight - 50);
    holdUntilVisible(svg);
    expect(animations[0]!.pause).toHaveBeenCalled();
  });

  it('al desmontar suelta las animaciones y desconecta el observer', () => {
    stubObserver();
    const { svg, animations } = svgAt(window.innerHeight + 200);
    const stop = holdUntilVisible(svg);
    stop();
    expect(animations[0]!.play).toHaveBeenCalled();
    expect(observers[0]!.disconnect).toHaveBeenCalled();
  });

  it('suelta una sola vez y no revive animaciones canceladas por CSS (reduced-motion en caliente)', () => {
    stubObserver();
    const { svg, animations } = svgAt(window.innerHeight + 200);
    const stop = holdUntilVisible(svg);
    animations[1]!.playState = 'idle';
    observers[0]!.callback([{ isIntersecting: true, intersectionRatio: 1 }]);
    stop();
    expect(animations[0]!.play).toHaveBeenCalledTimes(1);
    expect(animations[1]!.play).not.toHaveBeenCalled();
  });

  it('sin IntersectionObserver no pausa nada (el dibujo nunca queda oculto)', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { svg, animations } = svgAt(window.innerHeight + 200);
    holdUntilVisible(svg);
    expect(animations[0]!.pause).not.toHaveBeenCalled();
  });
});
