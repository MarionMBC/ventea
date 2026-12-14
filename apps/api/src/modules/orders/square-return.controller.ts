import { Controller, Get, Header, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Response } from 'express';

import { SquareSettings } from '@/modules/square/square.settings';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const STYLE =
  'body{font-family:system-ui,-apple-system,sans-serif;margin:0;min-height:100vh;display:flex;' +
  'align-items:center;justify-content:center;background:#fff;color:#1f1d1b;text-align:center}' +
  'main{padding:24px;max-width:360px}h1{font-size:22px;margin:0 0 8px}p{margin:0 0 24px;color:#555}' +
  'a{display:inline-block;padding:14px 28px;border-radius:999px;background:#e23b2e;color:#fff;' +
  'text-decoration:none;font-weight:600}';

/** Página HTML mínima. Solo texto fijo y un id ya validado: nada del request se refleja crudo. */
function page(title: string, body: string, href: string | null): string {
  const button = href ? `<a href="${href}">Back to the app</a>` : '';
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<title>${title}</title><style>${STYLE}</style></head>` +
    `<body><main><h1>${title}</h1><p>${body}</p>${button}</main></body></html>`
  );
}

/**
 * `GET /api/payments/square/return?order=<id>` (TASK-038): adonde redirige Square después del
 * pago. Sin datos del pedido (no hay sesión en el navegador): solo el botón para volver a la
 * app por su esquema propio (`<APP_URL_SCHEME>://orders/<id>`), que dispara el refresh.
 */
@ApiExcludeController()
@Controller('payments/square')
export class SquareReturnController {
  constructor(private readonly settings: SquareSettings) {}

  @Get('return')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'text/html; charset=utf-8')
  // Sin scripts; solo el estilo inline de la página. El botón abre el esquema de la app.
  @Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
  show(@Query('order') order: string | undefined, @Res() res: Response): void {
    // Normalizado y validado al arrancar (SquareSettings): null = sin link, solo el texto.
    const scheme = this.settings.appUrlScheme;
    if (typeof order !== 'string' || !UUID.test(order)) {
      res.status(400).send(page('Order not found', 'Open the app to see your order.', null));
      return;
    }
    const href = scheme ? `${scheme}://orders/${order.toLowerCase()}` : null;
    res
      .status(200)
      // Neutro: esta página no sabe si el pago salió (la app lo consulta al volver).
      .send(page('Back to the app', 'Return to the app to see your payment status.', href));
  }
}
