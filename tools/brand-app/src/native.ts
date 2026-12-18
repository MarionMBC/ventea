/**
 * Reemplazos en los proyectos nativos de la copia de trabajo de una marca. Funciones puras
 * sobre el texto: cada una falla si no encuentra lo que busca, así un cambio en la plantilla
 * (TASK-018) rompe el generador en voz alta en vez de producir un binario con la marca de otro.
 */

import { UsageError } from './args';

export class TemplateDriftError extends Error {
  constructor(file: string, what: string) {
    super(`${file}: no se encontró ${what} (¿cambió la plantilla de apps/mobile?)`);
    this.name = 'TemplateDriftError';
  }
}

function replaceRequired(
  source: string,
  pattern: RegExp,
  replacement: string,
  file: string,
  what: string,
): string {
  if (!pattern.test(source)) throw new TemplateDriftError(file, what);
  pattern.lastIndex = 0;
  return source.replace(pattern, () => replacement);
}

/** `android/app/build.gradle`: `applicationId` (el `namespace` es el paquete Java, no cambia). */
export function setApplicationId(gradle: string, bundleId: string): string {
  return replaceRequired(
    gradle,
    /applicationId\s+"[^"]*"/,
    `applicationId "${bundleId}"`,
    'build.gradle',
    'applicationId',
  );
}

/**
 * `android/app/build.gradle`: el keystore y sus credenciales se leen de donde estén
 * (`VENTEA_KEYSTORE_PROPERTIES`, `VENTEA_KEYSTORE_FILE`), sin copiarlos a la copia de trabajo.
 * Sin esas variables queda igual que la plantilla (`android/keystore.properties`).
 */
export function readSigningFromEnv(gradle: string): string {
  let out = replaceRequired(
    gradle,
    /def keystorePropertiesFile = rootProject\.file\('keystore\.properties'\)/,
    "def keystorePropertiesFile = System.getenv('VENTEA_KEYSTORE_PROPERTIES') ? " +
      "new File(System.getenv('VENTEA_KEYSTORE_PROPERTIES')) : rootProject.file('keystore.properties')",
    'build.gradle',
    'keystorePropertiesFile',
  );
  out = replaceRequired(
    out,
    /def storePath = keystoreProperties\['storeFile'\]/,
    "def storePath = System.getenv('VENTEA_KEYSTORE_FILE') ?: keystoreProperties['storeFile']",
    'build.gradle',
    'storePath',
  );
  return out;
}

/** `android/variables.gradle`: versionCode (build number) y versionName. */
export function setGradleVersions(variables: string, buildNumber: number, version: string): string {
  const withCode = replaceRequired(
    variables,
    /appVersionCode\s*=\s*\d+/,
    `appVersionCode = ${buildNumber}`,
    'variables.gradle',
    'appVersionCode',
  );
  return replaceRequired(
    withCode,
    /appVersionName\s*=\s*'[^']*'/,
    `appVersionName = '${version}'`,
    'variables.gradle',
    'appVersionName',
  );
}

/**
 * Texto para un recurso `<string>` de Android: escapes XML y además los de aapt
 * (`'`, `"`, `\`, y `@`/`?` al principio, que aapt tomaría como referencia).
 */
export function androidStringValue(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"');
  return /^[@?]/.test(escaped) ? `\\${escaped}` : escaped;
}

/** `res/values/strings.xml`: nombre bajo el ícono, título y esquema de URL. */
export function setAndroidStrings(xml: string, appName: string, bundleId: string): string {
  const values: Record<string, string> = {
    app_name: androidStringValue(appName),
    title_activity_main: androidStringValue(appName),
    package_name: bundleId,
    custom_url_scheme: appUrlScheme(bundleId),
  };
  let out = xml;
  for (const [name, value] of Object.entries(values)) {
    out = replaceRequired(
      out,
      new RegExp(`(<string name="${name}">)[\\s\\S]*?(</string>)`),
      `<string name="${name}">${value}</string>`,
      'strings.xml',
      `<string name="${name}">`,
    );
  }
  return out;
}

/** `#abc` / `#AABBCC` → `#AABBCC` (Android acepta `#RGB`, pero así queda uno solo formato). */
export function normalizeHex(color: string): string {
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(color);
  if (!match) throw new Error(`Color inválido: ${color}`);
  const digits = match[1]!.length === 3 ? [...match[1]!].map((d) => d + d).join('') : match[1]!;
  return `#${digits.toUpperCase()}`;
}

/** `res/values/ic_launcher_background.xml`: capa de fondo del ícono adaptativo. */
export function setLauncherBackground(xml: string, color: string): string {
  const hex = normalizeHex(color);
  return replaceRequired(
    xml,
    /(<color name="ic_launcher_background">)[^<]*(<\/color>)/,
    `<color name="ic_launcher_background">${hex}</color>`,
    'ic_launcher_background.xml',
    'ic_launcher_background',
  );
}

/** `ios/App/App.xcodeproj/project.pbxproj`: bundle id, versión y build en Debug y Release. */
export function setPbxproj(
  pbxproj: string,
  bundleId: string,
  version: string,
  buildNumber: number,
): string {
  let out = replaceRequired(
    pbxproj,
    /PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/g,
    `PRODUCT_BUNDLE_IDENTIFIER = ${bundleId};`,
    'project.pbxproj',
    'PRODUCT_BUNDLE_IDENTIFIER',
  );
  out = replaceRequired(
    out,
    /MARKETING_VERSION = [^;]+;/g,
    `MARKETING_VERSION = ${version};`,
    'project.pbxproj',
    'MARKETING_VERSION',
  );
  return replaceRequired(
    out,
    /CURRENT_PROJECT_VERSION = [^;]+;/g,
    `CURRENT_PROJECT_VERSION = ${buildNumber};`,
    'project.pbxproj',
    'CURRENT_PROJECT_VERSION',
  );
}

const plistEscape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** `ios/App/App/Info.plist`: nombre bajo el ícono. */
export function setInfoPlistDisplayName(plist: string, appName: string): string {
  return replaceRequired(
    plist,
    /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
    `<key>CFBundleDisplayName</key>\n\t<string>${plistEscape(appName)}</string>`,
    'Info.plist',
    'CFBundleDisplayName',
  );
}

/*
 * Esquema de URL de la app = bundle id (TASK-039): la página de retorno del pago (Square) abre
 * `<bundleId>://orders/<id>`. Sin él el pago no vuelve a la app (queda el webhook y el sondeo).
 */

const ANDROID_URL_SCHEME_FILTER = [
  '            <intent-filter>',
  '                <action android:name="android.intent.action.VIEW" />',
  '                <category android:name="android.intent.category.DEFAULT" />',
  '                <category android:name="android.intent.category.BROWSABLE" />',
  '                <data android:scheme="@string/custom_url_scheme" />',
  '            </intent-filter>',
].join('\n');

/**
 * `AndroidManifest.xml`: intent-filter VIEW/BROWSABLE de MainActivity con el esquema
 * `@string/custom_url_scheme` (que {@link setAndroidStrings} llena con el bundle id). La plantilla
 * ya lo trae; si una copia vieja no, se agrega. Idempotente.
 */
export function ensureAndroidUrlScheme(manifest: string): string {
  if (manifest.includes('android:scheme="@string/custom_url_scheme"')) return manifest;
  const match = /(android:name="\.MainActivity"[\s\S]*?)\n[ \t]*<\/activity>/.exec(manifest);
  if (!match?.[1]) throw new TemplateDriftError('AndroidManifest.xml', 'la activity .MainActivity');
  const end = match.index + match[1].length;
  return `${manifest.slice(0, end)}\n\n${ANDROID_URL_SCHEME_FILTER}${manifest.slice(end)}`;
}

/** Lo que RFC 3986 admite como esquema: letra inicial, luego letras, dígitos, `+`, `.` o `-`. */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*$/;

/**
 * Esquema de URL de la app a partir del bundle id, en minúsculas: los navegadores bajan el esquema
 * a minúsculas y el intent-filter de Android lo compara tal cual. Falla con un bundle id que no
 * sirve de esquema (p. ej. con `_`): el build saldría bien, pero el pago nunca volvería a la app.
 */
export function appUrlScheme(bundleId: string): string {
  const scheme = bundleId.toLowerCase();
  if (!URL_SCHEME.test(scheme)) {
    throw new UsageError(
      `El bundleId "${bundleId}" no sirve como esquema de URL (RFC 3986: empieza con letra y ` +
        'solo usa a-z, 0-9, "+", "." o "-"; sin "_"). La página de pago de Square vuelve a ' +
        '<bundleId>://orders/<id>: cambia el bundleId de la marca antes de generar la app.',
    );
  }
  return scheme;
}

/** Nombres con que la entrada del esquema propio puede estar en `CFBundleURLTypes`. */
const ownUrlTypeNames = (bundleId: string) =>
  new Set(['$(PRODUCT_BUNDLE_IDENTIFIER)', bundleId, appUrlScheme(bundleId)]);

/**
 * `ios/App/App/Info.plist`: entrada de `CFBundleURLTypes` con el esquema de la app (bundle id en
 * minúsculas, literal en vez del `$(PRODUCT_BUNDLE_IDENTIFIER)` de la plantilla). Solo toca su
 * propia entrada (por `CFBundleURLName`): otros esquemas (Google Sign-In, etc.) quedan. Idempotente.
 */
export function setIosUrlScheme(plist: string, bundleId: string): string {
  return upsertIosUrlType(plist, bundleId, appUrlScheme(bundleId), ownUrlTypeNames(bundleId));
}

/** `CFBundleURLName` de la entrada del esquema de Google Sign-In (TASK-050). */
const GOOGLE_URL_TYPE_NAME = 'google-sign-in';
const GOOGLE_IOS_CLIENT_ID = /^([0-9]+-[a-z0-9]+)\.apps\.googleusercontent\.com$/;

/**
 * Esquema que Google Sign-In usa para volver a la app: el client ID de iOS al revés
 * (`123-abc.apps.googleusercontent.com` → `com.googleusercontent.apps.123-abc`).
 */
export function googleReversedClientId(iosClientId: string): string {
  const match = GOOGLE_IOS_CLIENT_ID.exec(iosClientId.trim());
  if (!match) throw new UsageError(`Client ID de iOS de Google inválido: "${iosClientId}"`);
  return `com.googleusercontent.apps.${match[1]}`;
}

/**
 * `ios/App/App/Info.plist`: entrada `google-sign-in` de `CFBundleURLTypes` con el client ID de iOS
 * al revés (TASK-050). Sin ella, Google Sign-In abre la hoja y nunca vuelve a la app. Idempotente;
 * un client ID nuevo reemplaza al anterior.
 */
export function setIosGoogleUrlScheme(plist: string, iosClientId: string): string {
  return upsertIosUrlType(
    plist,
    GOOGLE_URL_TYPE_NAME,
    googleReversedClientId(iosClientId),
    new Set([GOOGLE_URL_TYPE_NAME]),
  );
}

/**
 * Agrega o reemplaza la entrada de `CFBundleURLTypes` cuyo `CFBundleURLName` está en `names`.
 * Crea la lista si el plist no la tiene.
 */
function upsertIosUrlType(
  plist: string,
  name: string,
  urlScheme: string,
  names: ReadonlySet<string>,
): string {
  const scheme = plistEscape(urlScheme);
  const entry =
    '<dict>\n' +
    `\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>${plistEscape(name)}</string>\n` +
    '\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n' +
    `\t\t\t\t<string>${scheme}</string>\n` +
    '\t\t\t</array>\n\t\t</dict>';
  const open = /<key>CFBundleURLTypes<\/key>\s*<array>/.exec(plist);
  if (!open) {
    return replaceRequired(
      plist,
      /<key>CFBundleShortVersionString<\/key>/,
      `<key>CFBundleURLTypes</key>\n\t<array>\n\t\t${entry}\n\t</array>\n\t<key>CFBundleShortVersionString</key>`,
      'Info.plist',
      'CFBundleShortVersionString',
    );
  }
  /* Las entradas son <dict> sin dicts adentro; la lista termina en el primer </array> suelto. */
  let pos = open.index + open[0].length;
  for (;;) {
    const rest = plist.slice(pos);
    const lead = rest.length - rest.trimStart().length;
    if (rest.startsWith('</array>', lead)) {
      /* No estaba: se agrega al final de la lista. */
      return `${plist.slice(0, pos)}\n\t\t${entry}${plist.slice(pos)}`;
    }
    if (!rest.startsWith('<dict>', lead)) {
      throw new TemplateDriftError('Info.plist', 'CFBundleURLTypes con entradas <dict>');
    }
    const start = pos + lead;
    const end = plist.indexOf('</dict>', start);
    if (end < 0) throw new TemplateDriftError('Info.plist', 'CFBundleURLTypes cerrado');
    const dict = plist.slice(start, end + '</dict>'.length);
    const found = /<key>CFBundleURLName<\/key>\s*<string>([^<]*)<\/string>/.exec(dict)?.[1];
    if (found !== undefined && names.has(found.replace(/&amp;/g, '&'))) {
      return `${plist.slice(0, start)}${entry}${plist.slice(end + '</dict>'.length)}`;
    }
    pos = end + '</dict>'.length;
  }
}

const APPLE_SIGN_IN_KEY = '<key>com.apple.developer.applesignin</key>';

/**
 * `ios/App/App/App.entitlements`: capability Sign in with Apple (TASK-050). Solo para marcas que la
 * habilitan: el App ID de la marca tiene que tenerla en Apple Developer, si no la firma falla.
 * Idempotente.
 */
export function addAppleSignInEntitlement(entitlements: string): string {
  if (entitlements.includes(APPLE_SIGN_IN_KEY)) return entitlements;
  const close = entitlements.lastIndexOf('</dict>');
  if (close < 0) throw new TemplateDriftError('App.entitlements', '<dict> raíz');
  return (
    `${entitlements.slice(0, close)}\t${APPLE_SIGN_IN_KEY}\n` +
    `\t<array>\n\t\t<string>Default</string>\n\t</array>\n${entitlements.slice(close)}`
  );
}

const GOOGLE_PLIST_FILE_REF = 'FB0C0DE72FEB00010072D4E8';
const GOOGLE_PLIST_BUILD_FILE = 'FB0C0DE62FEB00010072D4E8';

/**
 * `ios/App/App.xcodeproj/project.pbxproj`: `GoogleService-Info.plist` en el grupo App y en
 * Copy Bundle Resources. Solo para marcas con Firebase: la plantilla no lo referencia, porque
 * un recurso que falta rompe el build de las marcas sin push. Idempotente.
 */
export function addGoogleServiceInfoPlist(pbxproj: string): string {
  if (pbxproj.includes(GOOGLE_PLIST_FILE_REF)) return pbxproj;
  const name = 'GoogleService-Info.plist';
  let out = replaceRequired(
    pbxproj,
    /\/\* End PBXBuildFile section \*\//,
    `\t\t${GOOGLE_PLIST_BUILD_FILE} /* ${name} in Resources */ = {isa = PBXBuildFile; fileRef = ${GOOGLE_PLIST_FILE_REF} /* ${name} */; };\n` +
      '/* End PBXBuildFile section */',
    'project.pbxproj',
    'PBXBuildFile section',
  );
  out = replaceRequired(
    out,
    /\/\* End PBXFileReference section \*\//,
    `\t\t${GOOGLE_PLIST_FILE_REF} /* ${name} */ = {isa = PBXFileReference; lastKnownFileType = text.plist.xml; path = "${name}"; sourceTree = "<group>"; };\n` +
      '/* End PBXFileReference section */',
    'project.pbxproj',
    'PBXFileReference section',
  );
  out = insertLineAfter(
    out,
    /^(\t+)\S+ \/\* Info\.plist \*\/,$/m,
    `${GOOGLE_PLIST_FILE_REF} /* ${name} */,`,
    'Info.plist en el grupo App',
  );
  return insertLineAfter(
    out,
    /^(\t+)\S+ \/\* PrivacyInfo\.xcprivacy in Resources \*\/,$/m,
    `${GOOGLE_PLIST_BUILD_FILE} /* ${name} in Resources */,`,
    'Copy Bundle Resources (PrivacyInfo.xcprivacy)',
  );
}

/** Agrega `line` debajo de la línea que encuentra `pattern`, con su misma indentación (grupo 1). */
function insertLineAfter(pbxproj: string, pattern: RegExp, line: string, what: string): string {
  const match = pattern.exec(pbxproj);
  if (!match) throw new TemplateDriftError('project.pbxproj', what);
  const end = match.index + match[0].length;
  return `${pbxproj.slice(0, end)}\n${match[1]}${line}${pbxproj.slice(end)}`;
}

/**
 * Identificadores de app que declara la configuración de Firebase: `BUNDLE_ID` de
 * `GoogleService-Info.plist` (iOS) o los `package_name` de `google-services.json` (Android).
 */
export function firebaseConfigAppIds(platform: 'android' | 'ios', content: string): string[] {
  if (platform === 'ios') {
    const match = /<key>BUNDLE_ID<\/key>\s*<string>([^<]+)<\/string>/.exec(content);
    return match?.[1] ? [match[1].trim()] : [];
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return [];
  }
  const clients = (json as { client?: unknown }).client;
  if (!Array.isArray(clients)) return [];
  return clients
    .map(
      (c) =>
        (c as { client_info?: { android_client_info?: { package_name?: unknown } } })?.client_info
          ?.android_client_info?.package_name,
    )
    .filter((id): id is string => typeof id === 'string');
}

/**
 * Falla si la configuración de Firebase no es de la marca: un plist o json de otra app compila
 * igual, pero el token FCM queda atado a otro proyecto y el push nunca llega.
 */
export function assertFirebaseConfigFor(
  platform: 'android' | 'ios',
  content: string,
  bundleId: string,
  file: string,
): void {
  const ids = firebaseConfigAppIds(platform, content);
  if (!ids.includes(bundleId)) {
    const found = ids.length ? ids.join(', ') : 'ninguno';
    throw new UsageError(`${file} es de ${found}, no de ${bundleId}`);
  }
}
