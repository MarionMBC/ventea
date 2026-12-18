import {
  IdTokenError,
  IdTokenVerifier,
  type IdTokenExpectations,
} from '@/modules/auth/id-token.verifier';

import {
  fakeKey,
  FakeJwks,
  GOOGLE_ISS,
  GOOGLE_IOS_CLIENT_ID,
  GOOGLE_WEB_CLIENT_ID,
  googleClaims,
  signToken,
} from '../fake-idp';

const JWKS_URL = 'https://idp.test/keys';
const EXPECT: IdTokenExpectations = {
  jwksUrl: JWKS_URL,
  issuers: [GOOGLE_ISS, 'accounts.google.com'],
  audiences: [GOOGLE_WEB_CLIENT_ID, GOOGLE_IOS_CLIENT_ID],
};

describe('IdTokenVerifier (TASK-050)', () => {
  const key = fakeKey('k1');
  const other = fakeKey('k1'); // mismo kid, otra clave: firma ajena
  let jwks: FakeJwks;
  let verifier: IdTokenVerifier;

  beforeEach(() => {
    jwks = new FakeJwks();
    jwks.set(JWKS_URL, [key]);
    verifier = new IdTokenVerifier(jwks.fetcher);
  });

  const rejects = async (token: string, reason: RegExp, expected = EXPECT) => {
    const error = await verifier.verify(token, expected).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IdTokenError);
    expect((error as Error).message).toMatch(reason);
  };

  it('acepta un token válido y devuelve los claims', async () => {
    const claims = await verifier.verify(signToken(key, googleClaims()), EXPECT);
    expect(claims).toMatchObject({ sub: '100000000000000000001', email: 'ana@example.com' });
  });

  it('acepta el iss sin https y una audiencia en lista con azp propio', async () => {
    const token = signToken(
      key,
      googleClaims({
        iss: 'accounts.google.com',
        aud: [GOOGLE_IOS_CLIENT_ID, 'otro'],
        azp: GOOGLE_IOS_CLIENT_ID,
      }),
    );
    await expect(verifier.verify(token, EXPECT)).resolves.toMatchObject({
      sub: expect.any(String),
    });
  });

  it('rechaza firma de otra clave', async () => {
    await rejects(signToken(other, googleClaims()), /firma inválida/);
  });

  it('rechaza payload alterado', async () => {
    const [h, , s] = signToken(key, googleClaims()).split('.');
    const forged = Buffer.from(JSON.stringify(googleClaims({ sub: 'otro' }))).toString('base64url');
    await rejects(`${h}.${forged}.${s}`, /firma inválida/);
  });

  it('rechaza alg distinto de RS256 (none, HS256)', async () => {
    await rejects(signToken(key, googleClaims(), { alg: 'none' }), /alg no permitido/);
    await rejects(signToken(key, googleClaims(), { alg: 'HS256' }), /alg no permitido/);
  });

  it('rechaza sin kid, kid desconocido y header crit', async () => {
    await rejects(signToken(key, googleClaims(), { kid: undefined }), /sin kid/);
    await rejects(signToken(key, googleClaims(), { kid: 'nope' }), /kid desconocido/);
    await rejects(signToken(key, googleClaims(), { crit: ['exp'] }), /crit/);
  });

  it('rechaza iss, aud y azp ajenos', async () => {
    await rejects(signToken(key, googleClaims({ iss: 'https://evil.test' })), /iss/);
    await rejects(signToken(key, googleClaims({ aud: 'otra-app' })), /aud/);
    await rejects(
      signToken(key, googleClaims({ aud: [GOOGLE_WEB_CLIENT_ID, 'x'], azp: 'x' })),
      /azp/,
    );
  });

  it('rechaza vencido, sin exp, iat y nbf futuros; tolera 60 s de reloj', async () => {
    const now = Math.floor(Date.now() / 1000);
    await rejects(signToken(key, googleClaims({ exp: now - 61 })), /vencido/);
    await rejects(signToken(key, googleClaims({ exp: undefined })), /vencido/);
    await rejects(signToken(key, googleClaims({ iat: now + 120 })), /iat/);
    await rejects(signToken(key, googleClaims({ nbf: now + 120 })), /nbf/);
    await expect(
      verifier.verify(signToken(key, googleClaims({ exp: now - 30 })), EXPECT),
    ).resolves.toBeDefined();
  });

  it('rechaza sin sub', async () => {
    await rejects(signToken(key, googleClaims({ sub: '' })), /sin sub/);
  });

  it('exige el nonce pedido', async () => {
    const nonce = 'n'.repeat(32);
    await expect(
      verifier.verify(signToken(key, googleClaims({ nonce })), { ...EXPECT, nonce }),
    ).resolves.toBeDefined();
    await rejects(signToken(key, googleClaims({ nonce: 'otro' })), /nonce/, { ...EXPECT, nonce });
    await rejects(signToken(key, googleClaims()), /nonce/, { ...EXPECT, nonce });
  });

  it('rechaza basura sin pedir el JWKS', async () => {
    await rejects('no-es-un-jwt', /JWS compacto/);
    await rejects('a.b', /JWS compacto/);
    await rejects('%%%.e30.sig', /base64url/);
    expect(jwks.fetches).toBe(0);
  });

  it('ignora claves RSA chicas o de otro uso en el JWKS', async () => {
    const weak = fakeKey('weak', 1024);
    const enc = fakeKey('enc');
    jwks.set(JWKS_URL, [weak, { ...enc, jwk: { ...enc.jwk, use: 'enc' } }]);
    await rejects(signToken(weak, googleClaims()), /kid desconocido/);
    await rejects(signToken(enc, googleClaims()), /kid desconocido/);
  });

  it('cachea el JWKS y lo vuelve a bajar ante un kid nuevo (rotación), con enfriamiento', async () => {
    const start = Date.now();
    await verifier.verify(signToken(key, googleClaims()), EXPECT, start);
    await verifier.verify(signToken(key, googleClaims()), EXPECT, start + 1000);
    expect(jwks.fetches).toBe(1);

    const rotated = fakeKey('k2');
    jwks.set(JWKS_URL, [key, rotated]);
    // Dentro del enfriamiento no se vuelve a pedir.
    await expect(
      verifier.verify(signToken(rotated, googleClaims()), EXPECT, start + 2000),
    ).rejects.toThrow(/kid desconocido/);
    expect(jwks.fetches).toBe(1);
    await expect(
      verifier.verify(signToken(rotated, googleClaims()), EXPECT, start + 61_000),
    ).resolves.toBeDefined();
    expect(jwks.fetches).toBe(2);
  });

  it('JWKS vencido y descarga caída: sigue con las claves viejas hasta 7 días', async () => {
    const start = Date.now();
    // Token que no vence en la prueba: lo que se mide es la caché de claves.
    const token = signToken(key, googleClaims({ exp: Math.floor(start / 1000) + 30 * 24 * 3600 }));
    await verifier.verify(token, EXPECT, start);
    expect(jwks.fetches).toBe(1);

    jwks.down = true;
    const expired = start + 2 * 3600_000; // caché de 1 h vencida
    await expect(verifier.verify(token, EXPECT, expired)).resolves.toBeDefined();
    expect(jwks.fetches).toBe(2);
    // Enfriamiento también tras la falla: no se vuelve a pedir en el minuto siguiente.
    await expect(verifier.verify(token, EXPECT, expired + 10_000)).resolves.toBeDefined();
    expect(jwks.fetches).toBe(2);
    await expect(verifier.verify(token, EXPECT, expired + 61_000)).resolves.toBeDefined();
    expect(jwks.fetches).toBe(3);

    // Pasado el tope de 7 días desde la última descarga buena, sin JWKS no entra nada.
    const error = await verifier
      .verify(token, EXPECT, start + 8 * 24 * 3600_000)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IdTokenError);
    expect((error as Error).message).toMatch(/JWKS no disponible/);
  });

  it('sin caché, una descarga fallida enfría un minuto antes de reintentar', async () => {
    const start = Date.now();
    const token = signToken(key, googleClaims());
    jwks.down = true;
    const first = await verifier.verify(token, EXPECT, start).catch((e: unknown) => e);
    expect((first as Error).message).toMatch(/JWKS no disponible \(TimeoutError\)/);
    const second = await verifier.verify(token, EXPECT, start + 5_000).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(IdTokenError);
    expect((second as Error).message).toMatch(/enfriamiento/);
    expect(jwks.fetches).toBe(1);

    jwks.down = false;
    await expect(verifier.verify(token, EXPECT, start + 61_000)).resolves.toBeDefined();
    expect(jwks.fetches).toBe(2);
  });

  it('el motivo del log nunca copia un header o claim largo', async () => {
    const long = 'A'.repeat(500);
    const error = await verifier
      .verify(signToken(key, googleClaims(), { alg: long }), EXPECT)
      .catch((e: unknown) => e);
    expect((error as Error).message).toMatch(/^alg no permitido: "A+$/);
    expect((error as Error).message.length).toBeLessThanOrEqual('alg no permitido: '.length + 40);
    const iss = await verifier
      .verify(signToken(key, googleClaims({ iss: long })), EXPECT)
      .catch((e: unknown) => e);
    expect((iss as Error).message.length).toBeLessThanOrEqual('iss inesperado: '.length + 40);
  });

  it('una falla del JWKS es un IdTokenError', async () => {
    verifier = new IdTokenVerifier(async () => {
      throw new IdTokenError('JWKS no disponible (TimeoutError)');
    });
    await rejects(signToken(key, googleClaims()), /JWKS no disponible/);
  });
});
