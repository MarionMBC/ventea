import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import {
  addAppleSignInEntitlement,
  googleReversedClientId,
  setIosGoogleUrlScheme,
  addGoogleServiceInfoPlist,
  androidStringValue,
  appUrlScheme,
  assertFirebaseConfigFor,
  ensureAndroidUrlScheme,
  firebaseConfigAppIds,
  readSigningFromEnv,
  setAndroidStrings,
  setApplicationId,
  setGradleVersions,
  setInfoPlistDisplayName,
  setIosUrlScheme,
  setLauncherBackground,
  setPbxproj,
  TemplateDriftError,
} from '../src/native';
import { UsageError } from '../src/args';
import { MOBILE_DIR } from '../src/paths';

const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, 'fixtures', 'native', name), 'utf8');

describe('reemplazos en Android', () => {
  test('applicationId cambia y el namespace (paquete Java) no', () => {
    const out = setApplicationId(fixture('build.gradle'), 'com.carolinahotchicken.app');
    expect(out).toContain('applicationId "com.carolinahotchicken.app"');
    expect(out).toContain('namespace = "app.ventea.template"');
    expect(out).not.toContain('applicationId "app.ventea.template"');
  });

  test('la firma se lee de las rutas del entorno, con la plantilla como respaldo', () => {
    const out = readSigningFromEnv(fixture('build.gradle'));
    expect(out).toContain("System.getenv('VENTEA_KEYSTORE_PROPERTIES')");
    expect(out).toContain("rootProject.file('keystore.properties')");
    expect(out).toContain(
      "def storePath = System.getenv('VENTEA_KEYSTORE_FILE') ?: keystoreProperties['storeFile']",
    );
  });

  test('versionCode = build number, versionName = versión', () => {
    const out = setGradleVersions(fixture('variables.gradle'), 4, '1.2.0');
    expect(out).toMatch(/appVersionCode = 4\b/);
    expect(out).toContain("appVersionName = '1.2.0'");
  });

  test('strings.xml: nombre escapado para aapt, ids sin tocar el resto', () => {
    const out = setAndroidStrings(fixture('strings.xml'), "Mom's <Grill> & Co", 'app.ventea.moms');
    expect(out).toContain('<string name="app_name">Mom\\\'s &lt;Grill&gt; &amp; Co</string>');
    expect(out).toContain('<string name="title_activity_main">Mom\\\'s');
    expect(out).toContain('<string name="package_name">app.ventea.moms</string>');
    expect(out).toContain('<string name="custom_url_scheme">app.ventea.moms</string>');
  });

  test('escapes de recursos de Android', () => {
    expect(androidStringValue('@home')).toBe('\\@home');
    expect(androidStringValue('?x')).toBe('\\?x');
    expect(androidStringValue('a "b" \\ c')).toBe('a \\"b\\" \\\\ c');
  });

  test('color de fondo del ícono adaptativo', () => {
    expect(setLauncherBackground(fixture('ic_launcher_background.xml'), '#e23b2e')).toContain(
      '<color name="ic_launcher_background">#E23B2E</color>',
    );
    expect(() => setLauncherBackground(fixture('ic_launcher_background.xml'), 'red')).toThrow();
    // Un archivo de marca puede traer #abc: se expande, no rompe el build.
    expect(setLauncherBackground(fixture('ic_launcher_background.xml'), '#e3b')).toContain(
      '<color name="ic_launcher_background">#EE33BB</color>',
    );
  });

  test('si la plantilla cambia, falla en voz alta', () => {
    expect(() => setApplicationId('android {}', 'a.b')).toThrow(TemplateDriftError);
    expect(() => setGradleVersions('ext {}', 1, '1.0.0')).toThrow(TemplateDriftError);
  });
});

describe('reemplazos en iOS', () => {
  test('bundle id, versión y build en Debug y Release', () => {
    const out = setPbxproj(fixture('project.pbxproj'), 'app.ventea.demoburgers', '0.3.0', 7);
    expect(out.match(/PRODUCT_BUNDLE_IDENTIFIER = app\.ventea\.demoburgers;/g)).toHaveLength(2);
    expect(out.match(/MARKETING_VERSION = 0\.3\.0;/g)).toHaveLength(2);
    expect(out.match(/CURRENT_PROJECT_VERSION = 7;/g)).toHaveLength(2);
    expect(out).not.toContain('app.ventea.template');
  });

  test('CFBundleDisplayName escapado', () => {
    const out = setInfoPlistDisplayName(fixture('Info.plist'), 'Pollos & Co');
    expect(out).toMatch(/<key>CFBundleDisplayName<\/key>\s*<string>Pollos &amp; Co<\/string>/);
    expect(out).toContain('<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>');
  });
});

describe('GoogleService-Info.plist en el proyecto de Xcode (push en iOS)', () => {
  const template = readFileSync(
    path.join(MOBILE_DIR, 'ios', 'App', 'App.xcodeproj', 'project.pbxproj'),
    'utf8',
  );

  test('la plantilla no lo referencia: las marcas sin Firebase compilan sin el archivo', () => {
    expect(template).not.toContain('GoogleService-Info.plist');
  });

  test('referencia, grupo App y Copy Bundle Resources, con IDs únicos', () => {
    const out = addGoogleServiceInfoPlist(template);
    const name = 'GoogleService-Info\\.plist';
    expect(out).toMatch(
      new RegExp(
        `(\\w{24}) /\\* ${name} in Resources \\*/ = \\{isa = PBXBuildFile; fileRef = (\\w{24}) /\\* ${name} \\*/; \\};`,
      ),
    );
    expect(out).toMatch(
      new RegExp(
        `\\w{24} /\\* ${name} \\*/ = \\{isa = PBXFileReference; lastKnownFileType = text\\.plist\\.xml; path = "${name}"; sourceTree = "<group>"; \\};`,
      ),
    );
    // Hijo del grupo App (junto a Info.plist) y entrada de la fase Resources.
    expect(out).toMatch(
      new RegExp(`/\\* Info\\.plist \\*/,\\n\\t{4}\\w{24} /\\* ${name} \\*/,\\n`),
    );
    expect(out).toMatch(
      new RegExp(
        `PrivacyInfo\\.xcprivacy in Resources \\*/,\\n\\t{4}\\w{24} /\\* ${name} in Resources \\*/,\\n`,
      ),
    );
    const ids = [...out.matchAll(/^\t\t([0-9A-F]{24}) /gm)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('idempotente', () => {
    const once = addGoogleServiceInfoPlist(template);
    expect(addGoogleServiceInfoPlist(once)).toBe(once);
  });

  test('una plantilla sin grupo App falla en voz alta', () => {
    expect(() => addGoogleServiceInfoPlist(fixture('project.pbxproj'))).toThrow(TemplateDriftError);
  });
});

describe('configuración de Firebase de la marca', () => {
  const plist = (bundleId: string) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>API_KEY</key>\n\t<string>x</string>\n\t<key>BUNDLE_ID</key>\n\t<string>${bundleId}</string>\n</dict>\n</plist>\n`;
  const json = (...packages: string[]) =>
    JSON.stringify({
      project_info: { project_id: 'p' },
      client: packages.map((package_name) => ({
        client_info: { android_client_info: { package_name } },
      })),
    });

  test('lee BUNDLE_ID del plist y package_name de cada cliente del json', () => {
    expect(firebaseConfigAppIds('ios', plist('com.ventea.carolina'))).toEqual([
      'com.ventea.carolina',
    ]);
    expect(firebaseConfigAppIds('android', json('com.a', 'com.b'))).toEqual(['com.a', 'com.b']);
  });

  test('sin identificador o con json inválido no devuelve nada', () => {
    expect(firebaseConfigAppIds('ios', '<plist><dict></dict></plist>')).toEqual([]);
    expect(firebaseConfigAppIds('android', '{no es json')).toEqual([]);
    expect(firebaseConfigAppIds('android', '{}')).toEqual([]);
  });

  test('acepta la configuración de la marca', () => {
    expect(() =>
      assertFirebaseConfigFor('ios', plist('com.ventea.carolina'), 'com.ventea.carolina', 'f'),
    ).not.toThrow();
    expect(() =>
      assertFirebaseConfigFor(
        'android',
        json('com.otra', 'com.ventea.carolina'),
        'com.ventea.carolina',
        'f',
      ),
    ).not.toThrow();
  });

  test('rechaza la de otra app, o sin identificador, con UsageError', () => {
    expect(() =>
      assertFirebaseConfigFor('ios', plist('com.otra.app'), 'com.ventea.carolina', 'f'),
    ).toThrow(UsageError);
    expect(() =>
      assertFirebaseConfigFor('ios', '<plist></plist>', 'com.ventea.carolina', 'f'),
    ).toThrow(/ninguno/);
    expect(() =>
      assertFirebaseConfigFor('android', json('com.otra.app'), 'com.ventea.carolina', 'f'),
    ).toThrow(UsageError);
  });
});

describe('la plantilla real sigue teniendo lo que el generador reemplaza', () => {
  const read = (...parts: string[]) => readFileSync(path.join(MOBILE_DIR, ...parts), 'utf8');

  test('android', () => {
    const gradle = read('android', 'app', 'build.gradle');
    expect(() => readSigningFromEnv(setApplicationId(gradle, 'a.b'))).not.toThrow();
    expect(() => setGradleVersions(read('android', 'variables.gradle'), 1, '1.0.0')).not.toThrow();
    const res = ['android', 'app', 'src', 'main', 'res', 'values'];
    expect(() => setAndroidStrings(read(...res, 'strings.xml'), 'X', 'a.b')).not.toThrow();
    expect(() =>
      setLauncherBackground(read(...res, 'ic_launcher_background.xml'), '#000000'),
    ).not.toThrow();
  });

  test('ios', () => {
    expect(() =>
      setPbxproj(read('ios', 'App', 'App.xcodeproj', 'project.pbxproj'), 'a.b', '1.0.0', 1),
    ).not.toThrow();
    expect(() =>
      addGoogleServiceInfoPlist(read('ios', 'App', 'App.xcodeproj', 'project.pbxproj')),
    ).not.toThrow();
    expect(() =>
      setInfoPlistDisplayName(read('ios', 'App', 'App', 'Info.plist'), 'X'),
    ).not.toThrow();
  });
});

describe('esquema de URL = bundle id (TASK-039: vuelta del pago)', () => {
  const MANIFEST = ['android', 'app', 'src', 'main', 'AndroidManifest.xml'];
  const manifest = () => readFileSync(path.join(MOBILE_DIR, ...MANIFEST), 'utf8');
  const plist = () =>
    readFileSync(path.join(MOBILE_DIR, 'ios', 'App', 'App', 'Info.plist'), 'utf8');
  const FILTER =
    /<intent-filter>\s*<action android:name="android\.intent\.action\.VIEW" \/>\s*<category android:name="android\.intent\.category\.DEFAULT" \/>\s*<category android:name="android\.intent\.category\.BROWSABLE" \/>\s*<data android:scheme="@string\/custom_url_scheme" \/>\s*<\/intent-filter>/g;

  test('Android: la plantilla trae el intent-filter y el generador no lo duplica', () => {
    expect(manifest().match(FILTER)).toHaveLength(1);
    expect(ensureAndroidUrlScheme(manifest())).toBe(manifest());
  });

  test('Android: una copia sin el intent-filter lo recibe dentro de MainActivity, una vez', () => {
    const old = manifest().replace(FILTER, '');
    expect(old.match(FILTER)).toBeNull();
    const out = ensureAndroidUrlScheme(old);
    expect(out.match(FILTER)).toHaveLength(1);
    expect(out.indexOf('custom_url_scheme')).toBeLessThan(out.indexOf('</activity>'));
    expect(out.indexOf('custom_url_scheme')).toBeGreaterThan(out.indexOf('.MainActivity'));
    expect(ensureAndroidUrlScheme(out)).toBe(out);
    expect(() => ensureAndroidUrlScheme('<manifest></manifest>')).toThrow(TemplateDriftError);
  });

  test('Android: el esquema es el bundle id (strings.xml)', () => {
    const out = setAndroidStrings(fixture('strings.xml'), 'Carolina', 'com.carolinahotchicken.app');
    expect(out).toContain('<string name="custom_url_scheme">com.carolinahotchicken.app</string>');
  });

  test('iOS: la plantilla declara CFBundleURLTypes con el bundle id del target', () => {
    expect(plist()).toMatch(
      /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>\$\(PRODUCT_BUNDLE_IDENTIFIER\)<\/string>/,
    );
  });

  test('iOS: el generador escribe el bundle id literal, sin duplicar el bloque', () => {
    const out = setIosUrlScheme(plist(), 'com.carolinahotchicken.app');
    expect(out.match(/<key>CFBundleURLTypes<\/key>/g)).toHaveLength(1);
    expect(out).toMatch(
      /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>com\.carolinahotchicken\.app<\/string>\s*<\/array>/,
    );
    expect(out).not.toContain('<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>\n\t\t\t</array>');
    expect(setIosUrlScheme(out, 'com.carolinahotchicken.app')).toBe(out);
    /* El resto del plist queda igual. */
    expect(out).toContain('<key>CFBundleShortVersionString</key>');
    expect(out).toContain('<key>UIApplicationSceneManifest</key>');
  });

  test('el esquema es el bundle id en minúsculas; un bundle id inválido como esquema falla claro', () => {
    expect(appUrlScheme('com.carolinahotchicken.app')).toBe('com.carolinahotchicken.app');
    expect(appUrlScheme('com.Mom.App')).toBe('com.mom.app');
    expect(() => appUrlScheme('app.ventea.mom_grill')).toThrow(UsageError);
    expect(() => appUrlScheme('app.ventea.mom_grill')).toThrow(/esquema de URL.*sin "_"/);
    expect(setAndroidStrings(fixture('strings.xml'), 'Mom', 'com.Mom.App')).toContain(
      '<string name="custom_url_scheme">com.mom.app</string>',
    );
    expect(() => setAndroidStrings(fixture('strings.xml'), 'Mom', 'app.ventea.mom_grill')).toThrow(
      UsageError,
    );
    expect(() => setIosUrlScheme(plist(), 'app.ventea.mom_grill')).toThrow(UsageError);
  });

  test('iOS: solo actualiza su entrada; otros esquemas (Google Sign-In) quedan', () => {
    const google = (id: string) =>
      `<dict>\n\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>google-${id}</string>\n` +
      `\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>com.googleusercontent.apps.${id}</string>\n\t\t\t</array>\n\t\t</dict>`;
    const withOthers = plist().replace(
      /(<key>CFBundleURLTypes<\/key>\s*<array>)([\s\S]*?<\/dict>)/,
      `$1\n\t\t${google('a')}$2\n\t\t${google('b')}`,
    );
    expect(withOthers.match(/<dict>\s*<key>CFBundleURLName/g)).toHaveLength(3);

    const out = setIosUrlScheme(withOthers, 'com.Carolina.App');
    expect(out.match(/<dict>\s*<key>CFBundleURLName/g)).toHaveLength(3);
    expect(out).toContain('com.googleusercontent.apps.a');
    expect(out).toContain('com.googleusercontent.apps.b');
    expect(out).toContain('<string>com.Carolina.App</string>');
    expect(out).toMatch(
      /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>com\.carolina\.app<\/string>/,
    );
    expect(out).not.toContain(
      '$(PRODUCT_BUNDLE_IDENTIFIER)</string>\n\t\t\t<key>CFBundleURLSchemes',
    );
    expect(setIosUrlScheme(out, 'com.Carolina.App')).toBe(out);
    /* El resto del plist sigue entero. */
    expect(out.slice(out.indexOf('<key>CFBundleShortVersionString</key>'))).toBe(
      withOthers.slice(withOthers.indexOf('<key>CFBundleShortVersionString</key>')),
    );
  });

  test('iOS: con solo otros esquemas, agrega el suyo al final de la lista', () => {
    const onlyGoogle = plist().replace(
      /(<key>CFBundleURLTypes<\/key>\s*<array>)[\s\S]*?<\/dict>/,
      '$1\n\t\t<dict>\n\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>google</string>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>com.googleusercontent.apps.x</string>\n\t\t\t</array>\n\t\t</dict>',
    );
    const out = setIosUrlScheme(onlyGoogle, 'app.ventea.demoburgers');
    expect(out.match(/<dict>\s*<key>CFBundleURLName/g)).toHaveLength(2);
    expect(out.indexOf('com.googleusercontent.apps.x')).toBeLessThan(
      out.indexOf('<string>app.ventea.demoburgers</string>'),
    );
    expect(out).toMatch(
      /<\/dict>\s*<dict>[\s\S]*app\.ventea\.demoburgers[\s\S]*?<\/dict>\s*<\/array>/,
    );
    expect(setIosUrlScheme(out, 'app.ventea.demoburgers')).toBe(out);
  });

  test('iOS: un plist sin CFBundleURLTypes (copia vieja) lo recibe', () => {
    const old = fixture('Info.plist');
    expect(old).not.toContain('CFBundleURLTypes');
    const out = setIosUrlScheme(old, 'app.ventea.demoburgers');
    expect(out).toMatch(
      /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>app\.ventea\.demoburgers<\/string>/,
    );
  });
});

describe('Google / Apple sign-in en iOS (TASK-050)', () => {
  const plistOf = () =>
    readFileSync(path.join(MOBILE_DIR, 'ios', 'App', 'App', 'Info.plist'), 'utf8');
  const entitlementsOf = () =>
    readFileSync(path.join(MOBILE_DIR, 'ios', 'App', 'App', 'App.entitlements'), 'utf8');
  const IOS_ID = '123-abc.apps.googleusercontent.com';

  test('el client ID de iOS al revés es el esquema; uno inválido falla claro', () => {
    expect(googleReversedClientId(IOS_ID)).toBe('com.googleusercontent.apps.123-abc');
    expect(() => googleReversedClientId('abc')).toThrow(UsageError);
  });

  test('Info.plist: agrega la entrada google-sign-in sin tocar el esquema de la app; idempotente', () => {
    const own = setIosUrlScheme(plistOf(), 'com.carolinahotchicken.app');
    const out = setIosGoogleUrlScheme(own, IOS_ID);
    expect(out.match(/<key>CFBundleURLTypes<\/key>/g)).toHaveLength(1);
    expect(out.match(/<dict>\s*<key>CFBundleURLName/g)).toHaveLength(2);
    expect(out).toContain('<string>com.googleusercontent.apps.123-abc</string>');
    expect(out).toContain('<string>com.carolinahotchicken.app</string>');
    expect(setIosGoogleUrlScheme(out, IOS_ID)).toBe(out);
    /* Un client ID nuevo reemplaza al anterior, y el esquema propio sigue igual después. */
    const changed = setIosGoogleUrlScheme(out, '456-def.apps.googleusercontent.com');
    expect(changed).not.toContain('123-abc');
    expect(changed.match(/<dict>\s*<key>CFBundleURLName/g)).toHaveLength(2);
    expect(setIosUrlScheme(changed, 'com.carolinahotchicken.app')).toBe(changed);
  });

  test('App.entitlements: agrega Sign in with Apple y conserva el push; idempotente', () => {
    const out = addAppleSignInEntitlement(entitlementsOf());
    expect(out).toMatch(
      /<key>com\.apple\.developer\.applesignin<\/key>\s*<array>\s*<string>Default<\/string>\s*<\/array>\s*<\/dict>\s*<\/plist>/,
    );
    expect(out).toContain('<key>aps-environment</key>');
    expect(addAppleSignInEntitlement(out)).toBe(out);
    expect(() => addAppleSignInEntitlement('<plist></plist>')).toThrow(TemplateDriftError);
  });

  test('la plantilla no trae Sign in with Apple (solo marcas que lo habilitan)', () => {
    expect(entitlementsOf()).not.toContain('applesignin');
  });
});
