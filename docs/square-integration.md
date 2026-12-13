# Integración Square (Carolina Hot Chicken) — contrato API ↔ app

Square es la fuente de verdad de menú, pedidos de cocina y cobro. Ventea guarda cuentas, puntos, historial y
estado para la app. Tareas: TASK-037 (catálogo), TASK-038 (pagos y webhook), TASK-039 (app Android/iOS).

## Activación

Solo si la instalación tiene `SQUARE_ACCESS_TOKEN` y el tenant es `SQUARE_TENANT_SLUG`. Si no, pago en el local como hoy.
`GET /api/tenant` agrega `onlinePayment: "square" | null`.

## Pedido con pago

1. `POST /api/orders` (igual que hoy, Idempotency-Key). Con Square activo responde la orden con
   `status: "pending_payment"`, `paymentStatus: "pending"` y
   `payment: { provider: "square", checkoutUrl: string, expiresAt: ISO }`.
   La API crea la orden en Square (catalog_object_id de variación + modifiers, ticket "APP · <nombre>", fulfillment PICKUP,
   `source.name` "Carolina Hot Chicken app", reference_id `app-<orderId>`, descuento ad-hoc si se canjearon puntos) y un
   Payment Link (Checkout API) con `redirect_url` = `<PUBLIC_API_URL>/api/payments/square/return?order=<id>`,
   email/teléfono del cliente en el `recipient` del PICKUP (con fulfillment Square rechaza `pre_populated_data.buyer_email`). El total cobrado es el que calcula Square (impuesto incluido: `taxCents` y
   `totalCents` de la orden pasan a ser los de Square); si el subtotal o el descuento de Square difieren de los de Ventea
   → 409 `MENU_CHANGED` (y se dispara resync). Reintento con la misma Idempotency-Key ⇒ mismo pedido y mismo link.
2. La app abre `checkoutUrl` en el navegador del sistema (SFSafariViewController / Custom Tabs, `@capacitor/browser`).
3. Square redirige a `/api/payments/square/return` → página HTML mínima "Payment received" con botón a
   `<bundleId>://orders/<id>` (esquema propio de la app) y cierre.
4. La app, al cerrarse el navegador (`browserFinished`) o al recibir el deep link (`appUrlOpen`), llama
   `POST /api/orders/:id/payment/refresh` → la API consulta Square y devuelve la orden; pagada ⇒
   `status: "confirmed"`, `paymentStatus: "paid"`.
5. Webhook `POST /api/webhooks/square` (firma HMAC `x-square-hmacsha256-signature` sobre URL+raw body, idempotencia por
   event_id) hace lo mismo sin depender de la app: `payment.updated`/`order.updated` ⇒ pagado;
   `order.fulfillment.updated` ⇒ estado de cocina (PROPOSED/RESERVED → preparing, PREPARED → ready, COMPLETED → completed,
   CANCELED → cancelled) con push y puntos como hoy; `catalog.version.updated` ⇒ sync (TASK-037).
6. Sin pagar a los `SQUARE_PAYMENT_TTL_MIN` (default 30) → `cancelled` (puntos canjeados devueltos). El cliente puede
   cancelar un `pending_payment` con `POST /api/orders/:id/cancel`. Antes de cancelar (cliente, panel o vencimiento) la
   API borra el Payment Link y vuelve a mirar Square: si ya cobró, el pedido queda `confirmed`/`paid` y el cancel del
   cliente responde 409 `ORDER_ALREADY_PAID`. Un pedido cobrado nunca se cancela.
7. Si aun así llega un pago (webhook) de un pedido que Ventea ya canceló, no se reabre: queda `cancelled` con
   `paymentStatus: "paid"` (= reembolsar en Square) y la API registra `NEEDS REFUND` en el log de error.

## Errores

Cuerpo: `{ "statusCode": number, "message": string, "error": string, "code"?: string }`. La app decide por `code`
(`message` es texto para humanos y puede cambiar).

| HTTP | `code`                         | Cuándo                                                                     | Qué hace la app                                                           |
| ---- | ------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 409  | `MENU_CHANGED`                 | `POST /api/orders`: Square cotiza otro precio o ya no tiene un ítem/opción | Recarga menú/carrito; reintenta con Idempotency-Key NUEVA                 |
| 502  | `PAYMENT_PROVIDER_UNAVAILABLE` | `POST /api/orders`, `payment/refresh` o `cancel`: Square no responde       | Reintentar más tarde (en `POST /api/orders` puede ser con la misma clave) |
| 409  | `ORDER_ALREADY_PAID`           | `POST /api/orders/:id/cancel` de un `pending_payment` que Square ya cobró  | Recargar el pedido (`GET /api/orders/:id`): ya está `confirmed`           |

`MENU_CHANGED` y `PAYMENT_PROVIDER_UNAVAILABLE` al crear NO dejan pedido en Ventea (se descarta y los puntos se
devuelven) ni orden Square abierta (el link se borra o nunca se creó): el intento no aparece en `GET /api/orders`.

## Pantalla de regreso

`GET /api/payments/square/return?order=<uuid>`: HTML estático (CSP sin scripts). `APP_URL_SCHEME` (default
`com.carolinahotchicken.app`) se normaliza a minúsculas y se valida (`^[a-z][a-z0-9+.-]*$`) al arrancar; si no valida,
la página solo dice "vuelve a la app", sin botón. Id que no es uuid ⇒ 400 sin link.

## Estados que ve la app

`pending_payment` = "Waiting for payment" (botón "Pay now" reabre `payment.checkoutUrl`, "Cancel order").
`payment.checkoutUrl` viene en `GET /api/orders` y `GET /api/orders/:id` solo mientras `pending_payment` (después `null`).
`confirmed` en adelante = igual que hoy.
