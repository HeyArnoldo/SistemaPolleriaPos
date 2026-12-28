import { isCashMethodName, normalizePaymentMethodName } from '@/hooks/use-payment-state';

export type PaymentMethodKind = 'cash' | 'wallet' | 'card' | 'other';

/** Groups a free-text method name so the picker can show a matching icon. */
export function getPaymentMethodKind(name: string): PaymentMethodKind {
  const normalized = normalizePaymentMethodName(name);
  if (isCashMethodName(name)) return 'cash';
  if (normalized.includes('yape') || normalized.includes('plin')) return 'wallet';
  // "targeta" is a misspelling already stored in at least one store.
  if (normalized.includes('tarjeta') || normalized.includes('targeta')) return 'card';
  return 'other';
}

/**
 * Evens out capitalization for display only ("TARJETAS" -> "Tarjetas").
 * The stored name never changes. Acronyms of up to 3 letters stay in capitals.
 */
export function getPaymentMethodLabel(name: string): string {
  const trimmed = name.trim();
  const isShouting = trimmed.length > 3 && trimmed === trimmed.toUpperCase();
  const base = isShouting ? trimmed.toLowerCase() : trimmed;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Index an arrow key moves to, wrapping at both ends. Null for any other key. */
export function getArrowTargetIndex(key: string, index: number, count: number): number | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (index - 1 + count) % count;
  return null;
}
