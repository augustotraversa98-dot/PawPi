import { describe, it, expect } from 'vitest';
import { orderKindLabel, orderTitle, asciiOnly } from './orderLabel.js';

describe('checkout order label', () => {
  it('names every order kind in Spanish, never the raw enum', () => {
    for (const kind of ['booking', 'product', 'adoption_fee', 'donation', 'subscription']) {
      expect(orderKindLabel(kind)).not.toMatch(/_|booking|product|donation|subscription/);
    }
    expect(orderKindLabel('something_new')).toBe('Pedido');
  });
  it('builds the title', () => {
    expect(orderTitle({ kind: 'adoption_fee', id: 123 })).toBe('PawPi · Adopción #123');
  });
  it('has an ASCII form for Binance', () => {
    expect(asciiOnly(orderTitle({ kind: 'adoption_fee', id: 1 }))).toBe('PawPi - Adopcion #1');
  });
});
