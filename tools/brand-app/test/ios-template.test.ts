import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

const IOS = path.resolve(import.meta.dirname, '../../../apps/mobile/ios/App');
const read = (file: string) => readFileSync(path.join(IOS, file), 'utf8');

/** Lo que el App Store exige de un binario con push y datos de usuario (TASK-030). */
describe('plantilla iOS: requisitos del App Store', () => {
  test('push: entitlements con aps-environment, enlazados en Debug y Release', () => {
    expect(read('App/App.entitlements')).toMatch(/<key>aps-environment<\/key>\s*<string>(development|production)<\/string>/);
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
});
