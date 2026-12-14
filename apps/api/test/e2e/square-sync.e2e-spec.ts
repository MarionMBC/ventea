import type { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import { publicMenuSchema, staffMenuSchema, type MenuItem, type PublicMenu } from '@ventea/shared';
import sharp from 'sharp';
import request from 'supertest';

import { BillingLockService } from '@/modules/billing/billing-lock.service';
import type { SquareImage } from '@/modules/square/square-catalog';
import type { SquareClient } from '@/modules/square/square.client';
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
  let extraLocationId: string;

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

  function staffMenu(token: string) {
    return http()
      .get('/api/staff/menu')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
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
    // Otra sucursal activa (vinculada a otra location): al vincular la de Square deja de vender.
    extraLocationId = (
      await prisma.location.create({
        data: {
          tenantId: tenant.id,
          name: 'Sucursal vieja',
          address: 'Calle 2',
          latitude: 1,
          longitude: 1,
          squareLocationId: 'L_OTRA',
        },
      })
    ).id;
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
      // Solo las categorías con ítems (TASK-040): 5 del menú elegido + "More".
      categories: { created: 6, updated: 0 },
      items: { created: 12, updated: 0, removed: stubItems },
      location: { linked: true, updated: true, created: false, othersClosed: 1 },
    });
    expect(result.modifierGroups.created).toBeGreaterThanOrEqual(8);

    const menu = await fetchMenu();
    expect(menu.currency).toBe('USD');
    expect(menu.categories.flatMap((c) => c.items)).toHaveLength(12);
    expect(menu.categories.map((c) => c.name)).toEqual([
      'Carolina Meals',
      'Tenders',
      'Wings',
      'Sides',
      'Carolina Bites',
      'More',
    ]);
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

  it('othersClosed solo al vincular: si el staff reabre otra sucursal, el sync no la cierra', async () => {
    const closed = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, id: extraLocationId },
    });
    expect(closed).toMatchObject({ isActive: true, acceptsOrders: false });
    await prisma.location.updateMany({
      where: { tenantId: tenant.id, id: extraLocationId },
      data: { acceptsOrders: true },
    });
    const result = await sync();
    expect(result.location.othersClosed).toBe(0);
    expect(result.changes).toBe(0);
    const reopened = await prisma.location.findFirstOrThrow({
      where: { tenantId: tenant.id, id: extraLocationId },
    });
    expect(reopened.acceptsOrders).toBe(true);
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
      where: { tenantId: tenant.id, name: 'Carolina Bites', deletedAt: null },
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
      expect((await fetchMenu()).categories.map((c) => c.name)).not.toContain('Carolina Bites');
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

  it('la foto del panel gana sobre la de Square (reemplazo, cambio, baja en Square y baja en el panel)', async () => {
    const png = (background: string) =>
      sharp({ create: { width: 300, height: 300, channels: 3, background } })
        .png()
        .toBuffer();
    const pngs = new Map([
      ['wings-a.png', await png('#2e7de2')],
      ['wings-b.png', await png('#e2b52e')],
    ]);
    const panelPng = await png('#2ee27d');
    let downloads = 0;
    const originalFetch = square.fetchImage.bind(square);
    const image: SquareImage = { type: 'IMAGE', id: 'IMG_WINGS', image_data: {} };
    const setSquareImage = (file: string) => {
      image.image_data = {
        url: `https://items-images-production.s3.us-west-2.amazonaws.com/files/${file}`,
      };
    };
    square.fetchImage = () => {
      downloads += 1;
      const file = image.image_data!.url!.split('/').pop()!;
      return Promise.resolve({ buffer: pngs.get(file)!, contentType: 'image/png' });
    };
    setSquareImage('wings-a.png');
    square.objects.push(image);
    const wings = square.item('Wings').item_data!;
    wings.image_ids = ['IMG_WINGS'];
    const wingsId = item(await fetchMenu(), 'Wings').id;
    const stored = () =>
      prisma.menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, id: wingsId } });
    const assetExists = async (ref: string | null) =>
      (await prisma.mediaAsset.count({
        where: { tenantId: tenant.id, hash: ref!.split('/').pop()!.replace('.webp', '') },
      })) === 1;
    const patchImage = (imageUrl: string | null) =>
      http()
        .patch(`/api/staff/menu/items/${wingsId}`)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ imageUrl })
        .expect(204);
    try {
      expect((await sync()).images.imported).toBe(1);
      const squarePhoto = (await stored()).imageUrl;
      expect(squarePhoto).not.toBeNull();

      // Guardar el ítem reenviando la misma foto de Square no la adopta como del panel.
      await patchImage(squarePhoto);
      expect(await stored()).toMatchObject({ imageUrl: squarePhoto, imageFromPanel: false });

      // El panel reemplaza la foto de Square.
      const upload = await http()
        .post('/api/staff/media')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .attach('file', panelPng, { filename: 'wings.png', contentType: 'image/png' })
        .expect(201);
      await patchImage((upload.body as { url: string }).url);
      const panelPhoto = (await stored()).imageUrl;
      expect(await stored()).toMatchObject({ imageFromPanel: true });
      expect(panelPhoto).not.toBe(squarePhoto);

      // (a) Square conserva su foto: el sync no toca la del panel ni la libera.
      expect((await sync()).changes).toBe(0);
      expect((await stored()).imageUrl).toBe(panelPhoto);
      expect(await assetExists(panelPhoto)).toBe(true);

      // (b) Square cambia su foto: sigue la del panel (ni se descarga la nueva).
      setSquareImage('wings-b.png');
      expect((await sync()).items.updated).toBe(1); // solo el seguimiento de la URL de Square
      expect(await stored()).toMatchObject({
        imageUrl: panelPhoto,
        squareImageUrl: image.image_data!.url,
      });
      expect(downloads).toBe(1);
      expect((await sync()).changes).toBe(0);

      // (d) Square quita la suya: la del panel se conserva.
      wings.image_ids = [];
      await sync();
      expect((await stored()).imageUrl).toBe(panelPhoto);
      expect(await assetExists(panelPhoto)).toBe(true);

      // (c) El panel quita su foto: el próximo sync trae la de Square.
      wings.image_ids = ['IMG_WINGS'];
      await patchImage(null);
      expect(await stored()).toMatchObject({ imageUrl: null, imageFromPanel: false });
      const back = await sync();
      expect(back.images.imported).toBe(1);
      const restored = await stored();
      expect(restored.imageUrl).not.toBeNull();
      expect(restored.imageUrl).not.toBe(panelPhoto);
      expect(restored.squareImageUrl).toBe(image.image_data!.url);
      expect((await sync()).changes).toBe(0);
    } finally {
      square.fetchImage = originalFetch;
      square.objects = square.objects.filter((o) => o !== image);
      delete wings.image_ids;
      await sync();
    }
  });

  it('el panel quita su foto mientras corre el sync: otra corrida trae la de Square', async () => {
    const png = (background: string) =>
      sharp({ create: { width: 240, height: 240, channels: 3, background } })
        .png()
        .toBuffer();
    const pngs = new Map([
      ['wings-race.png', await png('#e22e9b')],
      ['fries-race.png', await png('#9be22e')],
      ['panel-race.png', await png('#2e4ae2')],
    ]);
    const host = 'https://items-images-production.s3.us-west-2.amazonaws.com/race';
    const images: SquareImage[] = [
      { type: 'IMAGE', id: 'IMG_WINGS_RACE', image_data: { url: `${host}/wings-race.png` } },
      { type: 'IMAGE', id: 'IMG_FRIES_RACE', image_data: { url: `${host}/fries-race.png` } },
    ];
    const wingsId = item(await fetchMenu(), 'Wings').id;
    const patchWings = (imageUrl: string | null) =>
      http()
        .patch(`/api/staff/menu/items/${wingsId}`)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ imageUrl })
        .expect(204);
    const stored = () =>
      prisma.menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, id: wingsId } });
    const client: SquareClient = square;
    const originalFetch = square.fetchImage.bind(square);
    let onFries: (() => Promise<void>) | null = null;
    client.fetchImage = async (url: string) => {
      const file = url.split('/').pop()!;
      if (file === 'fries-race.png' && onFries) {
        const hook = onFries;
        onFries = null;
        await hook();
      }
      return { buffer: pngs.get(file)!, contentType: 'image/png' };
    };
    const wings = square.item('Wings').item_data!;
    const fries = square.item('Fries').item_data!;
    square.objects.push(...images);
    wings.image_ids = ['IMG_WINGS_RACE'];
    try {
      const upload = await http()
        .post('/api/staff/media')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .attach('file', pngs.get('panel-race.png')!, {
          filename: 'panel.png',
          contentType: 'image/png',
        })
        .expect(201);
      await patchWings((upload.body as { url: string }).url);
      await sync();
      expect(await stored()).toMatchObject({ imageFromPanel: true });

      // Mientras el sync descarga la foto de Fries, el staff quita la de Wings en el panel.
      fries.image_ids = ['IMG_FRIES_RACE'];
      onFries = () => patchWings(null).then(() => undefined);
      await sync();
      expect(onFries).toBeNull();
      // Ese sync no la importó (al leer era del panel); el trigger la trae enseguida.
      const deadline = Date.now() + 20_000;
      while ((await stored()).imageUrl === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(await stored()).toMatchObject({
        imageFromPanel: false,
        squareImageUrl: `${host}/wings-race.png`,
      });
      expect((await stored()).imageUrl).not.toBeNull();
    } finally {
      client.fetchImage = originalFetch;
      square.objects = square.objects.filter((o) => !images.includes(o as SquareImage));
      delete wings.image_ids;
      delete fries.image_ids;
    }
    await sync();
    expect((await sync()).changes).toBe(0);
  });

  it('freno de vaciado: 409 sin tocar nada, queda como aviso en el panel; force solo el dueño', async () => {
    const before = square.objects;
    const live = await prisma.menuItem.count({
      where: { tenantId: tenant.id, deletedAt: null, squareItemId: { not: null } },
    });
    const managerEmail = await createStaffMember(prisma, tenant, 'manager');
    const managerToken = await loginStaffAs(app, tenant, managerEmail);
    const post = (token: string, body?: object, query = '') => {
      const req = http()
        .post(`/api/staff/square/sync${query}`)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${token}`);
      return body ? req.send(body) : req;
    };
    try {
      // Más de la mitad de los ítems vinculados sale de Square.
      const names = (await fetchMenu()).categories.flatMap((c) => c.items).map((i) => i.name);
      for (const name of names.slice(0, Math.floor(live / 2) + 1)) square.removeItem(name);
      const response = await post(ownerToken).expect(409);
      expect(response.body.message).toMatch(/sacaría .* ítems/);
      expect(
        await prisma.menuItem.count({
          where: { tenantId: tenant.id, deletedAt: null, squareItemId: { not: null } },
        }),
      ).toBe(live);
      const panel = staffMenuSchema.parse((await staffMenu(ownerToken)).body);
      expect(panel.squareSyncError).toMatchObject({
        code: 'SYNC_GUARD_TOO_MANY_REMOVALS',
        params: { removed: Math.floor(live / 2) + 1, total: live },
      });

      // Ningún ítem a la venta en el menú de Square.
      square.objects = before.filter((o) => o.type !== 'ITEM');
      await post(ownerToken).expect(409);

      // Forzar: el encargado no puede; el dueño sí (acá en dry-run para no vaciar el menú).
      await post(managerToken, { force: true }, '?dryRun=true').expect(403);
      await post(ownerToken, { force: 'yes' }).expect(400);
      const forced = await post(ownerToken, { force: true }, '?dryRun=true').expect(200);
      expect((forced.body as SquareSyncResult).items.removed).toBe(live);
    } finally {
      square.objects = before;
    }
    expect((await sync()).changes).toBe(0);
    // Un sync bueno limpia el aviso.
    expect(staffMenuSchema.parse((await staffMenu(ownerToken)).body).squareSyncError).toBeNull();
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

  it('sync que falla después de importar imágenes libera solo los medios que creó', async () => {
    const png = (background: string) =>
      sharp({ create: { width: 200, height: 200, channels: 3, background } })
        .png()
        .toBuffer();
    const pngs = new Map([
      ['existing.png', await png('#7d2ee2')],
      ['new.png', await png('#2ee2d0')],
    ]);
    // Un medio idéntico ya está en la biblioteca (subido en el panel, sin usar): no se toca.
    const library = await http()
      .post('/api/staff/media')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', pngs.get('existing.png')!, {
        filename: 'existing.png',
        contentType: 'image/png',
      })
      .expect(201);
    const libraryHash = (library.body as { url: string }).url
      .split('/')
      .pop()!
      .replace('.webp', '');
    const originalFetch = square.fetchImage.bind(square);
    // Por la interfaz real (con la URL): el fake compartido no la recibe.
    const client: SquareClient = square;
    client.fetchImage = (url: string) =>
      Promise.resolve({ buffer: pngs.get(url.split('/').pop()!)!, contentType: 'image/png' });
    const host = 'https://items-images-production.s3.us-west-2.amazonaws.com/f';
    const images: SquareImage[] = [
      { type: 'IMAGE', id: 'IMG_FRIES_FAIL', image_data: { url: `${host}/existing.png` } },
      { type: 'IMAGE', id: 'IMG_C2_FAIL', image_data: { url: `${host}/new.png` } },
    ];
    square.objects.push(...images);
    const fries = square.item('Fries').item_data!;
    const carolina2 = square.item('Carolina 2').item_data!;
    fries.image_ids = ['IMG_FRIES_FAIL'];
    carolina2.image_ids = ['IMG_C2_FAIL'];
    const assets = () => prisma.mediaAsset.count({ where: { tenantId: tenant.id } });
    const before = await assets();
    // Falla dentro de la transacción (sucursal ambigua), después de importar las imágenes.
    const snapshot = await prisma.location.findMany({ where: { tenantId: tenant.id } });
    await prisma.location.updateMany({
      where: { tenantId: tenant.id },
      data: { squareLocationId: null, isActive: true, acceptsOrders: true },
    });
    try {
      await http()
        .post('/api/staff/square/sync')
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`)
        .expect(409);
      expect(await assets()).toBe(before);
      expect(
        await prisma.mediaAsset.count({ where: { tenantId: tenant.id, hash: libraryHash } }),
      ).toBe(1);
      expect(item(await fetchMenu(), 'Fries').imageUrl).toBeNull();
    } finally {
      for (const row of snapshot) {
        await prisma.location.updateMany({
          where: { tenantId: tenant.id, id: row.id },
          data: {
            squareLocationId: row.squareLocationId,
            isActive: row.isActive,
            acceptsOrders: row.acceptsOrders,
          },
        });
      }
      square.fetchImage = originalFetch;
      square.objects = square.objects.filter((o) => !images.includes(o as SquareImage));
      delete fries.image_ids;
      delete carolina2.image_ids;
      await prisma.mediaAsset.deleteMany({ where: { tenantId: tenant.id, hash: libraryHash } });
    }
    expect((await sync()).changes).toBe(0);
  });

  it('más de una sucursal activa sin vincular → 409 pidiendo vínculo manual', async () => {
    const snapshot = await prisma.location.findMany({ where: { tenantId: tenant.id } });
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
      for (const row of snapshot) {
        await prisma.location.updateMany({
          where: { tenantId: tenant.id, id: row.id },
          data: {
            squareLocationId: row.squareLocationId,
            isActive: row.isActive,
            acceptsOrders: row.acceptsOrders,
          },
        });
      }
    }
    expect((await sync()).changes).toBe(0);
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

  it('la foto subida en el panel se conserva si Square no tiene imagen', async () => {
    const png = await sharp({
      create: { width: 320, height: 240, channels: 3, background: '#1f1d1b' },
    })
      .png()
      .toBuffer();
    const upload = await http()
      .post('/api/staff/media')
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .attach('file', png, { filename: 'tenders.png', contentType: 'image/png' })
      .expect(201);
    const tenders = item(await fetchMenu(), 'Tenders');
    await http()
      .patch(`/api/staff/menu/items/${tenders.id}`)
      .set('X-Tenant-Slug', tenant.slug)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ imageUrl: (upload.body as { url: string }).url })
      .expect(204);
    const stored = () =>
      prisma.menuItem.findFirstOrThrow({ where: { tenantId: tenant.id, id: tenders.id } });
    const photo = (await stored()).imageUrl;
    expect(photo).toMatch(/^\/api\/media\//);

    expect((await sync()).changes).toBe(0);
    expect((await stored()).imageUrl).toBe(photo);
    const hash = photo!.split('/').pop()!.replace('.webp', '');
    expect(await prisma.mediaAsset.count({ where: { tenantId: tenant.id, hash } })).toBe(1);
  });

  it('lo que vino de Square: agotar, ordenar o borrar ítems y ordenar categorías → 409; grupos y opciones nuevos → 409', async () => {
    const parsed = staffMenuSchema.parse((await staffMenu(ownerToken)).body);
    const category = parsed.categories.find((c) => c.items.length > 1)!;
    const [first, second] = category.items;
    expect(first!.squareLinked).toBe(true);
    expect(category.squareLinked).toBe(true);
    const call = (method: 'patch' | 'post' | 'delete', path: string, body?: object) => {
      const req = http()
        [method](`/api/staff/menu${path}`)
        .set('X-Tenant-Slug', tenant.slug)
        .set('Authorization', `Bearer ${ownerToken}`);
      return body ? req.send(body) : req;
    };
    const conflicts = [
      await call('patch', `/items/${first!.id}/availability`, { isAvailable: false }),
      await call('delete', `/items/${first!.id}`),
      await call('patch', '/items/reorder', {
        items: [
          { id: first!.id, sortOrder: 1 },
          { id: second!.id, sortOrder: 0 },
        ],
      }),
      await call('patch', '/categories/reorder', {
        items: parsed.categories.map((c, index) => ({
          id: c.id,
          sortOrder: parsed.categories.length - index,
        })),
      }),
      await call('post', '/modifier-groups', { name: 'Del panel' }),
      await call('post', `/modifier-groups/${parsed.modifierGroups[0]!.id}/options`, {
        name: 'Del panel',
      }),
    ];
    for (const response of conflicts) {
      expect(response.status).toBe(409);
      expect(response.body.code).toBe('SQUARE_MANAGED_MENU');
    }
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
