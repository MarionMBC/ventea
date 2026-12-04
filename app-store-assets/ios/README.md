# Capturas App Store (iOS) — Carolina Hot Chicken

Lo que se sube a App Store Connect está en `png/`. Orden = número del archivo.

| # | Archivo | Pantalla | Titular |
|---|---|---|---|
| 1 | `01-home.png` | Inicio | HOT CHICKEN, ORDER AHEAD |
| 2 | `02-product.png` | Detalle del producto (nivel de picante) | PICK YOUR HEAT LEVEL |
| 3 | `03-menu.png` | Menú | THE WHOLE MENU IN YOUR HAND |
| 4 | `04-cart.png` | Carrito | YOUR ORDER, YOUR WAY |
| 5 | `05-tracking.png` | Seguimiento del pedido | TRACK YOUR ORDER LIVE |
| 6 | `06-rewards.png` | Perfil con puntos | EARN POINTS ON EVERY ORDER |

## Carpetas

- `png/iphone/` — iPhone 6.9", **1320 × 2868**, PNG RGB sin alfa.
- `png/ipad/` — iPad 13", **2064 × 2752**, PNG RGB sin alfa.
- `svg/<device>/` — el diseño fuente (autocontenido: captura, logo y fuentes Barlow en base64).
- `raw/<device>/` — capturas reales de la app (iPhone 440×956 @3x, iPad 1032×1376 @2x).
- `tools/` — `capture.mjs` (capturas) y `frames.mjs` (SVG → PNG).

## Datos

- Menú, precios, fotos, sucursales y logo: reales, de la API de producción (solo GET).
- Cliente, puntos, carrito y pedido: **ficticios**, inyectados en el navegador
  (`localStorage` + respuestas simuladas con `page.route`). Ninguna petición que no
  sea GET llega a la API: el script las aborta.

## Regenerar

```sh
# 1. App con la marca Carolina, proxy /api → producción
cd apps/mobile
VENTEA_BRAND_FILE=brands/brand.carolina.json \
API_PROXY_TARGET=https://api.carolinahotchicken.com npm run dev

# 2. En otra terminal, desde la raíz del repo
npx playwright-core install chromium-headless-shell   # solo la primera vez
node app-store-assets/ios/tools/capture.mjs            # raw/ (all | iphone | ipad, --only=home)
node app-store-assets/ios/tools/frames.mjs             # svg/ + png/

# 3. Verificar
sips -g pixelWidth -g pixelHeight -g hasAlpha app-store-assets/ios/png/*/*.png
```

Titulares y colores: `SCREENS` en `tools/frames.mjs`. Necesita ImageMagick (`magick`).
