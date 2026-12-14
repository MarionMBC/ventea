import { readFileSync } from 'node:fs';

import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { publicMenuSchema, type PublicMenu } from '@ventea/shared';
import request from 'supertest';

import type { CatalogObject, SquareItem } from '@/modules/square/square-catalog';
import type { SquareSyncResult } from '@/modules/square/square-sync.service';

import { carolinaFixture, FAKE_LOCATION_ID, FakeSquareClient, squareSettings } from './fake-square';
import {
  createApp,
  createRawPrisma,
  importCarolinaMenu,
  loginStaff,
  seedTenant,
  type TestTenant,
} from './helpers';

/** Location real del fixture de producción, cambiada por la del fake. */
const PROD_LOCATION_ID = 'LK073724RZ6T4';

function prodCatalog(): CatalogObject[] {
  const raw = readFileSync(
    new URL('../fixtures/square-catalog-prod-2026-12-13.json', import.meta.url),
    'utf8',
  );
  return JSON.parse(raw.replaceAll(PROD_LOCATION_ID, FAKE_LOCATION_ID)) as CatalogObject[];
}

/** Ítem viejo de Square que después sale del catálogo. */
function legacyItem(n: number): SquareItem {
  return {
    type: 'ITEM',
    id: `ITEM_LEGACY_${n}`,
    present_at_all_locations: true,
    item_data: {
      name: `Legacy Special ${n}`,
      variations: [
        {
          id: `VAR_LEGACY_${n}`,
          present_at_all_locations: true,
          item_variation_data: {
            name: 'Regular',
            pricing_type: 'FIXED_PRICING',
            price_money: { amount: 500 + n, currency: 'USD' },
          },
        },
      ],
    },
  };
}

describe('Sync de Square con el catálogo completo de producción (TASK-040)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let square: FakeSquareClient;
  let ownerToken: string;

  const http = () => request(app.getHttpServer());

  async function sync(): Promise<SquareSyncResult> {
    const response = await http()
      .post('/api/staff/square/sync')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return response.body as SquareSyncResult;
  }

  async function fetchMenu(): Promise<PublicMenu> {
    const response = await http().get('/api/menu').set('X-Tenant-Slug', tenant.slug).expect(200);
    return publicMenuSchema.parse(response.body);
  }

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'square-full');
    await prisma.tenant.update({ where: { id: tenant.id }, data: { currency: 'USD' } });
    // Menú cargado a mano antes de la integración: sale del menú y no cuenta para el freno.
    await importCarolinaMenu(prisma, tenant.slug, { keepRewardProgram: true, forceCurrency: true });
    square = new FakeSquareClient({
      objects: [...prodCatalog(), legacyItem(1), legacyItem(2), legacyItem(3)],
      location: carolinaFixture().location,
    });
    app = await createApp({
      square: {
        client: square,
        settings: squareSettings({
          SQUARE_ACCESS_TOKEN: 'test-token',
          SQUARE_LOCATION_ID: FAKE_LOCATION_ID,
          SQUARE_TENANT_SLUG: tenant.slug,
          SQUARE_SYNC_INTERVAL_MIN: '0',
        }),
      },
    });
    ownerToken = (await loginStaff(app, tenant)).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('CA2: el menú de Ventea queda con los 63 ítems y las 12 categorías de la web', async () => {
    const stubItems = await prisma.menuItem.count({ where: { tenantId: tenant.id } });
    const first = await sync();
    // 63 de la web + 3 viejos que todavía están en Square (sin categoría → "More").
    expect(first.items).toMatchObject({ created: 66, removed: stubItems });

    // Square saca los 3 viejos: minoría (3 de 66) → baja lógica, sin freno.
    square.objects = square.objects.filter((o) => !o.id?.startsWith('ITEM_LEGACY_'));
    const second = await sync();
    expect(second.items).toMatchObject({ created: 0, removed: 3 });

    const menu = await fetchMenu();
    expect(menu.categories.map((c) => c.name)).toEqual([
      'Carolina Meals',
      'Sliders & Signature',
      'Tenders',
      'Wings',
      'Sides',
      'Family Packs',
      'Carolina Favorites',
      'Carolina Bites',
      'Fried Shrimp',
      'Drinks',
      'Extras',
      'More',
    ]);
    const names = menu.categories.flatMap((c) => c.items.map((i) => i.name));
    expect(names).toHaveLength(63);
    expect(names).toEqual(
      expect.arrayContaining(['Bone-In Wings', 'Game Day Feast', 'Ranch', 'Oreo Milkshake']),
    );
    expect(names.some((n) => n.startsWith('Legacy Special'))).toBe(false);
    expect(
      await prisma.menuItem.count({
        where: {
          tenantId: tenant.id,
          squareItemId: { startsWith: 'ITEM_LEGACY_' },
          deletedAt: null,
        },
      }),
    ).toBe(0);
    const wings = menu.categories.find((c) => c.name === 'Wings')!;
    expect(wings.items.map((i) => i.name)).toEqual(['Wings', 'Bone-In Wings']);

    expect((await sync()).changes).toBe(0);
  });
});
