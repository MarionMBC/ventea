import { readCapped } from '@/modules/square/square.client';

/** Respuesta con cuerpo en trozos y SIN content-length (como un servidor que no lo manda). */
function chunked(chunks: number[]): { response: Response; pulled: () => number } {
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks[pulled];
      if (size === undefined) {
        controller.close();
        return;
      }
      pulled += 1;
      controller.enqueue(new Uint8Array(size));
    },
  });
  return { response: new Response(stream), pulled: () => pulled };
}

describe('readCapped (descarga de imágenes de Square)', () => {
  it('junta el cuerpo completo si entra en el tope', async () => {
    const { response } = chunked([4, 4, 2]);
    const buffer = await readCapped(response, 10);
    expect(buffer.length).toBe(10);
  });

  it('sin content-length corta apenas pasa el tope: no lee el resto', async () => {
    const { response, pulled } = chunked([6, 6, 6, 6, 6]);
    await expect(readCapped(response, 10)).rejects.toThrow('demasiado grande');
    expect(pulled()).toBeLessThan(5);
  });
});
