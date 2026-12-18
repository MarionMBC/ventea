import { getLanguage, t } from '../i18n';
import type { MessageKey, MessageVars } from '../i18n';
import { ApiError, networkErrorMessage } from './client';

/**
 * Known sentences of the API → the app's own copy. The API speaks Spanish
 * (its texts are the admin panel's too, so they stay as they are); a guest
 * using the app in English must never read them. Only what a guest of the
 * app can get back: auth, `/api/me`, orders, points, the public catalogue,
 * devices and the tenant lookup. Any other sentence falls back to a generic
 * one by status (see {@link errorText}).
 *
 * In `es.ts` every key here repeats the API's sentence word for word, so a
 * Spanish guest reads exactly what the API said. `errorText.test.ts` checks
 * that each literal still exists in `apps/api/src`: a reworded API message
 * would otherwise slip silently to the generic fallback.
 */
export const SERVER_MESSAGES: Readonly<Record<string, MessageKey>> = {
  // auth
  'Email o contraseña incorrectos': 'error.api.invalidCredentials',
  'Ya existe una cuenta con ese email': 'error.api.emailTaken',
  'Sesión inválida o expirada': 'error.api.sessionInvalid',
  // Google / Apple (TASK-050)
  'Inicio de sesión con este proveedor no disponible': 'error.api.socialUnavailable',
  'No se pudo verificar la cuenta del proveedor': 'error.api.socialTokenInvalid',
  'El proveedor no confirmó tu email': 'error.api.socialEmailUnverified',
  'Ya hay una cuenta con este email. Inicia sesión con tu contraseña.':
    'error.api.socialAccountExists',
  'Esta cuenta se creó con otro proveedor. Entra con él.': 'error.api.socialAccountOtherProvider',
  'Tu rol no permite esta acción': 'error.api.forbidden',
  // validation (ZodValidationPipe)
  'Datos inválidos': 'error.api.invalidData',
  // me
  'Cliente no encontrado': 'error.api.customerNotFound',
  // orders
  'delivery no disponible': 'error.api.deliveryUnavailable',
  'Sucursal no disponible': 'error.api.locationUnavailable',
  'La sucursal no está recibiendo pedidos': 'error.api.locationNotAccepting',
  'Pedido no encontrado': 'error.api.orderNotFound',
  'El pedido ya no se puede cancelar': 'error.api.orderNotCancellable',
  'Esta marca no permite cancelar pedidos desde la app': 'error.api.cancelNotAllowed',
  'Pasó el tiempo para cancelar este pedido': 'error.api.cancelWindowClosed',
  'El pedido cambió de estado; recarga e intenta de nuevo': 'error.api.orderChanged',
  // points
  'El programa de puntos no permite canjes': 'error.api.redeemDisabled',
  'Saldo de puntos insuficiente': 'error.api.pointsInsufficient',
  'Crea una cuenta para sumar puntos con el QR.': 'error.api.qrGuestNotAllowed',
  // catalogue and tenant
  'Sucursal no encontrada': 'error.api.locationNotFound',
  'Tenant no encontrado': 'error.api.tenantNotFound',
  'No se pudo determinar el tenant de la petición': 'error.api.tenantUnknown',
  // devices
  'Dispositivo no encontrado': 'error.api.deviceNotFound',
  // subscription (402: the brand's service is suspended)
  'Servicio suspendido': 'error.api.serviceSuspended',
};

/**
 * API sentences built with values (a product name, a number of points).
 * `literal` is the fixed part, checked against `apps/api/src` like the map.
 */
export const SERVER_PATTERNS: readonly {
  pattern: RegExp;
  literal: string;
  key: MessageKey;
  vars: (match: RegExpMatchArray) => MessageVars;
}[] = [
  {
    pattern: /^El pedido es muy chico para canjear: el canje mínimo es de (\d+) puntos$/,
    literal: 'El pedido es muy chico para canjear: el canje mínimo es de ',
    key: 'error.api.redeemOrderTooSmall',
    vars: (match) => ({ min: match[1] ?? '' }),
  },
  {
    pattern: /^El canje mínimo es de (\d+) puntos$/,
    literal: 'El canje mínimo es de ',
    key: 'error.api.redeemMinimum',
    vars: (match) => ({ min: match[1] ?? '' }),
  },
  {
    pattern: /^"(.+)": "(.+)" no está disponible$/,
    literal: '" no está disponible',
    key: 'error.api.optionUnavailable',
    vars: (match) => ({ item: match[1] ?? '', option: match[2] ?? '' }),
  },
  {
    pattern: /^"(.+)": "(.+)" admite entre (\d+) y (\d+) opciones$/,
    literal: '" admite entre ',
    key: 'error.api.optionCount',
    vars: (match) => ({
      item: match[1] ?? '',
      group: match[2] ?? '',
      min: match[3] ?? '',
      max: match[4] ?? '',
    }),
  },
  {
    pattern: /^Producto no disponible: /,
    literal: 'Producto no disponible: ',
    key: 'error.api.productUnavailable',
    vars: () => ({}),
  },
];

const translate = (message: string): string | undefined => {
  const text = message.trim();
  const key = SERVER_MESSAGES[text];
  if (key) return t(key);
  for (const { pattern, key: patternKey, vars } of SERVER_PATTERNS) {
    const match = text.match(pattern);
    if (match) return t(patternKey, vars(match));
  }
  return undefined;
};

/** A sentence for an answer the app does not know, by status. */
const byStatus = (status: number): string => {
  if (status >= 500) return t('error.server');
  if (status === 401) return t('error.api.sessionInvalid');
  if (status === 402) return t('error.api.serviceSuspended');
  if (status === 403) return t('error.api.forbidden');
  if (status === 404) return t('error.status.notFound');
  if (status === 409) return t('error.status.conflict');
  if (status === 429) return t('error.status.tooMany');
  return t('error.status.badRequest');
};

/**
 * The one way to turn a failure into a sentence for the guest, in the app's
 * language:
 *
 * - not an `ApiError` (a bug, a parse error) → the network sentence, as before;
 * - a sentence the app wrote itself (offline, timeout, session expired,
 *   `OrderError`) → as it is: it is already translated;
 * - a known API sentence → its translation;
 * - an unknown one → kept in Spanish (the API's language), otherwise a
 *   generic sentence by status. Validation lists of several messages count
 *   as unknown unless the only message is a known one.
 *
 * `error.message` itself is untouched: `isMenuChangedConflict` reads it.
 */
export const errorText = (error: unknown): string => {
  if (!(error instanceof ApiError)) return networkErrorMessage();
  const [first, ...rest] = error.serverMessages;
  if (first === undefined) return error.message;
  if (rest.length === 0) {
    const known = translate(first);
    if (known) return known;
  }
  return getLanguage() === 'es' ? error.message : byStatus(error.status);
};
