# Marca blanca

Cómo el mismo código llega a la tienda de aplicaciones con la cara de cada cliente.

## Web: una instancia, un subdominio por marca

El menú público y el panel se sirven desde nuestra plataforma, en `<slug>.ventea.tech`
(ver [ADR 0007](adr/0007-saas-multi-tenant.md) y [deployment.md](deployment.md)). El
branding (`TenantBranding`) llega en la respuesta de la API y se aplica como variables CSS
en tiempo de ejecución, así que la misma imagen de contenedor se ve distinta por marca:

```
carolina-hot-chicken.ventea.tech  →  rojo, logo de Carolina
otra-marca.ventea.tech            →  azul, logo de la otra marca
```

Cliente nuevo = registro self-service (`POST /api/platform/signup`) o `create-tenant`: un
`INSERT` del tenant y el subdominio queda publicado por el cron de rutas. El dominio propio
(`pedidos.carolinahotchicken.cl`) es una feature del plan Pro, todavía sin implementar.

## Nativo: un binario por marca

Acá no hay atajo. Las tiendas exigen un bundle id propio, y el ícono y el nombre se
compilan dentro del artefacto. La app es **una plantilla** (`apps/mobile`, nacida de la
app de Carolina en TASK-018) y cada marca sale de ella con un archivo de configuración.

### Qué se fija al compilar y qué cambia sin publicar

| Qué                               | Fuente                                                              | ¿Cambia sin publicar? |
| --------------------------------- | ------------------------------------------------------------------- | --------------------- |
| `appId` / bundle id               | `brand.config.json` → `bundleId` (plantilla: `app.ventea.template`) | No                    |
| Nombre bajo el ícono              | `brand.config.json` → `appName`                                     | No                    |
| Tenant                            | nativo: `brand.config.json` → `tenantSlug`; web: el subdominio      | No                    |
| API                               | nativo: `brand.config.json` → `apiUrl`; web: mismo origen `/api`    | No                    |
| Ícono y splash                    | assets nativos, los genera TASK-019                                 | No                    |
| Push (Firebase)                   | `push.enabled` + `google-services.json` / plist de la marca         | No                    |
| Nombre en la app, colores, logo   | `GET /api/tenant` (con los del archivo como arranque)               | **Sí**                |
| Moneda y programa de puntos       | `GET /api/tenant`                                                   | **Sí**                |
| Menú, fotos (`imageUrl`), precios | `GET /api/menu`                                                     | **Sí**                |

**Web** (`<slug>.ventea.tech`, imagen nginx): el mismo build sirve a todas las marcas. La
marca sale del hostname (apex, `app.`, `www.`, `api.` u otro host → aviso «restaurante no
encontrado», sin llamadas) y la API es el mismo origen, así que `brand.config.json` no
decide nada ahí y `?tenant=` no existe en producción. **Nativo**: manda `brand.config.json`.

`brand.config.json` lo escribirá el generador (TASK-019) desde
`GET /api/platform/tenants/:slug/app/build-config`. Lo leen `vite.config.ts` (lo valida y lo
inyecta como `__BRAND__`) y `capacitor.config.ts` (`appId`, `appName`), así que un mismo
`cap sync` nunca mezcla dos marcas. Ejemplos para desarrollo: `apps/mobile/brands/`.

```bash
# web + nativo con otra marca, sin tocar brand.config.json
VENTEA_BRAND_FILE=brands/brand.carolina.json npm run build -w @ventea/mobile
cd apps/mobile && VENTEA_BRAND_FILE=brands/brand.carolina.json npx cap sync android
cd android && ./gradlew assembleDebug        # JDK 21 + ANDROID_HOME
```

### Tema: contraste AA calculado

Las superficies de la plantilla son neutras y oscuras; la marca va en acciones,
selección, badges y acentos. `src/brand/theme.ts` deriva todas las variables CSS de los
colores de la marca. En superficies rellenas (botones, badges) el color se oscurece en
pasos de 2 % hasta que el texto blanco pase 4.5:1 (#E23B2E → #D9392C); si hiciera falta más
de 20 % la marca cambiaría, y entonces va texto oscuro sobre el color original. Además: el
texto **sobre** el color (blanco, tinta o negro, el que pase 4.5:1)
y el color usado **como** texto (aclarado lo justo para 4.5:1 sobre las superficies).
Hover y pressed se alejan del color del texto, así que tampoco bajan de AA. Un secundario
casi negro (el default `#1F1D1B`) no sirve de acento sobre fondo oscuro: entonces el acento
es `accentColor` si la marca lo tiene, si no el primario.

### Idioma

Inglés y español (`src/i18n`). Gana el idioma del dispositivo si la app lo habla; si no, el
`defaultLanguage` de la marca. Ningún texto nombra una marca o un plato.

### Push

`@capacitor/push-notifications`, apagado salvo `push.enabled: true` (que el generador pone
solo si la marca tiene su `google-services.json` en Android o su `GoogleService-Info.plist` en
iOS): sin ese archivo el plugin de Android crashea en `register()`, así que la app ni lo
llama. El permiso se pide después del primer pedido, nunca al abrir. El token va a
`POST /api/devices` con sesión; al cerrar sesión se borra con `DELETE /api/devices/:id` antes de limpiar la sesión (con refresh si el token
venció, máximo ~3 s), se invalida el token en el dispositivo y se quitan las notificaciones
entregadas. Tocar una notificación con `data.orderId` abre el
seguimiento de ese pedido.

En iOS el plugin entrega el token de APNs, no el de FCM. Por eso la plantilla de Xcode trae
Firebase (`FirebaseCore` y `FirebaseMessaging` por Swift Package Manager, en el target App, no en
`CapApp-SPM`, que `cap sync` regenera) y `AppDelegate.swift` sigue la guía de Capacitor _Push
Notifications – Firebase_: configura Firebase solo si el binario trae
`GoogleService-Info.plist`, le pasa el token de APNs a Firebase Messaging y entrega a Capacitor
el token de FCM, que es el que se registra en la API. Sin el plist, Firebase queda apagado y la
app funciona igual, sin push.

**No verificado en un dispositivo real** (ni Android ni iOS) contra el envío de la API.

### Vista previa web de cualquier marca

```bash
# API local (localhost:3000) — el proxy de Vite evita CORS
npm run dev -w @ventea/mobile
# datos de producción, solo lectura de menú y marca
API_PROXY_TARGET=https://api.ventea.tech npm run dev -w @ventea/mobile
```

`http://localhost:5173/home?tenant=demo-burgers` (`&lang=es` fuerza idioma). Solo en `vite dev`: en producción web manda el host. En un binario
nativo `?tenant=` se ignora: una app, una marca.

### Firma

Un keystore por marca en `android/keystore.properties` (ignorado por git, plantilla en
`keystore.properties.example`). Sin ese archivo `assembleDebug` funciona y `release`
queda sin firmar.

## Mi marca y la app de cada marca (TASK-016)

El dueño edita su identidad en **Mi marca** (`/api/staff/brand`): nombre de la app, colores,
logo, ícono, descripción corta para la tienda, email de soporte, sitio e idioma. Logo, ícono y
fotos del menú se suben a Ventea (`POST /api/staff/media`): se re-codifican a WebP sin EXIF y se
sirven desde `/api/media/<tenantId>/<hash>.webp` (volumen `media`, ver
[deployment.md](deployment.md#medios-de-las-marcas)).

Con plan Pro o Cadena, el dueño **pide su app** (`POST /api/staff/brand/app-request`). Eso crea su
`AppConfig` en estado `requested`, que la plataforma ve en su cola (`GET
/api/platform/app-requests`) y avanza: `requested → building → in_review → published`. El
generador de apps (TASK-019) lee todo lo que necesita de `GET
/api/platform/tenants/:slug/app/build-config`.

**¿Quién publica en las tiendas?** Decidido en [ADR 0008](adr/0008-publicacion-apps-por-marca.md):
Pro en la cuenta de developer de Ventea, Cadena por defecto en la del cliente; la plataforma puede
cambiarlo (`publisher`).

**Firma y secretos**: un keystore por marca, fuera del repo. `.gitignore` ya bloquea
`*.keystore`, `*.jks`, `google-services.json` y `GoogleService-Info.plist`.

## Checklist de publicación

Antes de pasar la app a `building`:

1. Mi marca completa: `appDisplayName` (≤ 30), ícono cuadrado (≥ 1024 px de origen), logo,
   colores sin advertencias de contraste sin resolver, descripción corta (≤ 80), email de soporte
   y sitio `https://`.
2. Menú real con fotos propias, al menos una sucursal con horario y el programa de puntos
   configurado: es la diferenciación que pide Apple (4.2.6).
3. `bundleId` definitivo en `PATCH /api/platform/tenants/:slug/app` (no se puede cambiar después
   de publicar) y `publisher` según el plan.
4. Proyecto de Firebase de la marca con las apps Android e iOS de ese `bundleId`, APNs configurado
   en Firebase y la service account cargada (ver [Push](#push)).
5. Política de privacidad de la marca publicada y su URL a mano (ambas tiendas la exigen), con el
   mecanismo de borrado de cuenta.

Para publicar:

6. Generar el build con el `build-config` de la marca (TASK-019), `version` y `buildNumber`
   nuevos (el número de versión es compartido; el build number, por marca).
7. Firmar con el keystore / certificado **de esa marca** (cuenta de Ventea o del cliente, según
   `publisher`).
8. Fichas de tienda: nombre, descripción, capturas propias de la marca, categoría «Comida y
   bebida», clasificación de edad, formulario de seguridad de datos (Google) y etiquetas de
   privacidad (Apple): email, pedidos, token de dispositivo para avisos.
9. En la nota para la revisión de Apple: es la app oficial del restaurante, con su menú y
   sucursales; dar una cuenta de prueba.
10. Estado `in_review`; al aprobarse, `published` con los `storeUrls` de Android e iOS.
11. Probar en un teléfono real: instalar desde la tienda, crear un pedido, cambiar su estado
    desde el panel y ver la notificación.

## Push

Cada marca necesita **su propio proyecto de Firebase**: el token de push está atado al bundle id.
Ventea envía con **FCM HTTP v1** usando la service account de ese proyecto. Hoy **no está
verificado contra Firebase real** (no hay proyecto de prueba): los tests usan
`FakePushTransport`. Para configurarlo:

1. En Firebase, crear el proyecto de la marca y registrar las apps Android (`bundleId`) e iOS
   (mismo `bundleId`). Subir la clave APNs (`.p8`) de la cuenta que publica en _Cloud
   Messaging_.
2. _Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada_: baja un JSON.
3. Cargarlo (plataforma): `PUT /api/platform/tenants/<slug>/push-credentials` con ese JSON como
   body. Se guardan cifrados (AES-256-GCM con `PUSH_CREDENTIALS_KEY`) solo `project_id`,
   `client_email` y `private_key`; la respuesta dice `{configured: true, projectId}` y nunca
   devuelve la clave. Borrar el JSON local después.
4. `google-services.json` (Android) y `GoogleService-Info.plist` (iOS) van al build de la app,
   nunca al repo: se bajan de _Configuración del proyecto → General → Tus apps_ (la app Android
   o la app iOS de ese `bundleId`) y se dejan en `~/.ventea/brands/<slug>/` (ver
   [Push en el build](#push-en-el-build)).
5. La app registra el token con `POST /api/devices` al iniciar sesión y lo da de baja con
   `DELETE /api/devices/:id` al cerrarla.
6. Verificar: pedido de prueba → `preparing` desde el panel → notificación en el teléfono. En el
   log de la API: `Push preparing del pedido <código>: 1/1 enviados`. Si dice `no tiene
credenciales`, falta el paso 3; `FCM: envío rechazado (403 …)`, la service account no tiene
   permiso de FCM en ese proyecto.

Avisos que se mandan: pedido `preparing`, `ready`, `completed` y `cancelled` (por el local), en
el idioma de Mi marca (`es` · `en`).

**Versionado**: una versión del código produce N binarios. El número de versión es
compartido; el build number, por marca.

## Generador de apps y publicación (TASK-019)

`tools/brand-app` saca el binario de una marca de la plantilla sin tocarla: copia el proyecto
nativo a `dist-apps/.work/<slug>/` (gitignored), le aplica la marca y compila ahí. Dos marcas
nunca comparten copia, y `apps/mobile/android|ios` queda siempre como está en git.

### Android

```bash
# desde la plataforma (lo normal): token de admin de plataforma en el entorno, nunca en la línea
export VENTEA_PLATFORM_TOKEN=…            # POST /api/platform/auth/login, dura 1 h
npm run brand:app -- --tenant demo-burgers --release --api-url https://api.ventea.tech

# sin token, desde un archivo de apps/mobile/brands (desarrollo)
npm run brand:app -- --tenant demo-burgers --config-from file --release
```

Pasos: lee `GET /api/platform/tenants/:slug/app/build-config` (o el archivo) → escribe
`brand.config.json` y `capacitor.config.json` de la copia → íconos (legacy, redondo y
adaptativo en 5 densidades) y splash con sharp, desde el ícono de Mi marca o, si no hay, la
inicial sobre el primario con el mismo criterio AA del tema → `applicationId`, `strings.xml`,
`versionCode`/`versionName` → reserva el `buildNumber` en la plataforma → `vite build` →
`cap sync` → `gradlew bundleRelease assembleRelease` → verifica el APK con `aapt2 dump badging`
(paquete, versión, nombre) y `apksigner verify --print-certs` (y que el AAB tenga el mismo
certificado) → deja todo en `dist-apps/<slug>/<versión>+<build>/`:

| Archivo              | Qué es                                                         |
| -------------------- | -------------------------------------------------------------- |
| `<slug>-<v>+<b>.aab` | Lo que se sube a Play Console                                  |
| `<slug>-<v>+<b>.apk` | Para instalar a mano y probar (`adb install`)                  |
| `metadata.json`      | Commit, badging, SHA-256 de cada archivo y del certificado     |
| `store-listing.md`   | Borrador de textos de tienda desde el branding (`‹completar›`) |
| `icon-1024.png`      | Ícono para la ficha de la tienda                               |

Al terminar, si la app estaba `not_requested` o `requested`, la pasa a `building`.
`--prepare-only` arma la copia sin compilar; `--version` y `--build-number` pisan los de la
plataforma. Sin `--release` sale un APK debug. `--app-api-url` cambia la API que usará la app
(p. ej. con la configuración leída de una API local).

Requisitos: JDK 21, `ANDROID_HOME` con build-tools, `npm ci`.

**minSdk 26 (Android 8.0)** desde 2026-12-18: el lector de QR del mostrador
(`@capacitor/barcode-scanner`, TASK-048) lo exige; con 24 el build release falla en el merge del
manifest. Teléfonos con Android 7 ya no instalan la app.

### Keystores: respaldarlos

Una marca nueva estrena keystore la primera vez que se compila en release:
`~/.ventea/keystores/<slug>.jks` y, al lado, `<slug>.properties` con su contraseña aleatoria
(solo el usuario: `0600`; en Windows, ACL sin herencia). **Respaldar los dos en el gestor de
secretos, fuera de esta máquina, apenas se crean**: sin ellos Play no acepta actualizaciones
de esa app. Son RSA 4096 con 30 años de validez. El generador nunca imprime la contraseña ni la
copia a la copia de trabajo: gradle recibe solo las rutas (`VENTEA_KEYSTORE_FILE`,
`VENTEA_KEYSTORE_PROPERTIES`), y ningún proceso hijo (vite, cap, gradle, git) hereda el token de
plataforma ni la cuenta del dueño.

Con _Firma de apps de Play_, este keystore es la **clave de subida** (_upload key_): Google firma
lo que se instala con su propia clave de la app. Si la clave de subida se pierde o se filtra, se
pide un reset en Play Console (_Integridad de la app → Firma de apps → Solicitar restablecimiento
de la clave de subida_); sin Play App Signing, perderla es perder la app.

Solo para una marca que **ya tiene app publicada en Play con otro keystore**: se firma con ese,
leído donde está y sin copiarlo (`--keystore-props <ruta> [--keystore <ruta>]` o
`VENTEA_BRAND_KEYSTORE_PROPS`). Su `applicationId`, versión y build mínimo van en la plataforma
(`PATCH /api/platform/tenants/:slug/app` con `bundleId`, `version`, `buildNumber`) o en su
archivo de `brands/` (`version`, `buildNumber`); el build number nunca baja de ese mínimo. El
SHA-256 del certificado queda en `metadata.json` para compararlo con el de Play Console.

**Carolina** no está publicada: firma con su keystore de producción nuevo,
`~/.ventea/keystores/carolina-hot-chicken.jks`, no con el de desarrollo de su repo. Conserva el
`applicationId` de la app anterior (`com.carolinahotchicken.app`, desde 1.2.0 build 4), pero
como la firma cambia, el APK 1.1.0 instalado a mano **no se actualiza**: hay que desinstalarlo
antes de instalar el nuevo (se pierde la sesión de ese teléfono).

Si la app anterior guardaba la sesión con otro prefijo, `legacyStoragePrefix` (o
`--legacy-storage-prefix chc.`) migra `session`, `favourites` y `checkout.attempt` a
`ventea.<slug>.*` en el primer arranque de la app nativa (en la web, nunca), sin pisar datos
nuevos. En Carolina queda declarado aunque hoy no migre nada: es inofensivo.

Un campo opcional más del archivo de marca (TASK-043), solo en modo `file`:

- `contactEmail`: correo del restaurante que muestran Privacy, Terms y Support (app y web
  dedicada). Sin él, `hola@ventea.tech`. Carolina: `Info@carolinahotchicken.com`, el de su web.

La app es solo pickup: los enlaces de delivery (DoorDash / Uber Eats) de TASK-043 se quitaron en
TASK-049 y una clave `delivery` que quede en un archivo de marca viejo se ignora. El pago lo decide
la instalación: con Square configurado (Carolina) siempre se cobra con Square; sin Square, en el local.

### Push en el build

El generador busca la configuración de Firebase de la marca en `~/.ventea/brands/<slug>/` (o
bajo `VENTEA_BRAND_SECRETS_DIR`), según la plataforma:

| Plataforma | Archivo                    | Dónde queda en la copia de trabajo                 |
| ---------- | -------------------------- | -------------------------------------------------- |
| Android    | `google-services.json`     | `android/app/`                                     |
| iOS        | `GoogleService-Info.plist` | `ios/App/App/`, agregado a _Copy Bundle Resources_ |

Si está, el build sale con `push.enabled: true`; si no, sin push (el generador lo avisa al
empezar). En iOS, la plantilla no referencia el plist: el generador lo suma al `project.pbxproj`
de la copia solo cuando existe, porque un recurso que falta rompe el build de las marcas sin
Firebase. Los dos archivos están en `.gitignore` y nunca se copian desde la plantilla.

El workflow **Brand app (iOS)** no tiene el plist (no está en el runner), así que esos builds
salen sin push; para publicar con push, generar en una Mac con el archivo en su lugar.

### iOS

En una Mac (Xcode 26+; Node 22):

La plantilla fija Firebase en 12.x (`upToNextMajor` desde 12.19.3), no en 13: Firebase 13 pide
gtm-session-fetcher ≥ 4 y GoogleSignIn-iOS 9 (de `@capgo/capacitor-social-login` 8) pide 3.x, así
que con los dos el paquete SPM no resuelve. El hook del plugin no puede quitar GoogleSignIn en iOS
(sus regex esperan `),` y en su `Package.swift` esas líneas van sin coma), así que el SDK entra
siempre. Subir a Firebase 13 recién cuando el plugin use GoogleSignIn 10+.

```bash
npm ci
npm run brand:app -- --tenant demo-burgers --platform ios --config-from file
open dist-apps/.work/demo-burgers/ios/App/App.xcodeproj
# Signing & Capabilities: Team de la cuenta que publica · Product → Archive → Distribute
```

Sin Mac: workflow **Brand app (iOS)** (`.github/workflows/brand-app-ios.yml`, manual con el
slug). Cada marca es un _Environment_ de GitHub con su nombre, limitado a la rama `main`
(_Deployment branches_) y con revisores obligatorios, y los secrets `IOS_DIST_CERT_P12_BASE64`,
`IOS_DIST_CERT_PASSWORD`, `IOS_PROFILE_BASE64` e `IOS_TEAM_ID`. Con firma exporta el `.ipa` para
App Store Connect; sin ella compila sin firmar, para validar. El `.ipa` se sube con Transporter o
`xcrun altool`.

App Store Connect rechaza un build number (`CFBundleVersion`) repetido, y con `config_from:
file` el runner no conoce el último subido: sale siempre el `buildNumber` del archivo de marca.
Desde la segunda subida, pasar el input **`build_number`** mayor que el último subido. El
workflow lo valida (entero positivo, sin ceros a la izquierda) y lo pasa al generador por env,
nunca interpolado en el script; el generador además rechaza un número menor que el mínimo de la
marca. Alternativa: subir `buildNumber` en `brands/` (commit en `main`) antes de cada corrida.

La configuración sale por defecto del archivo de `brands/` (`config_from: file`). Con
`config_from: api` lee `https://api.ventea.tech` (fijo) con un token de plataforma, que dura 1 h:
cargarlo fresco justo antes (`gh secret set VENTEA_PLATFORM_TOKEN --env <slug>`) y borrarlo al
terminar (`gh secret delete VENTEA_PLATFORM_TOKEN --env <slug>`). **Nunca como secret
permanente.**

#### Carolina Hot Chicken (iOS = la Android publicada)

La Android en Firebase App Distribution es **1.4.0 (17)** (commit `7f46ad1`, 2026-12-15: Delivery con DoorDash/Uber Eats y contacto Info@), servidor
`https://api.carolinahotchicken.com`, config `apps/mobile/brands/brand.carolina.json`. Para el
mismo iOS, siempre desde `main` actualizado (abrir `apps/mobile/ios` directo da la plantilla
genérica `app.ventea.template` 0.2.0; un clon viejo da el build 12 con el servidor anterior):

```bash
git checkout main && git pull
npm ci
npm run brand:app -- --tenant carolina-hot-chicken --platform ios --config-from file --build-number 17
open dist-apps/.work/carolina-hot-chicken/ios/App/App.xcodeproj
# Signing & Capabilities: Team de la cuenta que publica · Product → Archive → Distribute
```

Si ya se subió un 17 a App Store Connect, usar `--build-number 18`. Android: JDK 21 en `JAVA_HOME` (con Java 11 gradle falla: "Android Gradle plugin requires Java 17"). Verificado sin firmar en el
workflow (corrida 44554027505, 2026-11-19): compila y sale con la misma config que la Android.
Push en iOS sigue apagado (ver [Push en el build](#push-en-el-build)).

### Iniciar sesión con Google / Apple (TASK-050)

La app ofrece «Continue with Google» (Android e iOS) y «Sign in with Apple» (solo iOS) en Login y
Registro; el mismo botón entra o crea la cuenta. La app obtiene el ID token del proveedor con
`@capgo/capacitor-social-login` y la API lo verifica (firma con el JWKS del proveedor, emisor,
audiencia = client IDs propios, vencimiento y nonce) antes de emitir su sesión de siempre.

Los botones aparecen solo si se cumplen las dos cosas:

1. **Archivo de marca** (`apps/mobile/brands/brand.<marca>.json`) con los client IDs. Vacíos =
   apagado (Carolina ya trae las claves vacías):

   ```json
   "socialLogin": {
     "google": {
       "webClientId": "123-web.apps.googleusercontent.com",
       "iosClientId": "123-ios.apps.googleusercontent.com"
     },
     "apple": { "enabled": true }
   }
   ```

2. **API** con los mismos IDs en el env (ver `.env.example`), que `GET /api/tenant` publica como
   `socialLogin: { google, apple }`:

   ```bash
   GOOGLE_CLIENT_IDS=123-web.apps.googleusercontent.com,123-ios.apps.googleusercontent.com
   APPLE_CLIENT_IDS=com.carolinahotchicken.app   # bundle id de la app iOS
   SOCIAL_LOGIN_TENANT_SLUGS=carolina-hot-chicken # por defecto TENANT_SLUG
   ```

   Sin IDs, `POST /api/auth/google|apple` responde 404 `SOCIAL_LOGIN_UNAVAILABLE` y la app no
   muestra botones. No son secretos (van dentro de la app).

En iOS, Google solo aparece si Apple también (App Store guideline 4.8): habilitar los dos juntos.

Reglas de cuentas: el `sub` del proveedor queda vinculado al cliente. Un email **verificado** por
el proveedor que ya es de una cuenta de la marca se vincula a esa cuenta (sin bono extra) solo si:

- la cuenta no tiene contraseña o ya tiene el email verificado (`emailVerifiedAt`). Una cuenta con
  contraseña y email sin verificar responde 409 `SOCIAL_ACCOUNT_EXISTS` («Ya hay una cuenta con
  este email. Inicia sesión con tu contraseña.», la cuenta tiene contraseña) y no se vincula: quien la registró pudo ser un
  atacante esperando a que la víctima entre con Google (pre-hijack). Hoy el registro con
  contraseña no verifica el email, así que en la práctica esas cuentas siguen entrando con su
  contraseña;
- y, con Google, el email es `@gmail.com`/`@googlemail.com` o el token trae `hd` igual al dominio
  (Workspace gestionado). Una cuenta de Google de consumidor con email de otro dominio no prueba
  que el email siga siendo de esa persona: mismo 409 (no se puede crear otra cuenta con el mismo
  email en la marca);
- y, con Apple, el token trae `is_private_email` (relay «Hide My Email», que es de Apple) o el
  email es de iCloud (`icloud.com`, `me.com`, `mac.com`). Un Apple ID con email de otro dominio
  y sin relay es un email ajeno que se verificó una vez: mismo 409 si la cuenta existe; si no
  existe, se crea una cuenta nueva (igual que Google sin `hd`).

Si la cuenta existente es solo-social (sin contraseña) y el proveedor no puede abrirla, el 409 es
`SOCIAL_ACCOUNT_OTHER_PROVIDER` («Esta cuenta se creó con otro proveedor. Entra con él.»): no tiene
contraseña con la que entrar.

Al vincular, la cuenta queda con el email verificado. Si no hay cuenta con ese email: cuenta nueva
sin contraseña con el bono de registro. Sin email verificado → 400, no se crea nada. Los invitados
nunca se convierten. Una cuenta solo-social no entra con contraseña (401 genérico) y se borra igual
desde Perfil.

Cada ID token entra una sola vez: la app manda un `nonce` nuevo por intento (obligatorio), el token
tiene que traerlo y la API guarda su SHA-256 (`social_nonces`) hasta que el token vence; repetirlo
→ 401 `SOCIAL_TOKEN_INVALID`. Los vencidos los borra cada hora el scheduler de ciclo de vida
(`SocialNonceGc`, junto a la retención de invitados; `MAIL_SCHEDULER_ENABLED`). Si
el JWKS del proveedor no responde, la API sigue con las claves que ya tenía hasta 7 días y no
reintenta la descarga más de una vez por minuto.

**Límites conocidos**

- **Client IDs por instalación, no por marca.** `GOOGLE_CLIENT_IDS`/`APPLE_CLIENT_IDS` valen para
  todas las marcas de `SOCIAL_LOGIN_TENANT_SLUGS`. Hoy hay una marca por instalación (Carolina en
  la suya); una instalación con varias marcas aceptaría en la marca A un token emitido para la app
  de la marca B. Antes de habilitar Google/Apple a más de una marca en la misma instalación, mover
  los client IDs a la config de cada marca.
- **Borrar cuenta no revoca el token de Apple.** La guideline 5.1.1(v) de App Store pide que borrar
  la cuenta revoque el acceso con `appleid.apple.com/auth/revoke`, que exige Services ID + clave
  `.p8` y guardar el refresh token de Apple (no se guarda: la app solo manda el ID token). Hoy
  DELETE /api/me borra la cuenta y su identidad, pero la app sigue figurando en «Apps que usan tu
  Apple ID» hasta que la persona la quite. Riesgo de rechazo en revisión: follow-up pendiente.
- **Bono de registro de nuevo tras borrar la cuenta.** Borrar la cuenta y volver a entrar con
  Google/Apple crea una cuenta nueva con bono, igual que hoy con email y contraseña (preexistente).

#### Pasos manuales (una vez por marca)

**Google Cloud Console** (proyecto de la marca → APIs y servicios → Credenciales → pantalla de
consentimiento OAuth publicada, con el nombre y logo de la marca):

1. Cliente OAuth **Aplicación web** → su ID es `webClientId` (Android lo usa como audiencia: el
   Credential Manager lo exige, no el de Android).
2. Cliente OAuth **Android**: paquete = `bundleId` + SHA-1 de **cada** firma: el keystore de
   release del generador (`keytool -list -v -keystore ~/.ventea/keystores/<slug>.jks`), el de
   debug y, si se publica en Play, el certificado de firma de apps de Play Console. Este ID no va
   en ningún archivo; sin la SHA-1 correcta Android responde «Developer console is not set up».
3. Cliente OAuth **iOS**: bundle id = `bundleId` → su ID es `iosClientId`. El generador agrega a
   `Info.plist` el esquema `com.googleusercontent.apps.<…>` (el client ID al revés).

**Atajo usado en Carolina (2026-12-18)**: en vez de crear los clientes a mano, Firebase Console →
Authentication → Método de acceso → **Google → Habilitar** (nombre público = marca, correo de
soporte) crea solo los tres clientes OAuth en el proyecto de Firebase de la marca, tomando las SHA
registradas en la app Android (`firebase apps:android:sha:create <appId> <sha1>`, y la SHA-256).
Los IDs se leen con `firebase apps:sdkconfig ANDROID|IOS <appId>`: `client_type 3` = web
(`webClientId`), `2` = iOS (`iosClientId`), `1` = Android (no va en ningún archivo). Carolina:
proyecto `carolina-hot-chicken-app`, web `935883523103-pbih31pm…`, iOS `935883523103-f26q1ovh…`
(completos en `brand.carolina.json`); API desplegada con `GOOGLE_CLIENT_IDS=<web>,<ios>` y
`SOCIAL_LOGIN_TENANT_SLUGS=carolina-hot-chicken` (`deploy-dokploy.py <sha> KEY=valor`). Google
verificado en prod el 2026-12-18 (deploy `decc9fd`), APK 1.5.0 (19) en App Distribution (release
`322bf0985lqdg`).

Apple encendido en la API el 2026-12-22 con `APPLE_CLIENT_IDS=com.carolinahotchicken.app`, sin
cambiar de versión (`decc9fd`): `GET /api/tenant` → `socialLogin: { google: true, apple: true }`;
token inválido en `/api/auth/apple` → 401. En iOS los dos botones aparecen solo en un build con
`apple.enabled: true` en la marca y la capability en el perfil; los builds anteriores no cambian.
Rollback: redeploy `decc9fd` con `APPLE_CLIENT_IDS=` vacío.

**Apple Developer** (Certificates, IDs & Profiles):

1. Identifiers → App ID de la marca → capability **Sign in with Apple** (Enable as primary App ID).
2. Regenerar el perfil de aprovisionamiento (y actualizar `IOS_PROFILE_BASE64` del workflow).
3. Con `apple.enabled: true` el generador agrega `com.apple.developer.applesignin` a
   `App.entitlements`; la plantilla no lo trae porque un App ID sin la capability no firma.
4. Services ID y clave `.p8` solo harían falta para Apple en Android o la web, que no se ofrecen.
   Para el «Hide My Email»: Apple reenvía al relay privado; los correos de la marca salen por
   SMTP propio, registrar el dominio remitente en _Services → Sign in with Apple for Email
   Communication_ para que lleguen.

Después: `npm run brand:app -- --tenant <slug> --platform ios|android …` (hace `cap sync`; el
`capacitor.config.json` que escribe el generador lleva `plugins.SocialLogin.providers` con
Facebook/Twitter en `false`, y el hook del plugin los deja fuera del binario), desplegar la API con el env y probar en
dispositivo: entrar con Google y con Apple, cancelar la hoja (no muestra error), y que una cuenta
existente con el mismo email quede vinculada.

Fuera de alcance por ahora: Google en el menú web (CSP), Apple en Android/web, desvincular desde
Perfil y poner contraseña a una cuenta solo-social.

### Fotos de una app anterior

```bash
VENTEA_API_URL=https://api.ventea.tech VENTEA_OWNER_EMAIL=… VENTEA_OWNER_PASSWORD=… \
  npm run brand:import-images -- --tenant carolina-hot-chicken \
  --dir ../carolina-hot-chicken/src/assets            # mapa: tools/brand-app/maps/<slug>.json
```

El mapa es `{ "items": { "<producto>": "<archivo>" }, "brand": { "logo": …, "icon": … } }`, con
rutas relativas a `--dir`. Empareja por nombre normalizado (como la app vieja), sube una imagen a
la vez (reintenta los 503 del límite de procesamiento) y no toca lo que ya tiene imagen salvo
`--force`. `--dry-run` muestra qué haría. Cada subida cuenta para el cupo de 60 por hora.

### Publicar en las tiendas

Antes, la [checklist](#checklist-de-publicación). Luego, según `publisher`
([ADR 0008](adr/0008-publicacion-apps-por-marca.md)):

**Google Play Console** (cuenta de Ventea, o la del cliente con acceso de administrador para
Ventea):

1. _Crear app_: nombre de `store-listing.md`, idioma por defecto el de la marca, gratuita.
2. _Firma de apps de Play_: Google guarda la clave de firma; el keystore de la marca queda como
   **clave de subida**. En una app que ya existe, no cambia nada.
3. Ficha principal: textos de `store-listing.md`, ícono 512×512 (reducir `icon-1024.png`),
   gráfico de funciones 1024×500 y al menos 2 capturas de teléfono de la marca.
4. _Contenido de la app_: política de privacidad (URL), acceso a la app (cuenta de prueba),
   anuncios: no, clasificación de contenido, público objetivo (no niños), seguridad de datos
   (email, nombre, pedidos, token de dispositivo; cifrado en tránsito; borrado de cuenta).
5. Categoría «Comida y bebida», email de soporte y sitio.
6. _Pruebas internas_ → subir el `.aab` → probar en un teléfono. Una cuenta de developer
   **personal** nueva exige además una _prueba cerrada_ con al menos 12 testers durante 14 días
   seguidos antes de poder pedir _Producción_ (las cuentas de organización no). Planificarlo con
   la marca.
7. Plataforma: `status: in_review`; al aprobarse, `published` y `storeUrls.android`.

**App Store Connect** (cuenta de Ventea, o la del cliente con rol App Manager para Ventea):

1. _Certificates, IDs & Profiles_: App ID con el `bundleId` (capacidad Push Notifications) y
   perfil de distribución App Store; cargarlos como secrets del environment de la marca.
2. _Mis apps → +_: nombre (≤ 30), idioma, bundle id, SKU = slug.
3. Información: subtítulo (≤ 30), categoría Comida y bebida, URL de privacidad y de soporte,
   etiquetas de privacidad (contacto, identificadores, compras; vinculados al usuario, sin
   rastreo), clasificación por edad.
4. Capturas de 6.9" y 6.5" (y 13" de iPad si se publica para iPad), propias de la marca.
5. Subir el `.ipa` (workflow o Xcode) → TestFlight interno → probar.
6. Revisión: cuenta de prueba con la que se pueda pedir y la **nota de `store-listing.md`**
   (app oficial del restaurante, contenido propio, programa de puntos, push de estado).
7. **4.2.6** (apps de plantilla): Apple pide que la app la envíe el dueño del contenido. Para
   iOS, recomendar `publisher = client` (cuenta del restaurante) **desde el inicio**, también en
   plan Pro; desde la cuenta de Ventea solo con la diferenciación de ADR 0008 y asumiendo el
   riesgo. Si rechazan por 4.2.6, no insistir: mover la marca a su cuenta y volver a enviar.
8. Plataforma: `in_review` → `published` con `storeUrls.ios`.

Pendiente por marca, fuera del repo: cuentas de developer (Google, pago único; Apple, anual),
proyecto de Firebase, política de privacidad publicada y capturas reales.
