/**
 * Sincroniza el catálogo y la sucursal de Square en Ventea (TASK-037).
 *
 *   node apps/api/dist/scripts/square-sync.js --tenant carolina-hot-chicken [--dry-run] [--force]
 *
 * Lee la config de Square del entorno (`SQUARE_ACCESS_TOKEN`, `SQUARE_ENV`,
 * `SQUARE_LOCATION_ID`, `SQUARE_MENU_NAME`, `SQUARE_MENU_ONLY`) y `DATABASE_URL`. `--tenant` tiene que coincidir
 * con `SQUARE_TENANT_SLUG` (o `TENANT_SLUG`): una instalación sincroniza una sola marca.
 *
 * `--dry-run` aplica todo en una transacción y la revierte: imprime exactamente qué cambiaría
 * sin escribir nada (ni descargar imágenes). Contra Square solo hace lecturas.
 *
 * `--force` salta el freno de vaciado: por defecto el sync se niega si el menú de Square llega
 * sin ítems o si sacaría más de la mitad de los ítems ya vinculados (probable error en Square).
 */
import { parseArgs } from 'node:util';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../app.module';
import { RedactingLogger } from '../common/logging/redacting-logger';
import { SquareSettings } from '../modules/square/square.settings';
import { SquareSyncService, type EntityCounts } from '../modules/square/square-sync.service';

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const fmt = (c: EntityCounts) =>
  `+${c.created} nuevos · ~${c.updated} cambiados · -${c.removed} quitados`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      tenant: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
    },
  });
  if (!values.tenant) fail('Uso: square-sync --tenant <slug> [--dry-run] [--force]');

  // Una corrida y listo: este proceso no programa schedulers (sync, cobro, correo, pagos).
  process.env.SQUARE_SYNC_INTERVAL_MIN = '0';
  process.env.BILLING_SCHEDULER_ENABLED = 'false';
  process.env.MAIL_SCHEDULER_ENABLED = 'false';
  process.env.SQUARE_PAYMENT_EXPIRY_ENABLED = 'false';

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: new RedactingLogger(),
  });
  try {
    const settings = app.get(SquareSettings);
    if (!settings.enabled)
      fail('Square no está configurado (SQUARE_ACCESS_TOKEN, SQUARE_LOCATION_ID)');
    if (settings.tenantSlug !== values.tenant) {
      fail(`Esta instalación sincroniza "${settings.tenantSlug}", no "${values.tenant}"`);
    }
    const result = await app.get(SquareSyncService).sync({
      dryRun: values['dry-run'],
      force: values.force,
      reason: 'cli',
    });
    /* eslint-disable no-console -- salida del script de operación */
    console.log(
      `✓ Square (${settings.env}) → ${values.tenant}${result.dryRun ? ' [dry-run: nada se escribió]' : ''}`,
    );
    console.log(`  menú: ${result.menuName ?? '(sin menú)'}`);
    console.log(`  categorías: ${fmt(result.categories)}`);
    console.log(`  ítems:      ${fmt(result.items)}`);
    console.log(`  grupos:     ${fmt(result.modifierGroups)}`);
    console.log(`  opciones:   ${fmt(result.modifierOptions)}`);
    const loc = result.location;
    console.log(
      `  sucursal:   ${loc.created ? 'creada' : loc.linked ? 'vinculada' : loc.updated ? 'actualizada' : 'sin cambios'}` +
        (loc.othersClosed ? ` · ${loc.othersClosed} otras dejan de recibir pedidos` : ''),
    );
    console.log(
      `  imágenes:   ${result.images.imported} importadas · ${result.images.failed} fallidas` +
        (result.images.pending ? ` · ${result.images.pending} por importar` : ''),
    );
    console.log(`  total de cambios: ${result.changes}`);
    /* eslint-enable no-console */
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main();
