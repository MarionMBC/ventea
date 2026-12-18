import type { Customer } from '@ventea/shared';

/** Proyección pública del cliente. Lista blanca: `passwordHash` nunca sale de acá. */
export const CUSTOMER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  phone: true,
  isGuest: true,
  contactEmail: true,
} as const;

export function toCustomer(row: {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  isGuest: boolean;
  contactEmail: string | null;
}): Customer {
  return {
    id: row.id,
    // Invitado (TASK-047): su `email` es interno (`guest-…@guest.invalid`) y nunca sale; se
    // muestra el de contacto, que el CHECK de la migración garantiza (`?? ''` solo tipa).
    email: row.isGuest ? (row.contactEmail ?? '') : row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    phone: row.phone,
    isGuest: row.isGuest,
  };
}
