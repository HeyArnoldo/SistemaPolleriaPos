import { describe, expect, it } from 'vitest';
import {
  getArrowTargetIndex,
  getPaymentMethodKind,
  getPaymentMethodLabel,
} from './payment-method-display';

describe('getPaymentMethodKind', () => {
  it.each([
    ['Efectivo', 'cash'],
    ['EFECTIVO', 'cash'],
    ['Yape', 'wallet'],
    ['yape Quilqi', 'wallet'],
    ['Plin', 'wallet'],
    ['TARJETAS', 'card'],
    ['tarjeta', 'card'],
    ['targeta', 'card'],
    ['Transferencia', 'other'],
  ])('classifies %s as %s', (name, kind) => {
    expect(getPaymentMethodKind(name)).toBe(kind);
  });
});

describe('getPaymentMethodLabel', () => {
  it.each([
    ['TARJETAS', 'Tarjetas'],
    ['YAPE', 'Yape'],
    ['tarjeta', 'Tarjeta'],
    ['yape Quilqi', 'Yape Quilqi'],
    ['  Efectivo ', 'Efectivo'],
  ])('shows %s as %s', (name, label) => {
    expect(getPaymentMethodLabel(name)).toBe(label);
  });

  it('keeps short acronyms in capitals', () => {
    expect(getPaymentMethodLabel('BCP')).toBe('BCP');
  });
});

describe('getArrowTargetIndex', () => {
  it.each([
    ['ArrowRight', 0, 1],
    ['ArrowDown', 1, 2],
    ['ArrowLeft', 2, 1],
    ['ArrowUp', 1, 0],
    ['ArrowRight', 2, 0],
    ['ArrowLeft', 0, 2],
  ])('%s from %i goes to %i', (key, from, to) => {
    expect(getArrowTargetIndex(key, from, 3)).toBe(to);
  });

  it('ignores other keys', () => {
    expect(getArrowTargetIndex('Enter', 0, 3)).toBeNull();
  });
});
