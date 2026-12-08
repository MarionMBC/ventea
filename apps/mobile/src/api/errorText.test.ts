import { afterEach, describe, expect, test } from 'vitest';
import { setLanguage, t } from '../i18n';
import { es } from '../i18n/es';
import { ApiError, networkErrorMessage, sessionExpiredMessage, timeoutMessage } from './client';
import { SERVER_MESSAGES, SERVER_PATTERNS, errorText } from './errorText';

/** An error as the client builds it from an API answer. */
const fromApi = (status: number, ...messages: string[]) =>
  new ApiError(status, messages.join('. '), messages);

afterEach(() => setLanguage('en'));

describe('errorText — known API sentences', () => {
  test('a wrong password reads in English, not in the API’s Spanish', () => {
    expect(errorText(fromApi(401, 'Email o contraseña incorrectos'))).toBe(
      'Wrong email or password.',
    );
  });

  test('an email already registered reads in English', () => {
    expect(errorText(fromApi(409, 'Ya existe una cuenta con ese email'))).toBe(
      'There is already an account with this email. Sign in instead.',
    );
  });

  test('every mapped sentence has an English copy that is not the Spanish one', () => {
    for (const [literal, key] of Object.entries(SERVER_MESSAGES)) {
      const text = errorText(fromApi(400, literal));
      expect(text).toBe(t(key));
      expect(text).not.toBe(literal);
    }
  });

  test('sentences with values keep the value', () => {
    expect(errorText(fromApi(400, 'El canje mínimo es de 50 puntos'))).toBe(
      'You need to redeem at least 50 points.',
    );
    expect(
      errorText(
        fromApi(400, 'El pedido es muy chico para canjear: el canje mínimo es de 120 puntos'),
      ),
    ).toBe('This order is too small to redeem points: the minimum is 120 points.');
    expect(errorText(fromApi(400, 'Producto no disponible: 4f1c'))).toBe(
      'An item in your cart is no longer available.',
    );
    expect(errorText(fromApi(400, '"Combo 2": "Extra pickles" no está disponible'))).toBe(
      '"Combo 2": "Extra pickles" is no longer available. Choose another option.',
    );
    expect(errorText(fromApi(400, '"Combo 2": "Heat level" admite entre 1 y 1 opciones'))).toBe(
      '"Combo 2": choose between 1 and 1 options for "Heat level".',
    );
  });

  test('a suspended brand (402) says so, known sentence or not', () => {
    const suspended = 'The restaurant is not taking orders through the app right now.';
    expect(errorText(fromApi(402, 'Servicio suspendido'))).toBe(suspended);
    expect(errorText(fromApi(402, 'Algo que la app no conoce'))).toBe(suspended);
  });

  test('in Spanish, sentences with values read like the API wrote them', () => {
    setLanguage('es');
    for (const text of [
      '"Combo 2": "Extra pickles" no está disponible',
      '"Combo 2": "Heat level" admite entre 1 y 2 opciones',
      'El canje mínimo es de 50 puntos',
    ]) {
      expect(errorText(fromApi(400, text))).toBe(text);
    }
  });

  test('surrounding spaces do not defeat the map', () => {
    expect(errorText(fromApi(401, '  Email o contraseña incorrectos '))).toBe(
      'Wrong email or password.',
    );
  });
});

describe('errorText — in Spanish', () => {
  test('a mapped sentence is the API’s own, word for word', () => {
    setLanguage('es');
    for (const literal of Object.keys(SERVER_MESSAGES)) {
      expect(errorText(fromApi(400, literal))).toBe(literal);
    }
  });

  test('an unknown sentence is shown as the API wrote it', () => {
    setLanguage('es');
    expect(errorText(fromApi(400, '"Pizza": opción repetida'))).toBe('"Pizza": opción repetida');
    expect(errorText(fromApi(400, 'cantidad muy alta', 'opción inválida'))).toBe(
      'cantidad muy alta. opción inválida',
    );
  });
});

describe('errorText — unknown API sentences in English fall back by status', () => {
  test.each([
    [400, 'Check the details and try again.'],
    [422, 'Check the details and try again.'],
    [401, 'Your session has expired. Please sign in again.'],
    [403, 'You are not allowed to do this.'],
    [404, 'We could not find what you were looking for.'],
    [409, 'This changed in the meantime. Refresh and try again.'],
    [429, 'Too many attempts. Wait a moment and try again.'],
    [500, 'The restaurant is having trouble right now. Please try again.'],
    [503, 'The restaurant is having trouble right now. Please try again.'],
  ])('%i', (status, expected) => {
    expect(errorText(fromApi(status, 'Algo que la app no conoce'))).toBe(expected);
  });

  test('a validation list (several messages) gets the generic 400, even if one is known', () => {
    expect(
      errorText(fromApi(400, 'quantity must be positive', 'Saldo de puntos insuficiente')),
    ).toBe('Check the details and try again.');
  });
});

describe('errorText — sentences the app wrote', () => {
  test('network, timeout and session sentences pass through', () => {
    expect(errorText(new ApiError(0, networkErrorMessage()))).toBe(networkErrorMessage());
    expect(errorText(new ApiError(0, timeoutMessage()))).toBe(timeoutMessage());
    expect(errorText(new ApiError(401, sessionExpiredMessage()))).toBe(sessionExpiredMessage());
  });

  test('anything that is not an ApiError is reported as a network problem', () => {
    expect(errorText(new TypeError('Failed to fetch'))).toBe(networkErrorMessage());
    expect(errorText(undefined)).toBe(networkErrorMessage());
  });
});

/* The map is only worth anything while the API still says these sentences. */
describe('errorText — the map follows the API', () => {
  /* Read through Vite at test time: the API's sources, its tests excluded. */
  const files = import.meta.glob<string>(['../../../api/src/**/*.ts', '!**/*.spec.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const sources = Object.values(files).join('\n');

  test('reads the API sources', () => {
    expect(Object.keys(files).some((file) => file.endsWith('auth/auth.service.ts'))).toBe(true);
  });

  test.each(Object.keys(SERVER_MESSAGES))('the API still says «%s»', (literal) => {
    expect(sources).toContain(`'${literal}'`);
  });

  test.each(SERVER_PATTERNS.map((entry) => entry.literal))(
    'the API still builds «%s…»',
    (literal) => {
      expect(sources).toContain(literal);
    },
  );

  test('Spanish copy of each mapped key is the API sentence itself', () => {
    for (const [literal, key] of Object.entries(SERVER_MESSAGES)) expect(es[key]).toBe(literal);
  });
});
