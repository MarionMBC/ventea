import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { BillingLockService } from '@/modules/billing/billing-lock.service';
import { MediaService } from '@/modules/media/media.service';
import type { PrismaClientExtended, PrismaDb } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

import {
  normalizeCatalog,
  normalizeLocation,
  SquareCatalogError,
  type NormalizedLocation,
  type NormalizedMenu,
} from './square-catalog';
import { SQUARE_CLIENT, type SquareClient } from './square.client';
import { SquareSettings } from './square.settings';

/** Contadores de una entidad en una corrida. */
export interface EntityCounts {
  created: number;
  updated: number;
  /** Soft delete (categorías/ítems) o pasada a no disponible (opciones que salieron de Square). */
  removed: number;
}

export interface SquareSyncResult {
  dryRun: boolean;
  /** `false` = otra corrida tenía el lock: no se hizo nada. */
  ran: boolean;
  menuName: string | null;
  categories: EntityCounts;
  items: EntityCounts;
  modifierGroups: EntityCounts;
  modifierOptions: EntityCounts;
  location: { created: boolean; updated: boolean; linked: boolean; othersClosed: number };
  images: { imported: number; failed: number; pending: number };
  /** Total de cambios: 0 = Ventea ya reflejaba Square. */
  changes: number;
}

/** Imagen ya importada para un ítem: ruta de medio de Ventea + URL de Square de origen. */
interface ImportedImage {
  imageUrl: string;
  squareImageUrl: string;
}

const counts = (): EntityCounts => ({ created: 0, updated: 0, removed: 0 });
const total = (c: EntityCounts) => c.created + c.updated + c.removed;

/** El dry-run aplica todo en la transacción y la revierte con esto: conteos exactos sin escribir. */
class DryRunRollback extends Error {
  constructor(readonly result: SquareSyncResult) {
    super('dry-run');
  }
}

export function syncLockKey(tenantId: string): string {
  return `ventea:square:sync:${tenantId}`;
}

/**
 * Sincroniza Square → Ventea (TASK-037): categorías, ítems, tamaños, modificadores y la
 * sucursal de la location configurada. UPSERT por id de Square en UNA transacción: o queda el
 * menú nuevo entero, o el anterior intacto. Nunca borra filas ni cambia ids existentes: lo que
 * sale de Square queda con `deletedAt` (los pedidos viejos siguen apuntando a sus ítems).
 *
 * Idempotente: una segunda corrida sin cambios en Square no escribe nada (`changes: 0`).
 * Una corrida por marca a la vez (lock de sesión de Postgres, todas las réplicas).
 */
@Injectable()
export class SquareSyncService {
  private readonly logger = new Logger(SquareSyncService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    @Inject(SQUARE_CLIENT) private readonly square: SquareClient,
    private readonly settings: SquareSettings,
    private readonly media: MediaService,
    private readonly locks: BillingLockService,
  ) {}

  /** Último sync disparado en segundo plano (los tests lo esperan). */
  pending: Promise<void> = Promise.resolve();

  /**
   * Dispara un sync sin esperarlo (webhook `catalog.version.updated`, total distinto al cobrar).
   * Nunca lanza: el error queda en el log.
   */
  trigger(reason: string): void {
    this.pending = this.sync({ reason })
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          `Sync de Square [${reason}] falló: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }

  async sync(options: { dryRun?: boolean; reason?: string } = {}): Promise<SquareSyncResult> {
    if (!this.settings.enabled) {
      throw new SquareCatalogError('Square no está configurado (SQUARE_ACCESS_TOKEN)');
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { slug: this.settings.tenantSlug },
      select: { id: true, currency: true },
    });
    if (!tenant) throw new SquareCatalogError(`No existe la marca "${this.settings.tenantSlug}"`);

    const locked = await this.locks.withTryLock(syncLockKey(tenant.id), () =>
      this.run(tenant, options.dryRun ?? false),
    );
    if (!locked.acquired) {
      this.logger.log('Sync de Square en curso en otra réplica: se omite');
      return { ...emptyResult(options.dryRun ?? false), ran: false };
    }
    const result = locked.value;
    this.logger.log(
      `Sync de Square${result.dryRun ? ' (dry-run)' : ''}${options.reason ? ` [${options.reason}]` : ''}: ` +
        `${result.changes} cambios · categorías ${fmt(result.categories)} · ítems ${fmt(result.items)} · ` +
        `grupos ${fmt(result.modifierGroups)} · opciones ${fmt(result.modifierOptions)} · ` +
        `imágenes ${result.images.imported} (${result.images.failed} fallidas)`,
    );
    return result;
  }

  private async run(
    tenant: { id: string; currency: string },
    dryRun: boolean,
  ): Promise<SquareSyncResult> {
    const [objects, squareLocation] = await Promise.all([
      this.square.listCatalog(),
      this.square.retrieveLocation(this.settings.locationId),
    ]);
    const menu = normalizeCatalog(objects, this.settings.locationId, this.settings.menuName);
    const location = normalizeLocation(squareLocation, this.settings.locationId);
    if (location.currency && location.currency !== tenant.currency.trim()) {
      throw new SquareCatalogError(
        `La location de Square cobra en ${location.currency} y la marca está en ${tenant.currency}`,
      );
    }

    const result = emptyResult(dryRun);
    result.menuName = menu.menuName;
    const images = await this.importImages(tenant.id, menu, dryRun, result);

    let replacedImages: (string | null)[];
    try {
      replacedImages = await this.prisma.$transaction(
        async (tx) => {
          const replaced = await this.apply(tx, tenant.id, menu, location, images, result);
          result.changes =
            total(result.categories) +
            total(result.items) +
            total(result.modifierGroups) +
            total(result.modifierOptions) +
            (result.location.created || result.location.updated ? 1 : 0) +
            result.location.othersClosed;
          if (dryRun) throw new DryRunRollback(result);
          return replaced;
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      if (error instanceof DryRunRollback) return error.result;
      throw error;
    }
    // Después del commit: las fotos viejas que nadie usa se borran (como al editar desde el panel).
    await this.media.releaseUnused(tenant.id, replacedImages);
    return result;
  }

  /**
   * Descarga y pasa por el pipeline de medios (sharp → webp) solo las imágenes que cambiaron.
   * Fuera de la transacción: son llamadas de red. Una imagen que falla no corta el sync.
   */
  private async importImages(
    tenantId: string,
    menu: NormalizedMenu,
    dryRun: boolean,
    result: SquareSyncResult,
  ): Promise<Map<string, ImportedImage>> {
    const imported = new Map<string, ImportedImage>();
    const wanted = menu.items.filter((item) => item.imageUrl);
    if (wanted.length === 0) return imported;
    const current = await this.prisma.menuItem.findMany({
      where: { tenantId, squareItemId: { in: wanted.map((item) => item.squareItemId) } },
      select: { squareItemId: true, squareImageUrl: true },
    });
    const known = new Map(current.map((row) => [row.squareItemId, row.squareImageUrl]));
    for (const item of wanted) {
      const url = item.imageUrl!;
      if (known.get(item.squareItemId) === url) continue;
      if (dryRun) {
        result.images.pending += 1;
        continue;
      }
      try {
        const image = await this.square.fetchImage(url);
        const uploaded = await this.media.upload(
          tenantId,
          { buffer: image.buffer, size: image.buffer.length, mimetype: mimeOf(image) },
          '',
        );
        imported.set(item.squareItemId, { imageUrl: uploaded.url, squareImageUrl: url });
        result.images.imported += 1;
      } catch (error) {
        result.images.failed += 1;
        this.logger.warn(
          `Imagen de "${item.name}" no importada: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return imported;
  }

  /** Aplica el menú normalizado. Devuelve las imágenes reemplazadas (para liberarlas). */
  private async apply(
    tx: PrismaDb,
    tenantId: string,
    menu: NormalizedMenu,
    location: NormalizedLocation,
    images: Map<string, ImportedImage>,
    result: SquareSyncResult,
  ): Promise<(string | null)[]> {
    const now = new Date();

    // ── Categorías ──
    const categoryIds = new Map<string, string>();
    const existingCategories = await tx.menuCategory.findMany({ where: { tenantId } });
    const categoryBySquare = new Map(
      existingCategories.filter((c) => c.squareId).map((c) => [c.squareId!, c]),
    );
    for (const category of menu.categories) {
      const row = categoryBySquare.get(category.squareId);
      const data = {
        name: category.name,
        sortOrder: category.sortOrder,
        isActive: true,
        deletedAt: null,
      };
      if (!row) {
        const created = await tx.menuCategory.create({
          data: { tenantId, squareId: category.squareId, ...data },
          select: { id: true },
        });
        categoryIds.set(category.squareId, created.id);
        result.categories.created += 1;
        continue;
      }
      categoryIds.set(category.squareId, row.id);
      if (
        row.name !== data.name ||
        row.sortOrder !== data.sortOrder ||
        !row.isActive ||
        row.deletedAt !== null
      ) {
        await tx.menuCategory.updateMany({ where: { tenantId, id: row.id }, data });
        result.categories.updated += 1;
      }
    }
    const keptCategories = new Set(categoryIds.values());
    const goneCategories = existingCategories.filter(
      (c) => c.deletedAt === null && !keptCategories.has(c.id),
    );
    if (goneCategories.length) {
      await tx.menuCategory.updateMany({
        where: { tenantId, id: { in: goneCategories.map((c) => c.id) } },
        data: { deletedAt: now },
      });
      result.categories.removed += goneCategories.length;
    }

    // ── Grupos y opciones ──
    const groupIds = new Map<string, string>();
    const existingGroups = await tx.modifierGroup.findMany({
      where: { tenantId, squareId: { in: menu.groups.map((g) => g.squareId) } },
      include: { options: { where: { tenantId } } },
    });
    const groupBySquare = new Map(existingGroups.map((g) => [g.squareId!, g]));
    for (const group of menu.groups) {
      const groupData = {
        name: group.name,
        minSelect: group.minSelect,
        maxSelect: group.maxSelect,
      };
      let row = groupBySquare.get(group.squareId);
      if (!row) {
        const created = await tx.modifierGroup.create({
          data: { tenantId, squareId: group.squareId, ...groupData },
        });
        row = { ...created, options: [] };
        result.modifierGroups.created += 1;
      } else if (
        row.name !== groupData.name ||
        row.minSelect !== groupData.minSelect ||
        row.maxSelect !== groupData.maxSelect
      ) {
        await tx.modifierGroup.updateMany({ where: { tenantId, id: row.id }, data: groupData });
        result.modifierGroups.updated += 1;
      }
      groupIds.set(group.squareId, row.id);

      const optionBySquare = new Map(
        row.options.filter((o) => o.squareId).map((o) => [o.squareId!, o]),
      );
      const seen = new Set<string>();
      for (const option of group.options) {
        seen.add(option.squareId);
        const optionData = {
          name: option.name,
          priceDeltaCents: option.priceDeltaCents,
          isAvailable: option.isAvailable,
          sortOrder: option.sortOrder,
        };
        const current = optionBySquare.get(option.squareId);
        if (!current) {
          await tx.modifierOption.create({
            data: { tenantId, groupId: row.id, squareId: option.squareId, ...optionData },
          });
          result.modifierOptions.created += 1;
        } else if (
          current.name !== optionData.name ||
          current.priceDeltaCents !== optionData.priceDeltaCents ||
          current.isAvailable !== optionData.isAvailable ||
          current.sortOrder !== optionData.sortOrder
        ) {
          await tx.modifierOption.updateMany({
            where: { tenantId, id: current.id },
            data: optionData,
          });
          result.modifierOptions.updated += 1;
        }
      }
      // Opciones que salieron de Square: no disponibles (no se borran: hay pedidos que las nombran).
      const gone = row.options.filter(
        (o) => o.isAvailable && !(o.squareId && seen.has(o.squareId)),
      );
      if (gone.length) {
        await tx.modifierOption.updateMany({
          where: { tenantId, id: { in: gone.map((o) => o.id) } },
          data: { isAvailable: false },
        });
        result.modifierOptions.removed += gone.length;
      }
    }

    // ── Ítems ──
    const existingItems = await tx.menuItem.findMany({
      where: { tenantId },
      include: { modifierGroups: { orderBy: { sortOrder: 'asc' } } },
    });
    const itemBySquare = new Map(
      existingItems.filter((i) => i.squareItemId).map((i) => [i.squareItemId!, i]),
    );
    const keptItems = new Set<string>();
    const replacedImages: (string | null)[] = [];
    for (const item of menu.items) {
      const categoryId = categoryIds.get(item.categorySquareId)!;
      const desiredGroups = item.groupIds.map((id) => groupIds.get(id)!);
      const image = images.get(item.squareItemId);
      const data = {
        categoryId,
        name: item.name,
        description: item.description,
        basePriceCents: item.basePriceCents,
        isAvailable: item.isAvailable,
        sortOrder: item.sortOrder,
        squareVariationId: item.squareVariationId,
        deletedAt: null,
        ...(image ? { imageUrl: image.imageUrl, squareImageUrl: image.squareImageUrl } : {}),
      };
      const row = itemBySquare.get(item.squareItemId);
      if (!row) {
        const created = await tx.menuItem.create({
          data: {
            tenantId,
            squareItemId: item.squareItemId,
            ...data,
            modifierGroups: {
              create: desiredGroups.map((groupId, sortOrder) => ({ groupId, sortOrder })),
            },
          },
          select: { id: true },
        });
        keptItems.add(created.id);
        result.items.created += 1;
        continue;
      }
      keptItems.add(row.id);
      const currentGroups = row.modifierGroups.map((link) => link.groupId);
      const linksChanged =
        currentGroups.length !== desiredGroups.length ||
        currentGroups.some((id, index) => id !== desiredGroups[index]);
      // Precio tachado: solo si sigue siendo mayor que el precio de Square.
      const staleCompareAt =
        row.compareAtPriceCents !== null && row.compareAtPriceCents <= item.basePriceCents;
      const changed =
        linksChanged ||
        staleCompareAt ||
        row.categoryId !== data.categoryId ||
        row.name !== data.name ||
        row.description !== data.description ||
        row.basePriceCents !== data.basePriceCents ||
        row.isAvailable !== data.isAvailable ||
        row.sortOrder !== data.sortOrder ||
        row.squareVariationId !== data.squareVariationId ||
        row.deletedAt !== null ||
        (image !== undefined && row.imageUrl !== image.imageUrl);
      if (!changed) continue;
      await tx.menuItem.updateMany({
        where: { tenantId, id: row.id },
        data: { ...data, ...(staleCompareAt ? { compareAtPriceCents: null } : {}) },
      });
      if (linksChanged) {
        await tx.menuItemModifierGroup.deleteMany({ where: { menuItemId: row.id } });
        await tx.menuItemModifierGroup.createMany({
          data: desiredGroups.map((groupId, sortOrder) => ({
            menuItemId: row.id,
            groupId,
            sortOrder,
          })),
        });
      }
      if (image && row.imageUrl !== image.imageUrl) replacedImages.push(row.imageUrl);
      result.items.updated += 1;
    }
    // Lo que no vino de Square (incluido el menú cargado a mano antes de la integración) sale del menú.
    const goneItems = existingItems.filter((i) => i.deletedAt === null && !keptItems.has(i.id));
    if (goneItems.length) {
      await tx.menuItem.updateMany({
        where: { tenantId, id: { in: goneItems.map((i) => i.id) } },
        data: { deletedAt: now },
      });
      result.items.removed += goneItems.length;
    }

    await this.applyLocation(tx, tenantId, location, result);
    return replacedImages;
  }

  /**
   * La location de Square es LA sucursal que recibe pedidos: se vincula (la única activa sin
   * vínculo) o se crea. Las demás activas dejan de recibir pedidos (reversible; no se borran).
   */
  private async applyLocation(
    tx: PrismaDb,
    tenantId: string,
    location: NormalizedLocation,
    result: SquareSyncResult,
  ): Promise<void> {
    const locations = await tx.location.findMany({ where: { tenantId } });
    let row = locations.find((l) => l.squareLocationId === location.squareLocationId);
    if (!row) {
      const unlinked = locations.filter((l) => l.isActive && !l.squareLocationId);
      if (unlinked.length === 1) {
        row = unlinked[0];
        result.location.linked = true;
      }
    }
    const data = {
      squareLocationId: location.squareLocationId,
      name: location.name,
      address: location.address || row?.address || '',
      phone: location.phone,
      openingHours: (location.openingHours ?? undefined) as Prisma.InputJsonValue | undefined,
      isActive: true,
      acceptsOrders: true,
      ...(location.latitude !== null && location.longitude !== null
        ? { latitude: location.latitude, longitude: location.longitude }
        : {}),
    };
    let squareRowId: string;
    if (!row) {
      const created = await tx.location.create({
        data: {
          tenantId,
          latitude: 0,
          longitude: 0,
          ...data,
          openingHours: location.openingHours ?? undefined,
        },
        select: { id: true },
      });
      squareRowId = created.id;
      result.location.created = true;
    } else {
      squareRowId = row.id;
      const hoursChanged =
        location.openingHours !== null &&
        JSON.stringify(row.openingHours) !== JSON.stringify(location.openingHours);
      if (
        result.location.linked ||
        hoursChanged ||
        row.name !== data.name ||
        row.address !== data.address ||
        row.phone !== data.phone ||
        !row.isActive ||
        !row.acceptsOrders ||
        (data.latitude !== undefined &&
          (row.latitude !== data.latitude || row.longitude !== data.longitude))
      ) {
        await tx.location.updateMany({ where: { tenantId, id: row.id }, data });
        result.location.updated = true;
      }
    }
    const others = locations.filter((l) => l.id !== squareRowId && l.isActive && l.acceptsOrders);
    if (others.length) {
      await tx.location.updateMany({
        where: { tenantId, id: { in: others.map((l) => l.id) } },
        data: { acceptsOrders: false },
      });
      result.location.othersClosed = others.length;
    }
  }
}

function emptyResult(dryRun: boolean): SquareSyncResult {
  return {
    dryRun,
    ran: true,
    menuName: null,
    categories: counts(),
    items: counts(),
    modifierGroups: counts(),
    modifierOptions: counts(),
    location: { created: false, updated: false, linked: false, othersClosed: 0 },
    images: { imported: 0, failed: 0, pending: 0 },
    changes: 0,
  };
}

function fmt(c: EntityCounts): string {
  return `+${c.created} ~${c.updated} -${c.removed}`;
}

/** El pipeline de medios valida por magic number; el tipo declarado solo filtra lo obvio. */
function mimeOf(image: { buffer: Buffer; contentType: string }): string {
  const declared = image.contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (declared === 'image/jpg') return 'image/jpeg';
  return declared;
}
