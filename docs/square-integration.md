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
   **Impuestos (TASK-057):** la orden lleva `pricing_options.auto_apply_taxes: true`. Sin esa opción Square NO cobra los
   impuestos del catálogo en órdenes creadas por API, aunque el ítem los tenga asignados. Las tasas se editan solo en Square
   (Dashboard → Taxes, asignadas a los ítems y a la location); Carolina: SC State Tax 8 % + Hospitality Tax 2,5 %, aditivos.
   Los precios del menú son sin impuesto; la app lo avisa en el checkout y lo desglosa en el seguimiento del pedido.
   En producción desde 2026-12-28: deploy `fd7d15e` (rollback `ef14150`), Android 1.5.3 (22), release `6iespb5au01ao`.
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
  - **`SQUARE_MENU_ONLY=true`** (TASK-042, Carolina prod con `SQUARE_MENU_NAME=CAROLINA NEW`): solo entran los
    ítems que están en alguna sección del menú elegido; las categorías comunes, las de otros menús y "More" quedan
    fuera (sus ítems salen del menú de Ventea en el próximo sync), igual que los ítems colgados directo del menú raíz
    sin sección. El primer sync tras activarlo suele superar el 50 % de bajas: correr el CLI con `--force`.
  - **Duplicados** (mismo nombre sin mayúsculas/acentos latinos/espacios/signos —letras y marcas de cualquier
    alfabeto cuentan— y mismos precios) quedan una vez: gana el del menú elegido, después el que tiene categoría,
    después el que tiene algo disponible.
  - **Modificadores**: precio y agotado por `location_overrides`. Picante (listas "Heat Level…"): siempre obligatorio,
    como en la web: sin mínimo explícito (o con mínimo 0) es elección de UNO aunque la lista sea de selección múltiple;
    en una lista de selección múltiple un mínimo explícito mayor manda (en una de selección única, siempre UNO). Un
    nivel agotado en la location no se ofrece. Resto: mínimo explícito de Square o, sin él, lista de selección única
    con todas las opciones a $0 = obligatoria; una lista $0 de selección múltiple son extras opcionales.
  - **No disponible** (sin perder el id): todas las variaciones agotadas, o una elección obligatoria (picante
    incluido) con menos opciones disponibles que su mínimo: agotadas, o ninguna presente en la location. Una lista sin
    opciones en absoluto (o solo borradas) no bloquea.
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

### Sucursal anunciada («Coming soon», TASK-056)

La API usa **una sola** location de Square (`SQUARE_LOCATION_ID`): menú, agotados, pedidos y cobros. Una segunda sucursal
con `acceptsOrders=true` cobraría en la primera. Mientras no haya ruteo por sucursal, la nueva se anuncia así:

- Fila activa (`isActive=true`), **sin pedidos** (`acceptsOrders=false`) y dirección `To be defined`. La app la lista en
  «Pickup at» como «<nombre> · Coming soon», deshabilitada; `POST /api/orders` la rechaza con `400`.
- Con dirección real y `acceptsOrders=false` se considera **en pausa** y no se lista: no cargar la dirección antes de abrir.
- No activar «recibe pedidos» en el panel hasta que cada sucursal use su propia location de Square.

**Estado en Carolina (2026-12-28)**: «New location» (`24851ebe-23f1-475c-8423-28e09fda3418`) creada en producción sin
pedidos; deploy `ef14150` (rollback `decc9fd`), Android 1.5.2 (21) en App Distribution (release `4kq8t0vl43cvo`).
Pendiente del dueño: nombre, dirección, teléfono, horario y Location ID de Square. Para quitarla:
`DELETE FROM locations WHERE id = '24851ebe-23f1-475c-8423-28e09fda3418';` (no tiene pedidos).

## Puntos configurados en Square (TASK-048, TASK-052)

Square no tiene bono de registro ni «QR que da N puntos» (y Carolina no usa Square Loyalty): el
saldo vive en Ventea y **todo el programa de puntos** se edita en un **ítem de configuración** del
catálogo de Square, «App Rewards» por defecto (`SQUARE_REWARDS_ITEM_NAME`). Con Square conectado
para la marca, Square es la **única** fuente (TASK-052): el panel `/rewards` lo muestra en solo
lectura (también el interruptor, sin botón de guardar), su `PUT /api/staff/rewards/program` no
escribe nada y el import de menú (`menu-import`) no toca el programa.

**Transición (salvaguarda)**: mientras el sync nunca vio «App Rewards» para la marca, el programa
**conserva su configuración actual** (no se apaga): el sync no lo toca y avisa en el log, y el
panel, igual de solo lectura, dice «Para cambiar los puntos, crea el ítem «App Rewards» en Square
con estas variaciones…» con los valores vigentes. Desde el primer sync que lo encuentra, manda
Square.

### Guía para el dueño: las 5 variaciones

En el Dashboard de Square: **Artículos → Crear artículo** «App Rewards», con estas variaciones de
precio fijo. El **precio de cada variación es el valor** (no se cobra nunca: el ítem no entra al
menú de la app). Los nombres también valen en español («Registro», «Por dólar», «Escaneo QR»,
«Valor del punto», «Mínimo para canjear»).

| Variación     | Qué fija                                        | Ejemplo de precio | Resultado                           |
| ------------- | ----------------------------------------------- | ----------------- | ----------------------------------- |
| `Sign up`     | Bono de puntos al crear la cuenta               | $50.00            | 50 puntos al registrarse            |
| `Per $1`      | Puntos por cada $1 gastado (hasta 2 decimales)  | $1.50             | un pedido de $20 suma 30 puntos     |
| `QR scan`     | Puntos por escanear el QR del mostrador (1/día) | $25.00            | 25 puntos; $0 apaga el QR           |
| `Point value` | Valor de 1 punto al pagar con puntos (tope $1)  | $0.01             | 100 puntos = $1 de descuento        |
| `Min redeem`  | Mínimo de puntos para pagar con puntos          | $100.00           | hace falta usar al menos 100 puntos |

**Los precios no son dólares** (salvo `Point value`): Square solo guarda montos en un artículo, así
que «$50.00» en `Sign up` se lee como «50 puntos». `Point value` sí es plata: lo que vale un punto
al canjearlo.

**Sacarlo del POS y de la venta online**: en el artículo, **Canales → Editar** y quitar «Puntos de
venta» (y cualquier otro canal). Si queda en «Puntos de venta», un cajero lo puede cobrar por error.
No archivarlo: archivado = programa apagado.

**Estado en Carolina (2026-12-18)**: ítem creado por API (`6GNT3EXMADMXGYR2YRDB6Z36`), solo en la
location de la app, con los valores que tenía producción: Sign up $50 · Per $1 $1 · QR scan $10 ·
Point value $0.01 · Min redeem $200. Verificado en prod tras el sync: `GET /api/tenant` →
`qrScanPoints: 10`. Canal «Puntos de venta» quitado desde el Dashboard (Canales «0 de 4 · Oculto
en todos los canales»): por API no se puede, Square repone el canal POS aunque se mande
`channels: []`, y `sold_out` en `location_overrides` no persiste en variaciones sin inventario.
Sync posterior: programa sigue activo (no cuenta canales).

- **Activar / apagar**: el programa está activo mientras el ítem exista, no esté archivado y esté
  disponible en la location de la app (`SQUARE_LOCATION_ID`). Archivarlo o borrarlo apaga el
  programa en el próximo sync: los pedidos dejan de sumar y la app oculta los puntos. No vuelve
  a mandar el panel.
- **Si falta una variación, se mantiene el valor actual del programa; $0 lo desactiva** (en la
  location). Así crear el ítem a medias nunca corta puntos: para poner un valor en 0 se usa precio
  $0 (válido). Solo si el programa no tiene fila todavía, una variación ausente vale 0. Con
  `Point value` en $0 el punto vale $0: los clientes siguen sumando puntos y ven su saldo en
  Perfil, pero en el checkout **no aparece la sección de puntos** y la API rechaza cualquier
  canje (`400 El programa de puntos no permite canjes`). Con `Min redeem` en $0 no hay mínimo.
- **Variación con un valor que no sirve** (precio variable o vacío, negativo, `Point value` > $1,
  `Min redeem` > 10.000.000 puntos): se ignora, se conserva el último valor y el sync deja un aviso
  en el log (`… variación de «App Rewards» para redemptionValueCents ignorada (…)`). `Sign up`,
  `Per $1`y`QR scan` por encima de su tope se recortan al tope (10.000.000, 1000 y 1.000.000).
- Los cambios llegan con el próximo sync del menú (automático cada `SQUARE_SYNC_INTERVAL_MIN`, o
  «Sincronizar» en el panel). **Con `SQUARE_SYNC_INTERVAL_MIN=0` no hay sync periódico**: hay que
  sincronizar a mano después de cada cambio en Square, o el programa sigue con los valores
  anteriores. El aviso del panel de Puntos muestra la fecha y hora del último sync aplicado (de la
  réplica que respondió, en memoria: tras reiniciar la API no aparece hasta el próximo sync).

### Detalle técnico

- **Qué ítem cuenta**: el primero con ese nombre (sin mayúsculas/acentos) que no esté archivado y
  esté presente en la location configurada. Precio de cada variación: el override de esa location
  si lo tiene, si no el general. La primera variación válida de cada parámetro gana.
- El sync (`applyRewardsConfig`, en la transacción del sync) con el ítem escribe
  `configSource = square`, `isEnabled = true` y los 5 valores; sin cambios no escribe. Al crear la
  fila, una variación ignorada cuenta como 0. Sin el ítem: si `configSource` guardado es `square`
  (ya se vio alguna vez) solo apaga (`isEnabled = false`, los valores quedan); si es `panel` (o no
  hay fila) no toca nada, `rewards.pending = true` en el resultado y `warn` en el log.
- Un fallo de Square al listar el catálogo (5xx o red) aborta el sync entero (`502`): el programa
  y sus valores quedan intactos; no se confunde con «el ítem no está».
- **Quién manda**: `SquareSettings.enabledFor(slug)` (token + location + marca). El panel (y la
  pantalla del QR) lo usan para la solo lectura, también antes del primer sync; el import de menú
  aplica la misma regla (`squareConnected`, que el script calcula con el env de la instalación).
  `GET /api/staff/rewards` trae además `squareItemPending` (ítem aún no visto) y
  `squareLastSyncAt`. `configSource` guardado = el ítem ya se vio (lo pone el sync; un `PUT` del
  panel o un import sin Square lo vuelve a `panel`).
- **Quien edita el catálogo de Square fija los puntos.** Cada cambio queda en el log del sync
  (`Puntos de la marca <tenantId> cambiados desde Square: isEnabled true→false, qrScanPoints 30→40, …`).
- Marcas sin Square: todo sigue en el panel, sin cambios.
- **Pendiente del dueño**: la web de Carolina (otro repo) lee el mismo catálogo; hay que ocultar
  «App Rewards» de la venta online y del POS (en Square: sin canal online y fuera de los menús del
  punto de venta), o aparece como producto.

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
