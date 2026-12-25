import { describe, it, expect } from 'vitest';
import { AxiosError, type AxiosResponse } from 'axios';
import { buildLocalSale, chunk, isNetworkFailure, isSameSale } from '@/lib/offline-sale';
import { buildTicketHtml } from '@/lib/ticket';
import type { CartItem } from '@/hooks/use-cart';
import type { CreateSaleDTO, PaymentMethod, Sale } from '@/types/models';

const cart = [
  { product: { id: 7, name: '1/8 POLLO', price: 12 }, quantity: 2 },
  { product: { id: 9, name: 'GORDITA', price: 6 }, quantity: 1 },
] as unknown as CartItem[];

const paymentMethods = [{ id: 1, name: 'Efectivo' }] as unknown as PaymentMethod[];

const payload: CreateSaleDTO = {
  saleNumber: 'DIC-25-0061',
  createdAt: '2026-12-25T22:24:09.000Z',
  items: [
    { productId: 7, quantity: 2, unitPrice: 12 },
    { productId: 9, quantity: 1, unitPrice: 6 },
  ],
  payments: [{ paymentMethodId: 1, amount: 50 }],
};

describe('isNetworkFailure', () => {
  it('is true when the request timed out or never got a response', () => {
    expect(isNetworkFailure(new AxiosError('timeout exceeded', 'ECONNABORTED'))).toBe(true);
    expect(isNetworkFailure(new AxiosError('Network Error', 'ERR_NETWORK'))).toBe(true);
  });

  it('is false when the server answered, and for non-network errors', () => {
    const response = { status: 400 } as AxiosResponse;
    expect(
      isNetworkFailure(new AxiosError('bad', 'ERR_BAD_REQUEST', undefined, undefined, response)),
    ).toBe(false);
    expect(isNetworkFailure(new Error('API devolvió HTML'))).toBe(false);
  });
});

describe('buildLocalSale', () => {
  it('produces a complete ticket without any server data', () => {
    const sale = buildLocalSale({ payload, items: cart, paymentMethods });
    const html = buildTicketHtml(sale, {
      ticketWidthMm: 80,
      paddingTopMm: 3,
      paddingXMm: 2,
      paddingBottomMm: 5,
      fontScale: 1,
      previewBeforePrint: false,
      heightOffsetMm: 0,
      debugMode: false,
    });

    expect(sale.totalAmount).toBe(30);
    expect(sale.createdAt).toBe(payload.createdAt);
    expect(html).toContain('#DIC-25-0061');
    expect(html).toContain('1/8 POLLO');
    expect(html).toContain('GORDITA');
    expect(html).toContain('30.00');
    expect(html).toContain('Efectivo');
    expect(html).toContain('20.00'); // change for S/ 50 received
    expect(html).not.toContain('CARBOPUNTOS');
  });

  it('marks loyalty points as pending when a customer is linked', () => {
    const sale = buildLocalSale({
      payload,
      items: cart,
      paymentMethods,
      customerName: 'Ana',
      pointsToEarn: 4,
    });
    expect(sale.carbopuntos).toEqual({ customerName: 'Ana', pointsEarned: 4, pending: true });
  });
});

describe('isSameSale', () => {
  // The API returns TypeORM decimals as strings and relations in any order.
  const serverSale = {
    id: 5,
    saleNumber: 'DIC-25-0061',
    items: [
      { product: { id: 9 }, quantity: 1, unitPrice: '6.00' },
      { product: { id: 7 }, quantity: 2, unitPrice: '12.00' },
    ],
    payments: [],
    createdAt: '',
  } as unknown as Sale;

  it('recognizes the same cart already stored by the server', () => {
    expect(isSameSale(serverSale, payload)).toBe(true);
  });

  it('rejects a different sale that reuses the number', () => {
    expect(isSameSale({ ...serverSale, items: serverSale.items.slice(1) }, payload)).toBe(false);
    expect(isSameSale({ ...serverSale, saleNumber: 'DIC-25-0060' }, payload)).toBe(false);
  });
});

describe('chunk', () => {
  it('splits a long queue into batches the API accepts', () => {
    const batches = chunk(
      Array.from({ length: 120 }, (_, i) => i),
      50,
    );
    expect(batches.map((b) => b.length)).toEqual([50, 50, 20]);
    expect(batches.flat()).toHaveLength(120);
    expect(chunk([], 50)).toEqual([]);
  });
});
