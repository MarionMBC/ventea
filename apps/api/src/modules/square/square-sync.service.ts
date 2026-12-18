import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { SquareSyncErrorCode } from '@ventea/shared';

import { BillingLockService, type LockResult } from '@/modules/billing/billing-lock.service';
import { MediaService } from '@/modules/media/media.service';
import { PlanLimitsService } from '@/modules/subscriptions/plan-limits.service';
import type { PrismaClientExtended, PrismaDb } from '@/prisma/prisma.client';
import { PRISMA } from '@/prisma/prisma.module';

import {
  normalizeCatalog,
  normalizeLocation,
  SquareCatalogError,
  type NormalizedLocation,
  type NormalizedMenu,
} from './square-catalog';
import { SquareApiError, SQUARE_CLIENT, type SquareClient } from './square.client';
import { SquareSettings } from './square.settings';
import { applyRewardsConfig, isRewardsItem, readRewardsConfig } from './square-rewards';
import { SquareSyncStatus } from './square-status';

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
  /**
   * Puntos de la app (TASK-048, TASK-052): con Square conectado los manda solo el ítem de
   * configuración. `enabled` = el programa quedó activo; `updated` = esta corrida cambió el
   * programa de puntos; `pending` = el ítem nunca se vio para la marca y el programa conserva su
   * configuración (salvaguarda de transición, TASK-052).
   */
  rewards: { enabled: boolean; updated: boolean; pending: boolean };
  /** Total de cambios: 0 = Ventea ya reflejaba Square. */
  changes: number;
}

/** Imagen ya importada para un ítem: ruta de medio de Ventea + URL de Square de origen. */
interface ImportedImage {
  imageUrl: string;
  squareImageUrl: string;
  /** Esta importación creó el medio (false: ya había uno idéntico en la biblioteca). */
  created: boolean;
}

/** Freno de vaciado: más de esta fracción de los ítems vinculados a Square saldría del menú. */
export const MAX_REMOVED_FRACTION = 0.5;
/** Trigger con el lock ocupado (otra corrida en curso): cada cuánto se reintenta y hasta cuándo. */
const TRIGGER_RETRY_MS = 5_000;
const TRIGGER_MAX_WAIT_MS = 2 * 60_000;

export interface SquareSyncOptions {
  dryRun?: boolean;
  reason?: string;
  /** Salta el freno de vaciado (0 ítems o bajas > 50 %): CLI `--force` o el dueño desde el panel. */
  force?: boolean;
}

/**
 * Texto de Square o de la red para el log, entre comillas y escapado: ni `\r\n`, ni controles (C0,
 * DEL, C1 como el CSI U+009B), ni los separadores U+2028/U+2029 inyectan líneas ni secuencias ANSI.
 */
export function logSafe(value: unknown): string {
  const raw = value instanceof Error ? value.message : String(value);
  return JSON.stringify(raw).replace(
    /[\u007f-\u009f\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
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
export class SquareSyncService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(SquareSyncService.name);
  /** El aviso de «ítem de puntos no existe» sale una vez por proceso; después, nivel debug. */
  private rewardsPendingWarned = false;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClientExtended,
    @Inject(SQUARE_CLIENT) private readonly square: SquareClient,
    private readonly settings: SquareSettings,
    private readonly media: MediaService,
    private readonly locks: BillingLockService,
    private readonly limits: PlanLimitsService,
    private readonly status: SquareSyncStatus,
  ) {}

  /** Último sync disparado en segundo plano (los tests lo esperan). */
  pending: Promise<void> = Promise.resolve();
  /** Espera entre reintentos de un trigger que encontró el lock tomado (los tests la acortan). */
  triggerRetryMs = TRIGGER_RETRY_MS;
  /** Cuánto se sigue reintentando un aviso con el lock tomado (los tests la acortan). */
  triggerMaxWaitMs = TRIGGER_MAX_WAIT_MS;
  /** Apagando: no se arrancan corridas nuevas ni se espera al lock. */
  private stopped = false;
  /** Espera en curso entre reintentos (se corta al apagar). */
  private wait?: { timer: NodeJS.Timeout; resolve: () => void };
  /** Motivo del trigger pendiente: llegó un aviso que la corrida en curso no vio. */
  private queued: string | null = null;
  private draining = false;

  /**
   * Dispara un sync sin esperarlo (webhook `catalog.version.updated`, total distinto al cobrar).
   * Nunca lanza: el error queda en el log. Si hay una corrida en curso (en este proceso o con el
   * lock en otra réplica) el aviso no se pierde: se corre otra vez cuando se suelta el lock.
   * Varios avisos seguidos se juntan en una sola corrida.
   */
  trigger(reason: string): void {
    if (this.stopped) return;
    this.queued = reason;
    if (this.draining) return;
    this.draining = true;
    this.pending = this.drain();
  }

  /** Al apagar: se descarta la cola y se corta la espera del reintento (no la corrida en curso). */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    this.queued = null;
    if (this.wait) {
      clearTimeout(this.wait.timer);
      this.wait.resolve();
    }
    await this.pending;
  }

  /**
   * Corre mientras haya avisos en cola. `draining` se apaga en el MISMO paso síncrono en que se
   * ve la cola vacía: un `trigger` que llegue después arranca otra vuelta, nunca queda colgado.
   * Con el lock tomado reintenta cada `triggerRetryMs` hasta `triggerMaxWaitMs`.
   */
  private async drain(): Promise<void> {
    let waitingSince: number | null = null;
    for (;;) {
      const reason = this.queued;
      if (reason === null || this.stopped) {
        this.queued = null;
        this.draining = false;
        return;
      }
      this.queued = null;
      try {
        const result = await this.sync({ reason });
        if (result.ran) {
          waitingSince = null;
          continue;
        }
        // Lock tomado por otra corrida: se reintenta cuando la suelte (con tope de tiempo).
        waitingSince ??= Date.now();
        if (Date.now() - waitingSince >= this.triggerMaxWaitMs) {
          this.logger.warn(`Sync de Square [${reason}] descartado: el lock siguió tomado`);
          waitingSince = null;
          continue;
        }
        this.queued ??= reason;
        await this.sleep(this.triggerRetryMs);
      } catch (error) {
        // Falló de verdad (no por el lock): el próximo aviso arranca con la espera de cero.
        waitingSince = null;
        this.logger.error(`Sync de Square [${reason}] falló: ${logSafe(error)}`);
      }
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.wait = undefined;
        resolve();
      }, ms);
      timer.unref();
      this.wait = { timer, resolve };
    });
  }

  async sync(options: SquareSyncOptions = {}): Promise<SquareSyncResult> {
    const dryRun = options.dryRun ?? false;
    let locked: LockResult<SquareSyncResult>;
    try {
      if (!this.settings.enabled) {
        throw new SquareCatalogError('Square no está configurado (SQUARE_ACCESS_TOKEN)');
      }
      const tenant = await this.prisma.tenant.findUnique({
        where: { slug: this.settings.tenantSlug },
        select: { id: true, currency: true },
      });
      if (!tenant) {
        throw new SquareCatalogError(`No existe la marca "${this.settings.tenantSlug}"`);
      }
      locked = await this.locks.withTryLock(syncLockKey(tenant.id), () =>
        this.run(tenant, dryRun, options.force ?? false),
      );
    } catch (error) {
      // El panel muestra el último sync real que no se aplicó (el dry-run no cuenta), también si
      // falló antes del lock (Square sin configurar, marca inexistente).
      if (!dryRun) this.status.failed(statusOf(error));
      throw error;
    }
    if (!locked.acquired) {
      this.logger.log('Sync de Square en curso en otra réplica: se omite');
      return { ...emptyResult(options.dryRun ?? false), ran: false };
    }
    const result = locked.value;
    if (!result.dryRun) this.status.succeeded();
    this.logger.log(
      `Sync de Square${result.dryRun ? ' (dry-run)' : ''}${options.reason ? ` [${options.reason}]` : ''}: ` +
        `${result.changes} cambios · categorías ${fmt(result.categories)} · ítems ${fmt(result.items)} · ` +
        `grupos ${fmt(result.modifierGroups)} · opciones ${fmt(result.modifierOptions)} · ` +
        `imágenes ${result.images.imported} (${result.images.failed} fallidas) · ` +
        `puntos ${rewardsSummary(result.rewards, this.settings.rewardsItemName)}`,
    );
    return result;
  }

  private async run(
    tenant: { id: string; currency: string },
    dryRun: boolean,
    force: boolean,
  ): Promise<SquareSyncResult> {
    const [catalog, squareLocation] = await Promise.all([
      this.square.listCatalog(),
      this.square.retrieveLocation(this.settings.locationId),
    ]);
    // TASK-048: el ítem de configuración de puntos se lee aparte y nunca entra al menú.
    const rewardsConfig = readRewardsConfig(
      catalog,
      this.settings.rewardsItemName,
      this.settings.locationId,
    );
    const objects = catalog.filter((o) => !isRewardsItem(o, this.settings.rewardsItemName));
    const linkedCategories = await this.prisma.menuCategory.findMany({
      where: { tenantId: tenant.id, deletedAt: null, squareId: { not: null } },
      select: { squareId: true },
    });
    const menu = normalizeCatalog(
      objects,
      this.settings.locationId,
      this.settings.menuName,
      new Set(linkedCategories.map((c) => c.squareId!)),
      this.settings.menuOnly,
    );
    const location = normalizeLocation(squareLocation, this.settings.locationId);
    if (location.currency && location.currency !== tenant.currency.trim()) {
      throw new SquareCatalogError(
        `La location de Square cobra en ${location.currency} y la marca está en ${tenant.currency}`,
        'SQUARE_CURRENCY_MISMATCH',
        { square: location.currency, brand: tenant.currency.trim() },
      );
    }

    if (!force) await this.assertNotEmptying(tenant.id, menu);

    const result = emptyResult(dryRun);
    result.menuName = menu.menuName;
    const panelPhotos = new Set<string>();
    const images = await this.importImages(tenant.id, menu, dryRun, result, panelPhotos);

    let replacedImages: (string | null)[];
    let rewardChanges: string[] = [];
    try {
      replacedImages = await this.prisma.$transaction(
        async (tx) => {
          const replaced = await this.apply(tx, tenant.id, menu, location, images, result);
          const applied = await applyRewardsConfig(tx, tenant.id, rewardsConfig);
          result.rewards = {
            enabled: applied.enabled,
            updated: applied.updated,
            pending: applied.pending,
          };
          rewardChanges = applied.changes;
          result.changes =
            (result.rewards.updated ? 1 : 0) +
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
      // Nada se aplicó: los medios que creó esta importación no los usa nadie.
      await this.media.releaseUnused(
        tenant.id,
        [...images.values()].filter((image) => image.created).map((image) => image.imageUrl),
      );
      throw error;
    }
    // TASK-052: sin el ítem todavía, el programa sigue como estaba (no se apaga a nadie).
    if (result.rewards.pending) {
      const message = `Puntos de la marca ${tenant.id}: «${this.settings.rewardsItemName}» no existe en Square: el programa conserva su configuración actual`;
      if (this.rewardsPendingWarned) this.logger.debug(message);
      else this.logger.warn(message);
      this.rewardsPendingWarned = true;
    }
    // TASK-048: quien edita el catálogo de Square fija los puntos; cada cambio queda en el log.
    for (const [field, reason] of Object.entries(rewardsConfig?.ignored ?? {})) {
      this.logger.warn(
        `Puntos de la marca ${tenant.id}: variación de «${this.settings.rewardsItemName}» para ${field} ignorada (${reason}); se conserva el valor`,
      );
    }
    if (rewardChanges.length > 0) {
      this.logger.log(
        `Puntos de la marca ${tenant.id} cambiados desde Square: ${rewardChanges.join(', ')}`,
      );
    }
    // Después del commit: las fotos viejas que nadie usa se borran (como al editar desde el panel).
    await this.media.releaseUnused(tenant.id, replacedImages);
    // El staff quitó la foto del panel mientras corría este sync (no se importó la de Square
    // porque todavía era del panel): otra corrida la trae ya, sin esperar al intervalo.
    if (!dryRun && panelPhotos.size > 0) {
      const missing = await this.prisma.menuItem.count({
        where: {
          tenantId: tenant.id,
          squareItemId: { in: [...panelPhotos] },
          imageFromPanel: false,
          imageUrl: null,
          deletedAt: null,
        },
      });
      if (missing > 0) this.trigger('foto del panel quitada durante el sync');
    }
    return result;
  }

  /**
   * Freno de vaciado: un catálogo que llega vacío o que sacaría más de la mitad de los ítems ya
   * vinculados a Square es más probable un error (menú renombrado, location equivocada, Square
   * a medio editar) que un cambio real. Se aborta sin tocar nada; lo saltan el CLI (`--force`) y el
   * dueño desde el panel (`force: true`).
   * El menú cargado a mano antes de la integración (sin `squareItemId`) no cuenta.
   */
  private async assertNotEmptying(tenantId: string, menu: NormalizedMenu): Promise<void> {
    if (menu.items.length === 0) {
      throw new SquareCatalogError(
        `El menú "${menu.menuName ?? ''}" de Square no tiene ítems a la venta: no se sincroniza ` +
          '(revisa Square, o fuérzalo: el dueño desde el panel o el CLI con --force)',
        'SYNC_GUARD_EMPTY_MENU',
      );
    }
    const linked = await this.prisma.menuItem.findMany({
      where: { tenantId, deletedAt: null, squareItemId: { not: null } },
      select: { squareItemId: true },
    });
    if (linked.length === 0) return;
    const incoming = new Set(menu.items.map((item) => item.squareItemId));
    const removed = linked.filter((row) => !incoming.has(row.squareItemId!)).length;
    if (removed / linked.length > MAX_REMOVED_FRACTION) {
      throw new SquareCatalogError(
        `El sync sacaría ${removed} de ${linked.length} ítems del menú: no se sincroniza ` +
          '(revisa Square, o fuérzalo: el dueño desde el panel o el CLI con --force)',
        'SYNC_GUARD_TOO_MANY_REMOVALS',
        { removed, total: linked.length },
      );
    }
  }

  /**
   * Descarga y pasa por el pipeline de medios (sharp → webp) solo las imágenes que cambiaron, o
   * las que faltan (el staff quitó la foto del panel). Nunca para un ítem con foto del panel
   * (`imageFromPanel`): esa gana. Fuera de la transacción: son llamadas de red. Una imagen que
   * falla no corta el sync.
   */
  private async importImages(
    tenantId: string,
    menu: NormalizedMenu,
    dryRun: boolean,
    result: SquareSyncResult,
    /** Salida: ítems con foto de Square que no se importó porque el panel tenía la suya. */
    panelPhotos: Set<string>,
  ): Promise<Map<string, ImportedImage>> {
    const imported = new Map<string, ImportedImage>();
    const wanted = menu.items.filter((item) => item.imageUrl);
    if (wanted.length === 0) return imported;
    const current = await this.prisma.menuItem.findMany({
      where: { tenantId, squareItemId: { in: wanted.map((item) => item.squareItemId) } },
      select: { squareItemId: true, squareImageUrl: true, imageUrl: true, imageFromPanel: true },
    });
    const known = new Map(current.map((row) => [row.squareItemId, row]));
    for (const item of wanted) {
      const url = item.imageUrl!;
      const row = known.get(item.squareItemId);
      if (row?.imageFromPanel) {
        panelPhotos.add(item.squareItemId);
        continue;
      }
      if (row && row.squareImageUrl === url && row.imageUrl !== null) continue;
      if (dryRun) {
        result.images.pending += 1;
        continue;
      }
      try {
        const image = await this.square.fetchImage(url);
        const uploaded = await this.media.uploadTracked(
          tenantId,
          { buffer: image.buffer, size: image.buffer.length, mimetype: mimeOf(image) },
          '',
        );
        imported.set(item.squareItemId, {
          imageUrl: uploaded.result.url,
          squareImageUrl: url,
          created: uploaded.created,
        });
        result.images.imported += 1;
      } catch (error) {
        result.images.failed += 1;
        // Nombre y error vienen de Square/la red: escapados para que no inyecten líneas en el log.
        this.logger.warn(`Imagen de ${logSafe(item.name)} no importada: ${logSafe(error)}`);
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
      // `isActive` es del staff (categoría ocultada en el panel): solo se fija al crearla.
      const data = {
        name: category.name,
        sortOrder: category.sortOrder,
        deletedAt: null,
      };
      if (!row) {
        const created = await tx.menuCategory.create({
          data: { tenantId, squareId: category.squareId, isActive: true, ...data },
          select: { id: true },
        });
        categoryIds.set(category.squareId, created.id);
        result.categories.created += 1;
        continue;
      }
      categoryIds.set(category.squareId, row.id);
      if (row.name !== data.name || row.sortOrder !== data.sortOrder || row.deletedAt !== null) {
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
    // Lock de medios ANTES de leer los ítems (el mismo que toma el panel al cambiar una foto):
    // una foto subida en el panel durante el sync espera al commit y no se pisa.
    await this.media.lock(tx, tenantId);
    const ownedImages = await this.resolveImages(tx, tenantId, images, result);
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
      const image = ownedImages.get(item.squareItemId);
      const row = itemBySquare.get(item.squareItemId);
      // La foto del panel gana: el sync no toca `imageUrl`, solo sigue la URL de Square.
      const fromPanel = !!row?.imageFromPanel;
      const newImage = fromPanel ? undefined : image;
      // Square quitó SU foto: se quita también acá (y se libera después del commit).
      const clearImage =
        !fromPanel && item.imageUrl === null && !!row && row.squareImageUrl !== null;
      const trackSquare = fromPanel && row.squareImageUrl !== item.imageUrl;
      const imageData = newImage
        ? { imageUrl: newImage.imageUrl, squareImageUrl: newImage.squareImageUrl }
        : clearImage
          ? { imageUrl: null, squareImageUrl: null }
          : trackSquare
            ? { squareImageUrl: item.imageUrl }
            : null;
      // Importada pero no aplicada (el panel tiene su foto): se libera después del commit.
      if (image?.created && !newImage) replacedImages.push(image.imageUrl);
      const data = {
        categoryId,
        name: item.name,
        description: item.description,
        basePriceCents: item.basePriceCents,
        isAvailable: item.isAvailable,
        sortOrder: item.sortOrder,
        squareVariationId: item.squareVariationId,
        deletedAt: null,
      };
      if (!row) {
        const created = await tx.menuItem.create({
          data: {
            tenantId,
            squareItemId: item.squareItemId,
            ...data,
            ...imageData,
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
      const contentChanged =
        linksChanged ||
        staleCompareAt ||
        row.categoryId !== data.categoryId ||
        row.name !== data.name ||
        row.description !== data.description ||
        row.basePriceCents !== data.basePriceCents ||
        row.isAvailable !== data.isAvailable ||
        row.sortOrder !== data.sortOrder ||
        row.squareVariationId !== data.squareVariationId ||
        row.deletedAt !== null;
      const imageChanged =
        clearImage || trackSquare || (newImage !== undefined && row.imageUrl !== newImage.imageUrl);
      if (!contentChanged && !imageChanged) continue;
      if (contentChanged) {
        await tx.menuItem.updateMany({
          where: { tenantId, id: row.id },
          data: { ...data, ...(staleCompareAt ? { compareAtPriceCents: null } : {}) },
        });
      }
      // La foto solo se escribe si sigue siendo de quien era al leer (nunca pisa una del panel).
      const imageWritten =
        imageChanged &&
        (
          await tx.menuItem.updateMany({
            where: { tenantId, id: row.id, imageFromPanel: row.imageFromPanel },
            data: imageData!,
          })
        ).count === 1;
      if (imageChanged && !imageWritten && newImage?.created) {
        replacedImages.push(newImage.imageUrl);
      }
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
      // Solo se libera una foto que vino de Square; nunca una del panel ni una de antes.
      const replacedOrCleared =
        (newImage !== undefined && row.imageUrl !== newImage.imageUrl) || clearImage;
      if (imageWritten && replacedOrCleared && row.squareImageUrl !== null && !row.imageFromPanel) {
        replacedImages.push(row.imageUrl);
      }
      if (contentChanged || imageWritten) result.items.updated += 1;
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
   * Las imágenes recién subidas se vuelven a validar DENTRO de la transacción con el lock de
   * medios de la marca (como el panel al guardar una foto): un borrado concurrente de la
   * biblioteca espera al commit y después ve la referencia. Si el medio ya no existe, el ítem
   * conserva su foto anterior y la imagen cuenta como fallida.
   */
  private async resolveImages(
    tx: PrismaDb,
    tenantId: string,
    images: Map<string, ImportedImage>,
    result: SquareSyncResult,
  ): Promise<Map<string, ImportedImage>> {
    const owned = new Map<string, ImportedImage>();
    for (const [squareItemId, image] of images) {
      try {
        const imageUrl = await this.media.resolveOwnedRef(tenantId, image.imageUrl, 'imageUrl', tx);
        owned.set(squareItemId, { ...image, imageUrl });
      } catch (error) {
        result.images.imported -= 1;
        result.images.failed += 1;
        this.logger.warn(`Imagen de Square ${logSafe(squareItemId)} descartada: ${logSafe(error)}`);
      }
    }
    return owned;
  }

  /**
   * La location de Square es LA sucursal que recibe pedidos: se vincula (la única activa sin
   * vínculo) o se crea (si no hay ninguna activa sin vincular, dentro del límite del plan). Con
   * más de una activa sin vincular no se adivina: hay que vincular a mano. Al vincular o crear,
   * las demás activas dejan de recibir pedidos (reversible; no se borran); después no se tocan.
   *
   * Square manda en el contenido (nombre, dirección, teléfono, horario, coordenadas). La pausa
   * del staff (`isActive`/`acceptsOrders`) se fija solo al crear o vincular y después no se pisa.
   */
  private async applyLocation(
    tx: PrismaDb,
    tenantId: string,
    location: NormalizedLocation,
    result: SquareSyncResult,
  ): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`locations:${tenantId}`}))`;
    const locations = await tx.location.findMany({ where: { tenantId } });
    let row = locations.find((l) => l.squareLocationId === location.squareLocationId);
    if (!row) {
      const unlinked = locations.filter((l) => l.isActive && !l.squareLocationId);
      if (unlinked.length > 1) {
        throw new SquareCatalogError(
          `Hay ${unlinked.length} branches activos sin vincular a Square: vincula a mano el que ` +
            `corresponde a la location ${location.squareLocationId} (ver docs/square-integration.md)`,
          'SQUARE_LOCATIONS_UNLINKED',
          { count: unlinked.length },
        );
      }
      if (unlinked.length === 1) {
        row = unlinked[0];
        result.location.linked = true;
      }
    }
    const hasCoordinates = location.latitude !== null && location.longitude !== null;
    const data = {
      squareLocationId: location.squareLocationId,
      name: location.name,
      address: location.address || row?.address || '',
      phone: location.phone,
      openingHours: (location.openingHours ?? undefined) as Prisma.InputJsonValue | undefined,
      ...(hasCoordinates ? { latitude: location.latitude!, longitude: location.longitude! } : {}),
    };
    let squareRowId: string;
    if (!row) {
      // Sin coordenadas no se puede crear: una sucursal en 0,0 rompe distancias y el mapa.
      if (!hasCoordinates) {
        throw new SquareCatalogError(
          `La location ${location.squareLocationId} de Square no tiene coordenadas: crea la ` +
            'branch en el panel y vincúlalo a mano (ver docs/square-integration.md)',
          'SQUARE_LOCATION_NO_COORDINATES',
        );
      }
      await this.limits.assertCanAddLocation(tenantId, tx);
      const created = await tx.location.create({
        data: {
          tenantId,
          ...data,
          latitude: location.latitude!,
          longitude: location.longitude!,
          isActive: true,
          acceptsOrders: true,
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
        (hasCoordinates &&
          (row.latitude !== location.latitude || row.longitude !== location.longitude))
      ) {
        await tx.location.updateMany({
          where: { tenantId, id: row.id },
          // Vincular la deja recibiendo pedidos (es LA sucursal); después manda el staff.
          data: result.location.linked ? { ...data, isActive: true, acceptsOrders: true } : data,
        });
        result.location.updated = true;
      }
    }
    // Solo al vincular o crear: después, si el staff reabre otra sucursal, el sync no la cierra.
    const firstLink = result.location.linked || result.location.created;
    const others = firstLink
      ? locations.filter((l) => l.id !== squareRowId && l.isActive && l.acceptsOrders)
      : [];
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
    rewards: { enabled: false, updated: false, pending: false },
    changes: 0,
  };
}

/** Motivo para el panel (código + números); el texto lo pone el panel en su idioma. */
function statusOf(error: unknown): {
  code: SquareSyncErrorCode;
  params: Record<string, string | number>;
} {
  if (error instanceof SquareCatalogError) return { code: error.code, params: error.params };
  if (error instanceof SquareApiError) return { code: 'SQUARE_UNAVAILABLE', params: {} };
  // Límite del plan al crear la sucursal de Square.
  if (error instanceof ForbiddenException) return { code: 'PLAN_LIMIT', params: {} };
  return { code: 'SYNC_FAILED', params: {} };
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

/** Estado de los puntos para la línea del log del sync. */
function rewardsSummary(rewards: SquareSyncResult['rewards'], itemName: string): string {
  if (rewards.pending) {
    return `sin cambios (falta «${itemName}» en Square; ${rewards.enabled ? 'activos' : 'apagados'} como estaban)`;
  }
  return `${rewards.enabled ? 'activos' : 'apagados (sin ítem en Square)'}${rewards.updated ? ' (actualizados)' : ''}`;
}
