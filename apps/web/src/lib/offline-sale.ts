import { isAxiosError } from 'axios';
import type { CartItem } from '@/hooks/use-cart';
import type { CreateSaleDTO, PaymentMethod, Sale } from '@/types/models';

/**
 * True when the request never got an answer (timeout, dropped connection, DNS).
 * The server may or may not have stored the sale, so it is only safe to retry
 * with the SAME sale number: /sales/sync skips numbers that already exist.
 */
export const isNetworkFailure = (error: unknown): boolean => isAxiosError(error) && !error.response;

interface LocalSaleInput {
  payload: CreateSaleDTO;
  items: CartItem[];
  paymentMethods: PaymentMethod[];
  customerName?: string;
  pointsToEarn?: number;
}

/** Builds the ticket data from the cart, for sales the server has not confirmed yet. */
export const buildLocalSale = ({
  payload,
  items,
  paymentMethods,
  customerName,
  pointsToEarn = 0,
}: LocalSaleInput): Sale => {
  const saleItems = items.map(({ product, quantity }) => ({
    productId: product.id,
    quantity,
    unitPrice: product.price,
    subtotal: product.price * quantity,
    product,
  }));
  const total = saleItems.reduce((sum, item) => sum + item.subtotal, 0);

  return {
    id: 0,
    saleNumber: payload.saleNumber,
    items: saleItems,
    payments: payload.payments.map((payment) => ({
      ...payment,
      paymentMethod: paymentMethods.find((method) => method.id === payment.paymentMethodId),
    })),
    notes: payload.notes,
    subtotal: total,
    totalAmount: total,
    createdAt: payload.createdAt ?? new Date().toISOString(),
    ...(customerName
      ? { carbopuntos: { customerName, pointsEarned: pointsToEarn, pending: true } }
      : {}),
  };
};

const itemsKey = (
  items: { productId: number; quantity: number; unitPrice: number | string }[],
): string =>
  items
    .map((item) => `${item.productId}:${item.quantity}:${Number(item.unitPrice).toFixed(2)}`)
    .sort()
    .join('|');

/** Tells a retry of this cart apart from another sale that took the same number. */
export const isSameSale = (sale: Sale, payload: CreateSaleDTO): boolean =>
  sale.saleNumber === payload.saleNumber &&
  itemsKey(
    sale.items.map((item) => ({ ...item, productId: item.product?.id ?? item.productId })),
  ) === itemsKey(payload.items);

export const chunk = <T>(list: T[], size: number): T[][] => {
  const batches: T[][] = [];
  for (let i = 0; i < list.length; i += size) batches.push(list.slice(i, i + size));
  return batches;
};
