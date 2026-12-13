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
   email/teléfono del cliente pre-cargados. El total cobrado es el que calcula Square; si difiere del de Ventea → 409
   `MENU_CHANGED` (y se dispara resync).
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
   cancelar un `pending_payment` con `POST /api/orders/:id/cancel`.

## Estados que ve la app

`pending_payment` = "Waiting for payment" (botón "Pay now" reabre `checkoutUrl`, "Cancel order").
`confirmed` en adelante = igual que hoy.
