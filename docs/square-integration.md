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

## Sync de catálogo (TASK-037): qué manda cada lado

- **Qué entra (TASK-040, mismas reglas que la web de Carolina, main d2556d5)**: todo ítem vendible en la location
  (presente, no archivado, no oculto online, con alguna variación de precio fijo). El precio de cada variación es el de
  la location (`location_overrides.price_money`) si lo tiene, si no el general; sin `ordinal`, la variación va primera.
  - **Categorías**: primero las hijas del menú `SQUARE_MENU_NAME` en su orden; después el resto de categorías comunes
    y de otros menús en el orden de Square, fusionadas por nombre sin mayúsculas (la fusionada conserva el id ya
    vinculado en Ventea, aunque Square reordene); al final "More" (la de Square si existe, si no una propia con
    `squareId` `MORE`) para lo que no tiene categoría o cuelga directo de un menú raíz. Nunca categorías de cocina.
    Solo se crean categorías con ítems. Cada ítem va en UNA categoría: la primera en ese orden (si está en el menú
    elegido, la de ese menú).
  - **Duplicados** (mismo nombre sin mayúsculas/espacios/signos y mismos precios) quedan una vez: gana el del menú
    elegido, después el que tiene categoría, después el que tiene algo disponible.
  - **Modificadores**: precio y agotado por `location_overrides`. Picante (listas "Heat Level…"): sin mínimo explícito
    es elección obligatoria de UNO aunque la lista sea de selección múltiple; un nivel agotado en la location no se
    ofrece. Resto: mínimo explícito de Square o, sin él, lista de selección única con todas las opciones a $0 =
    obligatoria; una lista $0 de selección múltiple son extras opcionales.
  - **No disponible** (sin perder el id): todas las variaciones agotadas, todo el picante agotado, o una elección
    obligatoria con menos opciones disponibles que su mínimo.
  - Con el catálogo de producción del 2026-12-13: 63 ítems en 12 categorías (antes 26 en 10).

- **Square manda en el menú**: contenido (nombre, descripción, precio con `location_overrides.price_money` de la location
  configurada, tamaños, modificadores en el `ordinal` del ítem, imagen salvo la del panel), **disponibilidad** y
  **orden** de categorías e ítems. Cada sync reemplaza lo editado en el panel para esos campos.
- **La foto del panel gana** (decisión de producto): subir o reemplazar la foto de un ítem en el panel marca
  `imageFromPanel`; desde ahí el sync no toca `imageUrl` aunque Square tenga, cambie o quite la suya (solo sigue la URL
  de Square en `squareImageUrl`) y nunca libera esa foto. Quitar la foto en el panel apaga la marca y el próximo sync
  trae la de Square. Sin foto del panel, Square manda: si cambia su imagen se reemplaza; si la quita, se quita y el
  medio se libera. Solo se libera una foto que vino de Square. Reenviar la misma foto al guardar un ítem no la marca como del panel. El sync toma el lock de
  medios antes de leer los ítems (el mismo que el panel al cambiar una foto) y solo escribe la imagen si la marca no
  cambió; las imágenes de Square importadas que no se aplican (foto del panel, o sync fallido) se liberan.
- **Propio de Ventea** (el sync lo fija solo al crear o vincular y después no lo pisa): la **pausa de la sucursal**
  (`isActive`/`acceptsOrders`) y **ocultar una categoría** (`isActive`). Al vincular o crear la sucursal de Square, las
  demás sucursales activas dejan de recibir pedidos; si después el staff reabre alguna, el sync no la vuelve a cerrar.
- **Panel**: con Square activo `GET /api/staff/menu` devuelve `menuSource: "square"`, `squareLinked` por categoría e ítem
  y `squareSyncError` (último sync que no se aplicó en esa réplica, o `null`). El panel muestra un aviso fijo, el error
  del último sync si lo hay, y desactiva (con el aviso "Managed in Square") crear ítems, categorías, grupos y opciones, y
  agotar, ordenar o borrar lo que vino de Square. La API responde `409` con `code: "SQUARE_MANAGED_MENU"` a:
  `POST` de ítems, categorías, grupos y opciones; disponibilidad, orden o borrado de un ítem vinculado; orden de una
  categoría vinculada. Ocultar una categoría o editar textos sigue permitido (los textos los reemplaza el próximo sync).
  Como con Square activo todo lo que queda en el menú está vinculado, en la práctica el arrastre y las flechas de orden
  quedan bloqueados en todo el panel (categorías e ítems).
- **`squareSyncError` es por réplica**: se guarda en memoria del proceso que corrió el sync (`code` + `params`, el panel
  lo traduce) y se pierde al reiniciar. Limitación aceptada: hoy la instalación de Carolina corre una sola réplica; con
  varias, el aviso puede aparecer o no según la réplica que atienda el panel.
- **Freno de vaciado**: si el menú de Square llega sin ítems, o el sync sacaría más del 50 % de los ítems ya vinculados,
  no se aplica nada (`409` en el panel y queda como `squareSyncError`). Si el cambio es real: el dueño desde el panel
  (`POST /api/staff/square/sync` con body `{ "force": true }`; un encargado recibe `403`) o el CLI
  `square-sync --tenant <slug> --force`.
- **Sucursal**: se vincula la única sucursal activa sin `squareLocationId`; si no hay ninguna se crea (respeta el límite
  del plan; exige coordenadas en Square). Con más de una activa sin vincular el sync falla y hay que vincular a mano:

  ```sql
  UPDATE locations SET "squareLocationId" = '<SQUARE_LOCATION_ID>'
  WHERE "tenantId" = '<tenantId>' AND id = '<locationId>';
  ```

## Revertir la migración `20261213000000_square_integration`

Primero la de la foto del panel (`20261214000000_menu_item_image_from_panel`), si se aplicó:

```sql
BEGIN;
ALTER TABLE "menu_items" DROP COLUMN IF EXISTS "imageFromPanel";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261214000000_menu_item_image_from_panel';
COMMIT;
```

Después la de la integración:

La migración solo agrega columnas, índices y una tabla. Antes de revertir, apagar Square (sin `SQUARE_ACCESS_TOKEN`) y
desplegar el código anterior. Se pierden los vínculos con Square, los ids de pago de Square de los pedidos y el registro
de eventos del webhook; menú, sucursales y pedidos quedan.

```sql
BEGIN;
DROP INDEX IF EXISTS "orders_tenantId_squareOrderId_key";
DROP INDEX IF EXISTS "orders_status_paymentExpiresAt_idx";
DROP INDEX IF EXISTS "modifier_options_tenantId_groupId_squareId_key";
DROP INDEX IF EXISTS "modifier_groups_tenantId_squareId_key";
DROP INDEX IF EXISTS "menu_items_tenantId_squareItemId_key";
DROP INDEX IF EXISTS "menu_categories_tenantId_squareId_key";
DROP INDEX IF EXISTS "locations_tenantId_squareLocationId_key";
DROP TABLE IF EXISTS "square_webhook_events";
ALTER TABLE "orders" DROP COLUMN IF EXISTS "squarePaymentLinkId", DROP COLUMN IF EXISTS "squareOrderId",
  DROP COLUMN IF EXISTS "squareCheckoutUrl", DROP COLUMN IF EXISTS "paymentProvider",
  DROP COLUMN IF EXISTS "paymentExpiresAt";
ALTER TABLE "modifier_options" DROP COLUMN IF EXISTS "squareId";
ALTER TABLE "modifier_groups" DROP COLUMN IF EXISTS "squareId";
ALTER TABLE "menu_items" DROP COLUMN IF EXISTS "squareVariationId", DROP COLUMN IF EXISTS "squareItemId",
  DROP COLUMN IF EXISTS "squareImageUrl";
ALTER TABLE "menu_categories" DROP COLUMN IF EXISTS "squareId";
ALTER TABLE "locations" DROP COLUMN IF EXISTS "squareLocationId";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261213000000_square_integration';
COMMIT;
```

Si hay pedidos en `pending_payment` (TASK-038), cancelarlos antes: sin la integración nadie podría pagarlos ni vencerían solos.
