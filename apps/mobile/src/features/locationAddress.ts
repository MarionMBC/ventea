/**
 * Address text safe to show to a customer. Tenants created before they filled in a branch
 * carry the creation placeholder ("Por definir" / "To be defined"): an address-looking line that
 * says nothing reads as a placeholder to store reviewers and to customers, so it is dropped.
 */
const PLACEHOLDERS = new Set(['por definir', 'to be defined', 'tbd', 'n/a', '-']);

export function displayAddress(address: string | null | undefined): string {
  const text = (address ?? '').trim();
  return PLACEHOLDERS.has(text.toLowerCase()) ? '' : text;
}
