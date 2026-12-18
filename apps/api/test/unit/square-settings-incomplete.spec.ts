import { ConfigService } from '@nestjs/config';
import { SquareSettings } from '@/modules/square/square.settings';

const settings = (env: Record<string, string>) =>
  new SquareSettings({ get: (key: string) => env[key] } as unknown as ConfigService);

describe('SquareSettings.incompleteFor (import-menu, TASK-052)', () => {
  it('solo TENANT_SLUG: instalación sin Square, no está a medias', () => {
    expect(settings({ TENANT_SLUG: 'carolina' }).incompleteFor('carolina')).toBe(false);
  });

  it('location sin token para la marca: a medias', () => {
    const s = settings({ TENANT_SLUG: 'carolina', SQUARE_LOCATION_ID: 'L1' });
    expect(s.incompleteFor('carolina')).toBe(true);
  });

  it('SQUARE_TENANT_SLUG sin token: a medias solo para esa marca', () => {
    const s = settings({ TENANT_SLUG: 'otra', SQUARE_TENANT_SLUG: 'carolina' });
    expect(s.incompleteFor('carolina')).toBe(true);
    expect(s.incompleteFor('otra')).toBe(false);
  });

  it('valores de solo espacios cuentan como vacíos', () => {
    const s = settings({ TENANT_SLUG: 'carolina', SQUARE_LOCATION_ID: '   ' });
    expect(s.incompleteFor('carolina')).toBe(false);
  });

  it('completo (token, location y marca): no está a medias', () => {
    const s = settings({
      SQUARE_TENANT_SLUG: 'carolina',
      SQUARE_LOCATION_ID: 'L1',
      SQUARE_ACCESS_TOKEN: 'tok',
    });
    expect(s.incompleteFor('carolina')).toBe(false);
    expect(s.enabledFor('carolina')).toBe(true);
  });
});
