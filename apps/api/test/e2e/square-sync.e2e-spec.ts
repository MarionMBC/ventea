import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { publicMenuSchema, type MenuItem, type PublicMenu } from '@ventea/shared';
import request from 'supertest';

import type { SquareSyncResult } from '@/modules/square/square-sync.service';

import { FAKE_LOCATION_ID, FakeSquareClient, squareSettings } from './fake-square';
import {
  createApp,
  createRawPrisma,
  createStaffMember,
  importCarolinaMenu,
  loginStaff,
  loginStaffAs,
  seedTenant,
  type TestTenant,
} from './helpers';

describe('Sync de catálogo Square → Ventea (TASK-037)', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let tenant: TestTenant;
  let other: TestTenant;
  let square: FakeSquareClient;
  let ownerToken: string;

  const http = () => request(app.getHttpServer());

  async function sync(query = ''): Promise<SquareSyncResult> {
    const response = await http()
      .post(`/api/staff/square/sync${query}`)
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    return response.body as SquareSyncResult;
  }

  async function fetchMenu(): Promise<PublicMenu> {
    const response = await http().get('/api/menu').set('X-Tenant-Slug', tenant.slug).expect(200);
    return publicMenuSchema.parse(response.body);
  }

  function item(menu: PublicMenu, name: string): MenuItem {
    const found = menu.categories.flatMap((c) => c.items).find((i) => i.name === name);
    if (!found) throw new Error(`No está "${name}" en el menú`);
    return found;
  }

  beforeAll(async () => {
    prisma = createRawPrisma();
    tenant = await seedTenant(prisma, 'square-sync');
    other = await seedTenant(prisma, 'square-otro');
    await prisma.tenant.update({ where: { id: tenant.id }, data: { currency: 'USD' } });
    // El menú cargado a mano antes de la integración: tiene que salir del menú (soft delete).
    await importCarolinaMenu(prisma, tenant.slug, { keepRewardProgram: true, forceCurrency: true });
    square = new FakeSquareClient();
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

  it('CA1: crea categorías, ítems, tamaños y modificadores; el menú stub queda soft-deleted', async () => {
    const stubItems = await prisma.menuItem.count({ where: { tenantId: tenant.id } });
    const result = await sync();
    expect(result).toMatchObject({
      dryRun: false,
      ran: true,
      menuName: 'Carolina Hot Chicken',
      categories: { created: 10, updated: 0 },
      items: { created: 9, updated: 0, removed: stubItems },
      location: { linked: true, updated: true, created: false },
    });
    expect(result.modifierGroups.created).toBeGreaterThanOrEqual(8);

    const menu = await fetchMenu();
    expect(menu.currency).toBe('USD');
    expect(menu.categories.flatMap((c) => c.items)).toHaveLength(9);
    const tenders = item(menu, 'Tenders');
    expect(tenders.basePriceCents).toBe(895);
    expect(tenders.modifierGroups[0]).toMatchObject({ name: 'Size', minSelect: 1, maxSelect: 1 });
    expect(tenders.modifierGroups[0]!.options.map((o) => o.priceDeltaCents)).toEqual([
      0, 350, 1100,
    ]);

    const location = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, id: tenant.locationId },
    });
    expect(location).toMatchObject({
      squareLocationId: FAKE_LOCATION_ID,
      name: 'CAROLINA HOT CHICKEN',
      acceptsOrders: true,
    });
  });

  it('CA1: segunda corrida = 0 cambios (idempotente)', async () => {
    const result = await sync();
    expect(result.changes).toBe(0);
  });

  it('CA3: Wings importa salsa y empanizado como grupos obligatorios', async () => {
    const wings = item(await fetchMenu(), 'Wings');
    const byName = new Map(wings.modifierGroups.map((g) => [g.name, g]));
    expect(byName.get('Wings sauce')).toMatchObject({ minSelect: 1, maxSelect: 1 });
    expect(byName.get('Breading')).toMatchObject({ minSelect: 1, maxSelect: 1 });
    expect(byName.get('Breading')!.options.map((o) => o.name)).toEqual(['Breaded', 'Not Breaded']);
  });

  it('dry-run cuenta los cambios sin escribir nada', async () => {
    const fries = square.item('Fries').item_data!;
    fries.name = 'Fries (dry)';
    try {
      const result = await sync('?dryRun=true');
      expect(result).toMatchObject({ dryRun: true, items: { updated: 1 }, changes: 1 });
      expect(item(await fetchMenu(), 'Fries').name).toBe('Fries');
    } finally {
      fries.name = 'Fries';
    }
  });

  it('CA2: lo que sale de Square queda soft-deleted, lo agotado no disponible y los ids no cambian', async () => {
    const before = await fetchMenu();
    const ids = new Map(before.categories.flatMap((c) => c.items).map((i) => [i.name, i.id]));

    square.removeItem('Cheese Fries');
    for (const variation of square.item('Carolina 2').item_data!.variations!) {
      variation.item_variation_data!.location_overrides = [
        { location_id: FAKE_LOCATION_ID, sold_out: true },
      ];
    }
    const result = await sync();
    // Actualizados: Carolina 2 (agotado) y los que corren de lugar en Sides.
    expect(result.items).toMatchObject({ removed: 1, created: 0 });

    const after = await fetchMenu();
    const names = after.categories.flatMap((c) => c.items).map((i) => i.name);
    expect(names).not.toContain('Cheese Fries');
    expect(item(after, 'Carolina 2').isAvailable).toBe(false);
    for (const menuItem of after.categories.flatMap((c) => c.items)) {
      expect(menuItem.id).toBe(ids.get(menuItem.name));
    }
    const gone = await prisma.menuItem.findFirstOrThrow({
      where: { tenantId: tenant.id, id: ids.get('Cheese Fries')! },
    });
    expect(gone.deletedAt).not.toBeNull();
    expect((await sync()).changes).toBe(0);
  });

  it('solo dueño o encargado; otra marca no tiene Square', async () => {
    const staffEmail = await createStaffMember(prisma, tenant, 'staff');
    const staffToken = await loginStaffAs(app, tenant, staffEmail);
    await http()
      .post('/api/staff/square/sync')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(403);

    const otherOwner = (await loginStaff(app, other)).accessToken;
    await http()
      .post('/api/staff/square/sync')
      .set('X-Tenant-Slug', other.slug)
      .set('Authorization', `Bearer ${otherOwner}`)
      .expect(404);
  });

  it('Square caído → 502 sin tocar el menú', async () => {
    square.failing.add('listCatalog');
    await http()
      .post('/api/staff/square/sync')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(502);
    square.failing.delete('listCatalog');
    expect((await sync()).changes).toBe(0);
  });
});
