# Implementación TASK-051

## Cambios
- 29 archivos (admin, mobile, api, tests): textos visibles «sucursal(es)» → «branch(es)» con concordancia masculina (el branch, un branch, branches activos, Nuevo branch, Branch creado.).
- admin: i18n/es.ts, i18n/team-locations.ts, reports/i18n.ts, TenantDetail.tsx (topes del plan y «Branches activos»).
- mobile: i18n/es.ts, api/errorText.ts, legalContent.ts. API, errorText y es.ts idénticos: «Branch no disponible», «El branch no está recibiendo pedidos», «Branch no encontrado».
- api: mensajes HTTP (orders, menu, reports, staff-locations, plan-limits.service, square-sync, billing-cycle log con mensaje de usuario), nombre por defecto «Branch principal» (signup) y «Branch Principal» (script create-tenant), salida CLI de square-sync.
- Tests unit/vitest/e2e actualizados a las nuevas frases y datos semilla («Branch Centro», etc.).

## Decisiones
- Género masculino («el branch») en vez de reformular; consistente en todo el producto.
- Datos semilla de tests renombrados («Branch Centro») para que el panel muestre lo mismo que las aserciones.
- Sin tocar identificadores, rutas, `locations`, comentarios, landing ni site.

## Desvíos del plan
Ninguno. prettier reformateó staff-locations.service.ts (línea más corta).

## Comandos
npm ci; prisma generate; build, typecheck, lint, format:check, test, test:e2e (ver tests.md).
Restos de «sucursal»: solo comentarios de código y nombres de `it(...)` de tests (no visibles).
