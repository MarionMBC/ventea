import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const IOS = path.resolve(import.meta.dirname, '../../../apps/mobile/ios/App');
const read = (file: string) => readFileSync(path.join(IOS, file), 'utf8');

/** Lo que el App Store exige de un binario con push y datos de usuario (TASK-030). */
describe('plantilla iOS: requisitos del App Store', () => {
  test('push: entitlements con aps-environment, enlazados en Debug y Release', () => {
    expect(read('App/App.entitlements')).toMatch(
      /<key>aps-environment<\/key>\s*<string>(development|production)<\/string>/,
    );
    const pbx = read('App.xcodeproj/project.pbxproj');
    expect(pbx.match(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/g)).toHaveLength(2);
  });

  test('privacy manifest: sin rastreo, UserDefaults declarado y copiado como recurso', () => {
    const manifest = read('App/PrivacyInfo.xcprivacy');
    expect(manifest).toMatch(/<key>NSPrivacyTracking<\/key>\s*<false\/>/);
    expect(manifest).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
    expect(manifest).toContain('CA92.1');
    for (const type of ['Name', 'EmailAddress', 'PhoneNumber', 'PurchaseHistory', 'DeviceID']) {
      expect(manifest).toContain(`NSPrivacyCollectedDataType${type}`);
    }
    expect(read('App.xcodeproj/project.pbxproj')).toMatch(/PrivacyInfo\.xcprivacy in Resources/);
  });

  test('cámara (TASK-048): permiso en inglés y en español, copiado como recurso', () => {
    expect(read('App/Info.plist')).toMatch(/<key>NSCameraUsageDescription<\/key>\s*<string>.+/);
    expect(read('App/es.lproj/InfoPlist.strings')).toMatch(
      /^"NSCameraUsageDescription" = "La cámara .+";$/m,
    );
    const pbx = read('App.xcodeproj/project.pbxproj');
    expect(pbx).toContain('/* InfoPlist.strings in Resources */,');
    expect(pbx).toContain('path = es.lproj/InfoPlist.strings;');
    expect(pbx).toMatch(/knownRegions = \([^)]*\bes,/);
  });

  test('push: Firebase Messaging por SPM en el target App, sin tocar CapApp-SPM', () => {
    const pbx = read('App.xcodeproj/project.pbxproj');
    expect(pbx).toMatch(
      /repositoryURL = "https:\/\/github\.com\/firebase\/firebase-ios-sdk";\s*requirement = \{\s*kind = upToNextMajorVersion;/,
    );
    for (const product of ['FirebaseCore', 'FirebaseMessaging']) {
      expect(pbx).toContain(`productName = ${product};`);
      expect(pbx).toContain(`/* ${product} in Frameworks */ = {isa = PBXBuildFile;`);
    }
    expect(read('CapApp-SPM/Package.swift')).not.toContain('firebase');
  });

  test('push: Firebase solo con GoogleService-Info.plist y token FCM hacia Capacitor', () => {
    const delegate = read('App/AppDelegate.swift');
    expect(delegate).toMatch(
      /if Bundle\.main\.path\(forResource: "GoogleService-Info", ofType: "plist"\) != nil \{\s*FirebaseApp\.configure\(\)/,
    );
    expect(delegate).toContain('Messaging.messaging().apnsToken = deviceToken');
    expect(delegate).toMatch(/FirebaseApp\.configure\(\)\s*firebaseEnabled = true/);
    expect(delegate).toContain('guard firebaseEnabled else');
    expect(delegate).not.toContain('guard FirebaseApp.app()');
    // Ni token ni error: falla igual, para que push.ts no quede en 'pending'.
    expect(delegate).toMatch(/\} else \{[\s\S]*?capacitorDidFailToRegisterForRemoteNotifications/);
  });
});
