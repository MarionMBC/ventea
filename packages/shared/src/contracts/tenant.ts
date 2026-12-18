import { z } from 'zod';
import { ONLINE_PAYMENT_PROVIDER } from '../domain/enums.js';
import { orderCancellationSchema } from './order-settings.js';
import { rewardProgramSchema } from './rewards.js';
import { publicRewardSchema } from './rewards-admin.js';

/** Datos públicos de la marca: con esto la app se viste de la marca correcta. */
export const publicTenantSchema = z.object({
  slug: z.string(),
  name: z.string(),
  currency: z.string().length(3),
  branding: z.object({
    primaryColor: z.string(),
    secondaryColor: z.string(),
    /** Opcional (TASK-016): null si la marca no definió acento. */
    accentColor: z.string().nullable().optional(),
    /** URL absoluta (`https://<host>/api/media/…`) o null. */
    logoUrl: z.string().nullable(),
    /** Ícono cuadrado de la app (TASK-016), URL absoluta o null. */
    iconUrl: z.string().nullable().optional(),
    appDisplayName: z.string().nullable(),
  }),
  rewardProgram: rewardProgramSchema,
  /**
   * Si el cliente puede cancelar su pedido desde la app y en cuánto tiempo. Opcional: una API
   * anterior no lo manda (la app no ofrece cancelar).
   */
  orderCancellation: orderCancellationSchema.optional(),
  /**
   * Recompensas activas del catálogo (TASK-023), en orden. Opcional: una API anterior no lo
   * manda, y con el programa apagado viene vacío.
   */
  rewards: z.array(publicRewardSchema).optional(),
  /**
   * Cobro online de los pedidos de la app (TASK-038): `"square"` = se paga con Square al
   * pedir; null = se paga en el local. Opcional: una API anterior no lo manda.
   */
  onlinePayment: z.enum(ONLINE_PAYMENT_PROVIDER).nullable().optional(),
  /**
   * Inicio de sesión con Google / Apple habilitado para la marca (TASK-050). La app además necesita
   * los client IDs en su archivo de marca. Opcional: una API anterior no lo manda (sin botones).
   */
  socialLogin: z.object({ google: z.boolean(), apple: z.boolean() }).optional(),
});

export const openingHoursSchema = z.array(
  z.object({
    day: z.number().int().min(0).max(6),
    opens: z.string(),
    closes: z.string(),
  }),
);

export const locationSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  address: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  phone: z.string().nullable(),
  openingHours: openingHoursSchema.nullable(),
  /** Recibe pedidos (TASK-022). Opcional: una API anterior no lo manda (= sí recibe). */
  acceptsOrders: z.boolean().optional(),
});

export type PublicTenant = z.infer<typeof publicTenantSchema>;
export type OpeningHours = z.infer<typeof openingHoursSchema>;
export type Location = z.infer<typeof locationSchema>;
