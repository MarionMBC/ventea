import { providerOwnsEmail } from '@/modules/auth/social-auth.service';

describe('providerOwnsEmail (TASK-050)', () => {
  const sub = 'x';

  it('Apple: relay privado o dominio de iCloud; otro dominio sin relay no', () => {
    expect(
      providerOwnsEmail('apple', 'a@privaterelay.appleid.com', { sub, is_private_email: 'true' }),
    ).toBe(true);
    expect(providerOwnsEmail('apple', 'a@example.com', { sub, is_private_email: true })).toBe(true);
    for (const domain of ['icloud.com', 'me.com', 'mac.com']) {
      expect(providerOwnsEmail('apple', `a@${domain}`, { sub, is_private_email: 'false' })).toBe(
        true,
      );
    }
    expect(providerOwnsEmail('apple', 'a@example.com', { sub, is_private_email: 'false' })).toBe(
      false,
    );
    expect(providerOwnsEmail('apple', 'a@example.com', { sub })).toBe(false);
    expect(providerOwnsEmail('apple', 'a@gmail.com', { sub })).toBe(false);
  });

  it('Google: gmail.com/googlemail.com, o hd igual al dominio', () => {
    expect(providerOwnsEmail('google', 'a@gmail.com', { sub })).toBe(true);
    expect(providerOwnsEmail('google', 'a@googlemail.com', { sub })).toBe(true);
    expect(providerOwnsEmail('google', 'a@example.com', { sub })).toBe(false);
    expect(providerOwnsEmail('google', 'a@example.com', { sub, hd: 'Example.com' })).toBe(true);
    expect(providerOwnsEmail('google', 'a@icloud.com', { sub, is_private_email: 'true' })).toBe(
      false,
    );
  });
});
