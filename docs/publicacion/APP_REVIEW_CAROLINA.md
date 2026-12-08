# App Review — Carolina Hot Chicken: borrado de cuenta (5.1.1(v))

Estado al **2026-12-08** (TASK-031, TASK-035).

| Qué                                            | Estado                                                                                                                                                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Borrado de cuenta en la app                    | ✅ Perfil → **Delete account** → **Delete my account**. En producción desde 2026-11-27; endurecido y redesplegado el 2026-12-08 (commit `ff387a2`). Verificado de punta a punta en https://fe.carolinahotchicken.com. |
| Build iOS 1.2.0 (15)                           | ✅ Compila en macOS desde `main` (workflow «Brand app (iOS)», sin firmar: build 14 en run 48118436622; el 15 se verifica en el run indicado en TASK-035).                                                             |
| Build firmado subido a App Store Connect       | ⛔ Falta: no hay certificado Apple Distribution, perfil App Store ni Team ID cargados (ver «Subir el build»).                                                                                                         |
| Cuenta demo `appreview@carolinahotchicken.com` | ✅ Inicia sesión en producción (2026-12-08).                                                                                                                                                                          |

## 1. Subir el build 15

Cualquiera de los dos caminos, desde `main` actualizado:

**A. GitHub Actions (sin Mac).** Cargar una vez los secrets del environment `carolina-hot-chicken`
(Settings → Environments): `IOS_DIST_CERT_P12_BASE64`, `IOS_DIST_CERT_PASSWORD`,
`IOS_PROFILE_BASE64` (perfil **App Store** de `com.carolinahotchicken.app`) e `IOS_TEAM_ID`. Luego:

```bash
gh workflow run brand-app-ios.yml --ref main -f tenant=carolina-hot-chicken -f config_from=file -f sign=true -f build_number=15
```

El run deja el `.ipa` como artefacto; se sube con Transporter (Windows/Mac) o `xcrun altool`.

**B. Mac con Xcode.**

```bash
git checkout main && git pull && npm ci
npm run brand:app -- --tenant carolina-hot-chicken --platform ios --config-from file --build-number 15
open dist-apps/.work/carolina-hot-chicken/ios/App/App.xcodeproj
# Signing & Capabilities: Team de la cuenta · Product → Archive → Distribute App → App Store Connect
```

Si App Store Connect ya tiene un 15, usar 16 (y subir `buildNumber` en `apps/mobile/brands/brand.carolina.json`).

## 2. Respuesta en el Resolution Center (pegar tal cual)

```
Hello,

Thank you for your review. Account deletion is available inside the app:

Profile (bottom tab) → Delete account → Delete my account.

The account is deleted immediately together with its loyalty points and registered
devices; past orders are kept only as anonymous records for the restaurant's accounting
(no name, email, phone or free-text notes). If the user has an order in progress, the app
explains that the account can be deleted once the order is completed or cancelled.

We have uploaded build 1.2.0 (15), which includes this flow. To keep the demo account
available for future reviews, we would appreciate it if you test the deletion with a new
account (Profile → Create account); the demo account can also be deleted if needed.

Thank you.
```

## 3. Notas de revisión (App Store Connect → App Review Information → Notes)

Reemplazar el punto 4 de las notas actuales por:

```
4. Account deletion: Profile → Delete account → Delete my account (immediate). Please use a
   new account (Profile → Create account) to test it, so the demo account stays available.
```

## 4. Si borran la cuenta demo

Recrearla con el registro público de la API (misma contraseña de `app-store-connect.md`, que no se
copia acá):

```bash
curl -X POST https://api.carolinahotchicken.com/api/auth/register \
  -H 'Content-Type: application/json' -H 'X-Tenant-Slug: carolina-hot-chicken' \
  -d '{"email":"appreview@carolinahotchicken.com","password":"<clave>","firstName":"App","lastName":"Review"}'
```

Los puntos de bienvenida se cargan desde el panel (Puntos → ajuste manual) si hacen falta.
