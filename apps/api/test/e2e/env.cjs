/*
 * Entorno de los e2e. Todo explícito: el AppModule también lee ../../.env, y
 * cualquier variable que no se fije acá se colaría desde la config de desarrollo.
 *
 * E2E_DATABASE_URL apunta a otra base si hace falta (CI, otro puerto). El nombre
 * de la base tiene que terminar en `_test`: global-setup la borra y la recrea.
 */
const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ||
  'postgresql://ventea:ventea_local_dev@localhost:5432/ventea_test?schema=public';

Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: E2E_DATABASE_URL,
  JWT_SECRET: 'e2e-only-not-a-real-secret',
  JWT_ACCESS_TTL: '15m',
  JWT_REFRESH_TTL: '30d',
  TENANT_MODE: 'multi',
  TENANT_SLUG: '',
  TENANT_BASE_DOMAIN: 'ventea.tech',
  DEFAULT_TENANT_SLUG: '',
  // Cobro (TASK-005): sin pasarela real; los tests de tarjeta inyectan FakeGateway. El
  // ciclo lo corren los tests con un reloj propio, nunca el scheduler.
  BILLING_MODE: 'manual',
  BILLING_SCHEDULER_ENABLED: 'false',
  // Altas de tarjeta por IP y día: todos los e2e salen de 127.0.0.1.
  BILLING_IP_RATE_LIMIT_PER_DAY: '1000',
  // Pedidos y webhook de Square (TASK-038): los e2e crean muchos pedidos por cliente y
  // llaman al webhook desde 127.0.0.1; los tests de límite los bajan en runtime.
  ORDERS_RATE_LIMIT_PER_MINUTE: '1000',
  ORDERS_REFRESH_RATE_LIMIT_PER_MINUTE: '1000',
  SQUARE_WEBHOOK_RATE_LIMIT_PER_MINUTE: '1000',
  // QR de puntos (TASK-048): el tope por defecto (10/min por cliente), que el e2e prueba.
  REWARDS_QR_RATE_LIMIT_PER_MINUTE: '',
  // Ventana del QR (TASK-048): la de por defecto (30 s), con la que el e2e firma sus tokens.
  REWARDS_QR_WINDOW_SECONDS: '',
  // Checkout como invitado (TASK-047): alta pública por IP y por marca; registro y login por IP.
  // Todos los e2e salen de 127.0.0.1: los tests de límite los bajan en runtime.
  AUTH_GUEST_RATE_LIMIT_PER_HOUR: '1000',
  AUTH_GUEST_TENANT_RATE_LIMIT_PER_HOUR: '1000',
  AUTH_REGISTER_RATE_LIMIT_PER_HOUR: '100000',
  AUTH_LOGIN_RATE_LIMIT_PER_HOUR: '100000',
  // Retención de invitados sin pedidos (TASK-047): la corre el test con su reloj, nunca el scheduler.
  GUEST_RETENTION_DAYS: '',
  // Google / Apple (TASK-050): apagado. La suite que lo usa inyecta config y un JWKS local; el de
  // límite baja el tope en runtime.
  GOOGLE_CLIENT_IDS: '',
  APPLE_CLIENT_IDS: '',
  SOCIAL_LOGIN_TENANT_SLUGS: '',
  AUTH_SOCIAL_RATE_LIMIT_PER_HOUR: '1000',
  // Medios (TASK-016): directorio temporal propio, nunca el de desarrollo. Cuota y rate limit
  // por defecto (200 MB, 60/h): los tests que los prueban los bajan con su propia app.
  MEDIA_DIR: require('node:path').join(require('node:os').tmpdir(), 'ventea-e2e-media'),
  MEDIA_QUOTA_MB: '',
  MEDIA_UPLOAD_RATE_LIMIT_PER_HOUR: '',
  DEVICE_REGISTER_RATE_LIMIT_PER_HOUR: '',
  MEDIA_PUBLIC_BASE_URL: '',
  // Push (TASK-016): clave aleatoria de 32 bytes por corrida (nada literal que parezca un
  // secreto). Cifra y descifra en el mismo proceso; el transporte es FakePushTransport.
  PUSH_CREDENTIALS_KEY: require('node:crypto').randomBytes(32).toString('hex'),
  // Correo (TASK-021): sin SMTP (no-op) salvo que el test inyecte FakeMailTransport; los
  // schedulers apagados (los tests despachan con kick/dispatchPending y su propio reloj).
  SMTP_URL: '',
  MAIL_FROM: '',
  MAIL_REPLY_TO: '',
  PLATFORM_ALERT_EMAILS: '',
  MAIL_RATE_LIMIT_PER_MINUTE: '',
  MAIL_SCHEDULER_ENABLED: 'false',
  LIFECYCLE_EMAILS_INTERVAL_MINUTES: '',
  // Square (TASK-037/038): apagado. Los tests que lo usan inyectan cliente fake y config propia.
  SQUARE_ACCESS_TOKEN: '',
  SQUARE_LOCATION_ID: '',
  SQUARE_TENANT_SLUG: '',
  SQUARE_SYNC_INTERVAL_MIN: '0',
  SQUARE_PAYMENT_EXPIRY_ENABLED: 'false',
  SQUARE_WEBHOOK_SIGNATURE_KEY: '',
  SQUARE_WEBHOOK_URL: '',
});

module.exports = { E2E_DATABASE_URL };
