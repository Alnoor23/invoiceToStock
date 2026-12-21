import { describe, expect, it } from 'vitest';
import { mergeHeader, type HeaderForm } from './useHeaderEditor';

const blank: HeaderForm = { supplierName: '', supplierTaxId: '', docNumber: '', docType: 'FT', issueDate: '' };

describe('mergeHeader', () => {
  it('lets the server fill boxes the person has not touched', () => {
    const fresh = { ...blank, supplierName: 'Distribuidora Exemplo, Lda', docNumber: 'FT 2026/1' };
    expect(mergeHeader(blank, blank, fresh)).toEqual(fresh);
  });

  it('keeps what was typed while a save was on its way', () => {
    // The supplier was sent and answered; meanwhile the invoice number was typed.
    const sent = { ...blank, supplierName: 'Laticínios' };
    const typed = { ...sent, docNumber: 'FT 2026/9' };
    const answer = { ...sent, supplierName: 'Laticínios do Vale, Lda' };
    expect(mergeHeader(typed, sent, answer)).toEqual({ ...answer, docNumber: 'FT 2026/9' });
  });

  it('takes the server’s clean-up of a box that still shows what was sent', () => {
    const sent = { ...blank, supplierTaxId: '500 000 000' };
    expect(mergeHeader(sent, sent, { ...sent, supplierTaxId: '500000000' }).supplierTaxId).toBe('500000000');
  });

  it('keeps a box that was typed over, even if the server says something else', () => {
    const before = { ...blank, docNumber: 'FT 1' };
    const current = { ...before, docNumber: 'FT 2' };
    expect(mergeHeader(current, before, { ...before, docNumber: 'FT 1' }).docNumber).toBe('FT 2');
  });
});
