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
3. Square redirige a `/api/payments/square/return` → página HTML mínima neutra ("Return to the app to see your payment status") con botón a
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
   `paymentStatus: "paid"` (= reembolsar en Square), la API registra `NEEDS REFUND` en el log de error y el historial
   del panel lo marca "Refund in Square". Sin reembolsos automáticos: el local reembolsa en Square y toca "Mark refunded"
   (`POST /api/staff/orders/:id/refunded`, `paymentStatus: "refunded"`), que quita el aviso.
8. Un pedido cobrado por Square (`paymentStatus: "paid"`) no se cancela desde la app: 409 `ORDER_ALREADY_PAID`; la app no
   ofrece "Cancel order". Si el link de pago no se puede borrar en Square, ni el cancel (502) ni el vencimiento
   (reintenta a los 5 min) cancelan el pedido.
9. Puntos ganados = subtotal − descuento (sin el impuesto de Square). Límites: crear pedido 5/min y refresh 10/min por
   cliente (429); webhook 600/min por IP (`SQUARE_WEBHOOK_RATE_LIMIT_PER_MINUTE`; Square reintenta los 429).

## Errores

Cuerpo: `{ "statusCode": number, "message": string, "error": string, "code"?: string }`. La app decide por `code`
(`message` es texto para humanos y puede cambiar).

| HTTP | `code`                         | Cuándo                                                                                                                | Qué hace la app                                                           |
| ---- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 409  | `MENU_CHANGED`                 | `POST /api/orders`: Square cotiza otro precio o ya no tiene un ítem/opción                                            | Recarga menú/carrito; reintenta con Idempotency-Key NUEVA                 |
| 502  | `PAYMENT_PROVIDER_UNAVAILABLE` | `POST /api/orders`, `payment/refresh` o `cancel`: Square no responde                                                  | Reintentar más tarde (en `POST /api/orders` puede ser con la misma clave) |
| 409  | `ORDER_ALREADY_PAID`           | `POST /api/orders/:id/cancel` de un pedido que Square ya cobró (`pending_payment` recién pagado o `confirmed` pagado) | Recargar el pedido (`GET /api/orders/:id`): ya está `confirmed`           |

`MENU_CHANGED` y `PAYMENT_PROVIDER_UNAVAILABLE` al crear NO dejan pedido en Ventea (se descarta y los puntos se
devuelven) ni orden Square abierta (el link se borra o nunca se creó): el intento no aparece en `GET /api/orders`.

## Pantalla de regreso

`GET /api/payments/square/return?order=<uuid>`: HTML estático (CSP sin scripts). `APP_URL_SCHEME` (default
`com.carolinahotchicken.app`) se normaliza a minúsculas y se valida (`^[a-z][a-z0-9+.-]*$`) al arrancar; si no valida,
la página solo dice "vuelve a la app", sin botón. Id que no es uuid ⇒ 400 sin link.

## Estados que ve la app

`pending_payment` = "Waiting for payment" (botón "Pay now" reabre `payment.checkoutUrl`, "Cancel order").
`payment.checkoutUrl` viene en `GET /api/orders` y `GET /api/orders/:id` solo mientras `pending_payment` (después `null`).
También es `null` en un `pending_payment` cuyo link ya se retiró (cancelación o vencimiento en curso): sin URL la app no
ofrece "Pay now".
`confirmed` en adelante = igual que hoy.
