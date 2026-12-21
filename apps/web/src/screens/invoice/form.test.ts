import { describe, expect, it } from 'vitest';
import type { InvoiceLine } from '@invoice-to-stock/shared';
import { blankLine, lineErrors, mergeSaved, sameLines, toCheckable, toForm, toInput, withProduct, withTotal, type LineForm } from './form';

const serverLine = (patch: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id: '11111111-1111-4111-8111-111111111111',
  lineNo: 1,
  description: 'Leite UHT 1L',
  supplierCode: 'LT01',
  ean: '5901234123457',
  quantity: 24,
  unit: 'un',
  unitPrice: 0.62,
  vatRate: 6,
  lineTotalCents: 1488,
  packSize: 1,
  expiryDate: '2026-09-30',
  productId: '22222222-2222-4222-8222-222222222222',
  productName: 'Leite',
  matchMethod: 'ean',
  matchConfidence: 1,
  confidence: 0.9,
  skipped: false,
  confirmed: false,
  ...patch,
});

describe('line form', () => {
  it('shows server values as text and sends them back unchanged', () => {
    const form = toForm(serverLine());
    expect(form).toMatchObject({ quantity: '24', unitPrice: expect.stringMatching(/^0[.,]62$/), lineTotal: expect.stringMatching(/^14[.,]88$/), vatRate: '6', expiryDate: '2026-09-30' });
    const result = toInput(form);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toMatchObject({
        id: '11111111-1111-4111-8111-111111111111',
        description: 'Leite UHT 1L',
        quantity: 24,
        unitPrice: 0.62,
        vatRate: 6,
        lineTotalCents: 1488,
        packSize: 1,
        productId: '22222222-2222-4222-8222-222222222222',
        expiryDate: '2026-09-30',
      });
    }
  });

  it('accepts decimal commas as people type them', () => {
    const result = toInput({ ...toForm(serverLine()), quantity: '2,5', unitPrice: '1,2345', lineTotal: '3,09' });
    expect(result.ok && result.value).toMatchObject({ quantity: 2.5, unitPrice: 1.2345, lineTotalCents: 309 });
  });

  it('turns empty optional boxes into nothing', () => {
    const result = toInput({ ...toForm(serverLine()), supplierCode: '', ean: '', unit: '', unitPrice: '', vatRate: '', lineTotal: '', expiryDate: '' });
    expect(result.ok && result.value).toMatchObject({ supplierCode: null, ean: null, unit: null, unitPrice: null, vatRate: null, lineTotalCents: null, expiryDate: null });
  });

  it('explains what is wrong, field by field', () => {
    const bad = toInput({
      ...blankLine(),
      description: ' ',
      quantity: 'lots',
      unitPrice: '-3',
      vatRate: '1,2,3',
      packSize: '0',
      expiryDate: '2026-02-30',
      ean: '12345',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(Object.keys(bad.errors).sort()).toEqual(['description', 'ean', 'expiryDate', 'packSize', 'quantity', 'unitPrice', 'vatRate']);
      expect(bad.errors.quantity).toContain('number');
      expect(bad.errors.packSize).toContain('above zero');
    }
  });

  it('reports which lines cannot be saved', () => {
    const errors = lineErrors([toForm(serverLine()), { ...toForm(serverLine()), quantity: '' }]);
    expect(errors[0]).toBeNull();
    expect(errors[1]?.quantity).toBeTruthy();
  });

  it('a new line starts with quantity 1 and no product', () => {
    const line = blankLine();
    expect(line).toMatchObject({ id: null, quantity: '1', packSize: '1', productId: null });
    expect(blankLine().key).not.toBe(line.key);
  });

  it('choosing a product by hand marks it as a manual choice', () => {
    const chosen = withProduct({ ...toForm(serverLine({ matchMethod: 'fuzzy', confirmed: false })) }, { id: '33333333-3333-4333-8333-333333333333', name: 'Other' });
    expect(chosen).toMatchObject({ productName: 'Other', matchMethod: 'manual', matchConfidence: 1 });
    expect(withProduct(chosen, null)).toMatchObject({ productId: null, matchMethod: null });
  });

  it('builds checkable lines leniently', () => {
    const checkable = toCheckable({ ...toForm(serverLine()), quantity: '2,', unitPrice: 'x', expiryDate: 'soon' }, 3);
    expect(checkable).toMatchObject({ lineNo: 3, quantity: 0, unitPrice: null, expiryDate: null, productId: '22222222-2222-4222-8222-222222222222' });
  });

  describe('taking over what the server decided', () => {
    it('keeps the typed text and keys, and takes ids and matches', () => {
      const local: LineForm[] = [{ ...blankLine(), description: 'Água', quantity: '6,0', unitPrice: '2,40' }];
      const key = local[0]!.key;
      const merged = mergeSaved(local, [serverLine({ id: '44444444-4444-4444-8444-444444444444', description: 'Água', quantity: 6, unitPrice: 2.4, matchMethod: 'supplier_code', packSize: 6 })]);
      expect(merged[0]).toMatchObject({ key, id: '44444444-4444-4444-8444-444444444444', quantity: '6,0', unitPrice: '2,40', matchMethod: 'supplier_code', packSize: expect.stringMatching(/^6$/) });
    });

    it('replaces everything when the number of lines differs', () => {
      const merged = mergeSaved([blankLine(), blankLine()], [serverLine()]);
      expect(merged).toHaveLength(1);
      expect(merged[0]?.key).toBe('11111111-1111-4111-8111-111111111111');
    });

    it('leaves a pack size the person typed alone when it matches', () => {
      const local = [{ ...toForm(serverLine({ packSize: 12 })), packSize: '12,0' }];
      expect(mergeSaved(local, [serverLine({ packSize: 12 })])[0]?.packSize).toBe('12,0');
    });
  });

  it('compares lines by content, not by on-screen key', () => {
    const a = [toForm(serverLine())];
    expect(sameLines(a, [{ ...a[0]!, key: 'other' }])).toBe(true);
    expect(sameLines(a, [{ ...a[0]!, quantity: '25' }])).toBe(false);
    expect(sameLines(a, [])).toBe(false);
  });
});

describe('withTotal', () => {
  const base = (over: Partial<LineForm>): LineForm => ({ ...blankLine(), quantity: '96', unitPrice: '0.62', lineTotal: '59.52', totalFollows: true, ...over });

  it('moves the total when the price is corrected', () => {
    expect(withTotal(base({}), { unitPrice: '0.52' })).toEqual({ unitPrice: '0.52', lineTotal: '49.92' });
  });

  it('moves the total when the quantity changes', () => {
    expect(withTotal(base({}), { quantity: '100' })).toEqual({ quantity: '100', lineTotal: '62' });
  });

  it('fills in an empty total', () => {
    expect(withTotal(base({ lineTotal: '' }), { unitPrice: '0.5' })).toEqual({ unitPrice: '0.5', lineTotal: '48' });
  });

  it('leaves a total that someone typed to differ from quantity times price', () => {
    expect(withTotal(base({ lineTotal: '60', totalFollows: false }), { unitPrice: '0.52' })).toEqual({ unitPrice: '0.52' });
  });

  it('leaves other edits alone', () => {
    expect(withTotal(base({}), { description: 'Milk' })).toEqual({ description: 'Milk' });
  });

  it('keeps following while the price is typed one key at a time, even through half-typed numbers', () => {
    // Select all and type 0,52 over 0.62: after "0" the total is 0, after "0," the price is not a number yet.
    let line = base({});
    for (const typed of ['0', '0,', '0,5', '0,52']) {
      line = { ...line, ...withTotal(line, { unitPrice: typed }) };
    }
    expect(line.unitPrice).toBe('0,52');
    expect(line.lineTotal).toBe('49.92');
  });

  it('keeps following after the price box was emptied and typed again', () => {
    let line = base({});
    for (const typed of ['', '0', '0,', '0,52']) {
      line = { ...line, ...withTotal(line, { unitPrice: typed }) };
    }
    expect(line.lineTotal).toBe('49.92');
  });

  it('stops following when a different total is typed, and follows again when it agrees', () => {
    let line = base({});
    line = { ...line, ...withTotal(line, { lineTotal: '60' }) };
    expect(line.totalFollows).toBe(false);
    line = { ...line, ...withTotal(line, { unitPrice: '0.5' }) };
    expect(line.lineTotal).toBe('60');
    line = { ...line, ...withTotal(line, { lineTotal: '48' }) }; // 96 × 0.5
    expect(line.totalFollows).toBe(true);
    line = { ...line, ...withTotal(line, { unitPrice: '0.52' }) };
    expect(line.lineTotal).toBe('49.92');
  });

  it('starts out following only when the saved total equals quantity times price', () => {
    expect(toForm(serverLine({ quantity: 24, unitPrice: 0.62, lineTotalCents: 1488 })).totalFollows).toBe(true);
    expect(toForm(serverLine({ lineTotalCents: 1500 })).totalFollows).toBe(false);
    expect(toForm(serverLine({ lineTotalCents: null })).totalFollows).toBe(true);
  });

  it('does nothing while a number is half typed', () => {
    expect(withTotal(base({}), { unitPrice: '0.' })).toEqual({ unitPrice: '0.' });
    expect(withTotal(base({}), { unitPrice: 'abc' })).toEqual({ unitPrice: 'abc' });
  });
});
