import { describe, expect, it } from 'vitest';
import { normalizeName, nameTokens, similarity } from '../src/capture/similarity';

describe('product name similarity', () => {
  it('reduces names to plain lower-case words', () => {
    expect(normalizeName('Pão de Forma, Integral (500g)')).toBe('pao de forma integral 500g');
    expect(normalizeName('ÁGUA 1,5 L')).toBe('agua 1p5l');
    expect(nameTokens('Leite c/ Chocolate 1 L')).toEqual(['leite', 'chocolate', '1l']);
  });

  it('scores identical names, however written, as 1', () => {
    expect(similarity('Leite UHT 1L', 'LEITE uht 1 l')).toBe(1);
    expect(similarity('Pão de Forma', 'pao forma')).toBe(1);
  });

  it('scores abbreviated and reordered invoice names high', () => {
    expect(similarity('LEITE UHT M/GORDO MIMOSA 1L', 'Leite meio gordo Mimosa 1L')).toBeGreaterThan(0.5);
    expect(similarity('Cerveja Super Bock 33cl', 'Super Bock Cerveja 33cl')).toBeGreaterThan(0.9);
    expect(similarity('Atum em Azeite Bom Petisco 120g', 'Atum Bom Petisco azeite 120g')).toBeGreaterThan(0.9);
  });

  it('scores unrelated names low', () => {
    expect(similarity('Leite UHT 1L', 'Detergente Roupa 3L')).toBeLessThan(0.3);
    expect(similarity('Arroz Agulha 1kg', 'Cerveja Sagres 33cl')).toBeLessThan(0.3);
    expect(similarity('', 'Leite')).toBe(0);
  });

  it('marks down the same product in a different size', () => {
    const same = similarity('Água Luso 1.5L', 'Água Luso 1,5 L');
    const other = similarity('Água Luso 1.5L', 'Água Luso 0.5L');
    expect(same).toBe(1);
    expect(other).toBeLessThan(0.7);
    expect(similarity('Leite Mimosa 1L', 'Leite Mimosa 6x1L')).toBeLessThan(0.75);
  });

  it('is symmetric', () => {
    const a = 'Sumo Compal Laranja 1L';
    const b = 'Compal sumo de laranja 200ml';
    expect(similarity(a, b)).toBeCloseTo(similarity(b, a), 10);
  });
});
