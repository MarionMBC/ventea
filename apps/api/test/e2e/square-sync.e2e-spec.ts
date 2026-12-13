import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { publicMenuSchema, staffMenuSchema, type MenuItem, type PublicMenu } from '@ventea/shared';
import sharp from 'sharp';
import request from 'supertest';

import { BillingLockService } from '@/modules/billing/billing-lock.service';
import type { SquareImage } from '@/modules/square/square-catalog';
import {
  SquareSyncService,
  syncLockKey,
  type SquareSyncResult,
} from '@/modules/square/square-sync.service';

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

  it('las otras sucursales activas dejan de recibir pedidos (othersClosed)', async () => {
    const extra = await prisma.location.create({
      data: {
        tenantId: tenant.id,
        name: 'Sucursal vieja',
        address: 'Calle 2',
        latitude: 1,
        longitude: 1,
      },
    });
    const result = await sync();
    expect(result.location).toMatchObject({ othersClosed: 1, linked: false, created: false });
    const row = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, id: extra.id },
    });
    expect(row).toMatchObject({ isActive: true, acceptsOrders: false });
    expect((await sync()).changes).toBe(0);
  });

  it('la pausa de pedidos de la sucursal de Square (staff) no se pisa', async () => {
    await prisma.location.updateMany({
      where: { tenantId: tenant.id, id: tenant.locationId },
      data: { acceptsOrders: false },
    });
    // Square cambia el nombre de la location: el contenido se actualiza, la pausa queda.
    square.location.name = 'CAROLINA HOT CHICKEN NMB';
    try {
      const result = await sync();
      expect(result.location.updated).toBe(true);
      const row = await prisma.location.findFirstOrThrow({
        where: { tenantId: tenant.id, id: tenant.locationId },
      });
      expect(row).toMatchObject({
        name: 'CAROLINA HOT CHICKEN NMB',
        isActive: true,
        acceptsOrders: false,
      });
      expect((await sync()).changes).toBe(0);
    } finally {
      square.location.name = 'CAROLINA HOT CHICKEN';
      await prisma.location.updateMany({
        where: { tenantId: tenant.id, id: tenant.locationId },
        data: { acceptsOrders: true },
      });
      await sync();
    }
  });

  it('la categoría ocultada por el staff sigue oculta tras el sync', async () => {
    const category = await prisma.menuCategory.findFirstOrThrow({
      where: { tenantId: tenant.id, name: 'Drinks', deletedAt: null },
    });
    await prisma.menuCategory.updateMany({
      where: { tenantId: tenant.id, id: category.id },
      data: { isActive: false },
    });
    try {
      expect((await sync()).changes).toBe(0);
      const row = await prisma.menuCategory.findFirstOrThrow({
        where: { tenantId: tenant.id, id: category.id },
      });
      expect(row.isActive).toBe(false);
      expect((await fetchMenu()).categories.map((c) => c.name)).not.toContain('Drinks');
    } finally {
      await prisma.menuCategory.updateMany({
        where: { tenantId: tenant.id, id: category.id },
        data: { isActive: true },
      });
    }
  });

  it('imagen de Square: se importa al pipeline de medios y se quita si Square la quita', async () => {
    const png = await sharp({
      create: { width: 400, height: 300, channels: 3, background: '#e23b2e' },
    })
      .png()
      .toBuffer();
    const url = 'https://items-images-production.s3.us-west-2.amazonaws.com/files/fries.png';
    // El fake no trae imágenes: esta prueba descarga un PNG real (fuera del fake compartido).
    let downloads = 0;
    const originalFetch = square.fetchImage.bind(square);
    square.fetchImage = () => {
      downloads += 1;
      return Promise.resolve({ buffer: png, contentType: 'image/png' });
    };
    const image: SquareImage = { type: 'IMAGE', id: 'IMG_FRIES', image_data: { url } };
    square.objects.push(image);
    const fries = square.item('Fries').item_data!;
    fries.image_ids = ['IMG_FRIES'];
    try {
      const result = await sync();
      expect(result.images).toMatchObject({ imported: 1, failed: 0 });
      expect(result.items.updated).toBe(1);
      expect(downloads).toBe(1);
      const withImage = item(await fetchMenu(), 'Fries');
      expect(withImage.imageUrl).toMatch(new RegExp(`/media/${tenant.id}/[0-9a-f]{64}\\.webp$`));
      expect(await prisma.mediaAsset.count({ where: { tenantId: tenant.id } })).toBe(1);

      // Misma URL en Square: no se vuelve a descargar.
      expect((await sync()).changes).toBe(0);
      expect(downloads).toBe(1);

      // Square quita la foto: el ítem queda sin imagen y el medio se libera.
      fries.image_ids = [];
      const removed = await sync();
      expect(removed.items.updated).toBe(1);
      expect(item(await fetchMenu(), 'Fries').imageUrl).toBeNull();
      expect(await prisma.mediaAsset.count({ where: { tenantId: tenant.id } })).toBe(0);
      expect((await sync()).changes).toBe(0);
    } finally {
      square.fetchImage = originalFetch;
      square.objects = square.objects.filter((o) => o !== image);
      delete fries.image_ids;
    }
  });

  it('freno de vaciado: catálogo vacío o bajas > 50 % → 409 sin tocar nada; force lo salta', async () => {
    const before = square.objects;
    const live = await prisma.menuItem.count({
      where: { tenantId: tenant.id, deletedAt: null, squareItemId: { not: null } },
    });
    try {
      // Más de la mitad de los ítems vinculados sale de Square.
      const names = (await fetchMenu()).categories.flatMap((c) => c.items).map((i) => i.name);
      for (const name of names.slice(0, Math.floor(live / 2) + 1)) square.removeItem(name);
      const response = await http()
        .post('/api/staff/square/sync')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);
      expect(response.body.message).toMatch(/sacaría .* ítems/);
      expect(
        await prisma.menuItem.count({
          where: { tenantId: tenant.id, deletedAt: null, squareItemId: { not: null } },
        }),
      ).toBe(live);

      // Ningún ítem a la venta en el menú de Square.
      square.objects = before.filter((o) => o.type !== 'ITEM');
      await http()
        .post('/api/staff/square/sync')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);

      // El CLI con --force sí aplica (acá: el servicio con force) en dry-run.
      const forced = await app.get(SquareSyncService).sync({ dryRun: true, force: true });
      expect(forced.items.removed).toBe(live);
    } finally {
      square.objects = before;
    }
    expect((await sync()).changes).toBe(0);
  });

  it('trigger con el lock tomado no se pierde: corre cuando se suelta', async () => {
    const service = app.get(SquareSyncService);
    service.triggerRetryMs = 50;
    const fries = square.item('Fries').item_data!;
    fries.name = 'Fries Large';
    try {
      await app.get(BillingLockService).withTryLock(syncLockKey(tenant.id), async () => {
        service.trigger('test');
        await new Promise((resolve) => setTimeout(resolve, 150));
        // Mientras el lock está tomado no se aplicó nada.
        expect(item(await fetchMenu(), 'Fries').name).toBe('Fries');
      });
      await service.pending;
      expect(item(await fetchMenu(), 'Fries Large')).toBeTruthy();
    } finally {
      fries.name = 'Fries';
      await sync();
    }
  });

  it('más de una sucursal activa sin vincular → 409 pidiendo vínculo manual', async () => {
    await prisma.location.updateMany({
      where: { tenantId: tenant.id },
      data: { squareLocationId: null, isActive: true, acceptsOrders: true },
    });
    try {
      const response = await http()
        .post('/api/staff/square/sync')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);
      expect(response.body.message).toMatch(/sin vincular a Square: vincula a mano/);
      expect(
        await prisma.location.count({
          where: { tenantId: tenant.id, squareLocationId: { not: null } },
        }),
      ).toBe(0);
    } finally {
      await prisma.location.updateMany({
        where: { tenantId: tenant.id, id: tenant.locationId },
        data: { squareLocationId: FAKE_LOCATION_ID },
      });
      // Vuelve a cerrar las otras (quedaron activas recibiendo pedidos).
      expect((await sync()).location.othersClosed).toBe(2);
    }
  });

  it('panel con Square: GET staff/menu dice menuSource=square y crear ítem/categoría → 409', async () => {
    const menu = await http()
      .get('/api/staff/menu')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    const parsed = staffMenuSchema.parse(menu.body);
    expect(parsed.menuSource).toBe('square');

    const category = await http()
      .post('/api/staff/menu/categories')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Nueva', isActive: true })
      .expect(409);
    expect(category.body.code).toBe('SQUARE_MANAGED_MENU');
    const created = await http()
      .post('/api/staff/menu/items')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        categoryId: parsed.categories[0]!.id,
        name: 'Hecho en el panel',
        basePriceCents: 500,
      })
      .expect(409);
    expect(created.body.code).toBe('SQUARE_MANAGED_MENU');

    // Lo propio de Ventea se edita: ocultar una categoría.
    await http()
      .patch(`/api/staff/menu/categories/${parsed.categories[0]!.id}`)
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: false })
      .expect(204);
    await http()
      .patch(`/api/staff/menu/categories/${parsed.categories[0]!.id}`)
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ isActive: true })
      .expect(204);

    // Otra marca (sin Square) crea como siempre y no ve el aviso.
    const otherOwner = (await loginStaff(app, other)).accessToken;
    const otherMenu = await http()
      .get('/api/staff/menu')
      .set('X-Tenant-Slug', other.slug)
      .set('Authorization', `Bearer ${otherOwner}`)
      .expect(200);
    expect(staffMenuSchema.parse(otherMenu.body).menuSource).toBeNull();
    await http()
      .post('/api/staff/menu/categories')
      .set('X-Tenant-Slug', other.slug)
      .set('Authorization', `Bearer ${otherOwner}`)
      .send({ name: 'Nueva' })
      .expect(201);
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
