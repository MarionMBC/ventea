# Problemas conocidos

_Bugs, deuda o limitaciones abiertas que afectan al trabajo futuro. Borrar la entrada cuando se resuelva._

## Cobro: requisitos antes de activar `BILLING_MODE=ms-payments` en producción (TASK-005)
Ninguno aplica con `BILLING_MODE=manual`, que es el modo actual.
- **PCI:** migrar el alta de tarjeta a capture-context (Microform) para que el PAN no toque la API. Hoy está bloqueada en producción salvo `ALLOW_RAW_CARD_API=true`.
- **Card-testing:** tope global de altas de tarjeta por día, además de los límites por IP y por marca.
- **Alta de tarjeta con período vigente:** hoy cambia el plan de inmediato. Definir si debe esperar al próximo período.
- **Sandbox:** probar CyberSource de punta a punta (establish + recurring) antes de producción. Pasos en `docs/deployment.md`.

## Suscripciones: seguimiento (review de TASK-007)
- **Preexistente:** una suscripción `active` con el período vencido y un intento de cobro abierto que nadie resuelve sigue atendiendo sin límite. El ciclo no la pasa a `past_due` mientras haya un intento abierto. Arreglo: tope de días con intento abierto, luego `past_due` + alerta.
- **`SubscriptionBanner`:** un `past_due` anómalo (sin gracia y sin ser prueba vencida) muestra «Tu prueba terminó».
- **Términos:** la frase «el pago no se cobra solo» vale solo con `BILLING_MODE=manual`. Reescribirla al activar la pasarela.

## Agentes: no limpiar el scratchpad compartido (2026-10-09)
Un reviewer hizo `rm -rf` de todo el scratchpad de la sesión y borró scripts de otros agentes y del orquestador. Regla: cada agente limpia **solo** lo que creó (en su subcarpeta propia), nunca la raíz del scratchpad. Los scripts de verificación que importan se copian a la carpeta de artifacts de su tarea.

## Push y medios: pendientes (TASK-016)
- **FCM no verificado contra Firebase real** (sin proyecto de prueba). Probar con una marca de prueba antes de prometer avisos a un cliente (pasos en `docs/white-label.md#push`).
- **Push sin cola persistente**: un reinicio con envíos en vuelo pierde esos avisos; sin reintentos ante errores transitorios de FCM.
- **Rate limit de subidas en memoria** (por proceso), como el resto: con > 1 réplica pasar a Redis.
- **Rotar `PUSH_CREDENTIALS_KEY`** exige recargar las credenciales FCM de todas las marcas (no hay re-cifrado).
- GitHub: crear los Environments por slug con «main» + revisores ANTES de cargar los secrets de firma de iOS.
- Verificar el email del dueño antes de abrir el signup al público (bienvenida a email no verificado).

## App: mensajes de error de la API en español (2026-12-08, TASK-031)
La app muestra `error.message` de la API (español) aunque la UI esté en inglés, p. ej. login fallido «Email o contraseña incorrectos». Tarea TASK-032.

## Push: registrar dispositivo de un cliente recién borrado da 500 (FK) en vez de 401 (2026-12-08, review TASK-031)
Caso de borde preexistente en `devices.service.ts`. Además: no hay e2e de concurrencia borrado vs pedido.

## Push: envío de avisos lee dispositivos sin lock (2026-12-08, review TASK-034)
Si un token cambia de dueño entre la lectura y el envío, el aviso puede llegar al dueño nuevo. Ventana de milisegundos.

## Square sync: medio huérfano si la corrida y la limpieza fallan (aceptado, TASK-041)
Si una corrida del sync falla después de subir fotos y `releaseUnused` también falla, esas fotos quedan en el almacenamiento sin uso. Aceptado: raro (dos fallas seguidas), solo ocupa espacio. Reintentar la limpieza en la corrida siguiente queda fuera de alcance.

## 2026-12-15 — Instalación dedicada (Carolina) puede caer en 402 cuando venza su suscripción
`create-tenant` crea la suscripción `active` con `currentPeriodEnd = alta + 1 año` (default `--interval year`).
Con `BILLING_MODE=manual` nadie la renueva: al vencer pasa a `past_due`, 7 días de gracia y el middleware de
suscripción responde 402 a toda la API (menú, pedidos, login). `TENANT_MODE=single` no tiene exención.
Carolina se dio de alta ~2026-10-28 → corte estimado ~2027-11-04 (verificar la fecha real en la base de Carolina).
Hoy no afecta (prod responde 200). Arreglo propuesto: exentar `TENANT_MODE=single` del 402 (o flag
`SUBSCRIPTION_ENFORCEMENT=false` en el compose dedicado), o extender el período en la base. Detectado en la review
de TASK-043. Los avisos por correo de esa suscripción ya están apagados (LIFECYCLE_EMAILS_ENABLED='false').
