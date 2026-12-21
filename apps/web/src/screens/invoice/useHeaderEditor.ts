import { DOC_TYPE_CODES, type InvoiceDetail } from '@invoice-to-stock/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiRequestError, useUpdateInvoice } from '../../api';

export interface HeaderForm {
  supplierName: string;
  supplierTaxId: string;
  docNumber: string;
  docType: string;
  issueDate: string;
}

export const headerOf = (invoice: InvoiceDetail): HeaderForm => ({
  supplierName: invoice.supplierName ?? '',
  supplierTaxId: invoice.supplierTaxId ?? '',
  docNumber: invoice.docNumber ?? '',
  docType: invoice.docType ?? 'FT',
  issueDate: invoice.issueDate ?? '',
});

export const DOC_TYPES = DOC_TYPE_CODES;

/**
 * What the boxes show once the server has answered. A box the person has not touched since the values they started
 * from (`before`) takes the server's value; a box they have typed in keeps what they typed, so a save that finishes
 * while someone is typing in another box never wipes their work.
 */
export function mergeHeader(current: HeaderForm, before: HeaderForm, fresh: HeaderForm): HeaderForm {
  const next = { ...current };
  for (const key of Object.keys(current) as (keyof HeaderForm)[]) {
    if (current[key] === before[key]) next[key] = fresh[key];
  }
  return next;
}

/**
 * The invoice's header fields while they are edited. A field is saved when the person leaves it, and only if it
 * changed. What the server decides (such as the supplier's name for a known tax number) comes back into the boxes.
 */
export function useHeaderEditor(invoice: InvoiceDetail) {
  const mutation = useUpdateInvoice();
  const send = useRef(mutation.mutateAsync);
  send.current = mutation.mutateAsync;

  const [values, setValues] = useState(() => headerOf(invoice));
  const [error, setError] = useState<ApiRequestError | null>(null);
  const known = useRef(headerOf(invoice));
  const latest = useRef(values);
  latest.current = values;
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const id = invoice.id;

  // Changes that came from the server (a QR code was found, the AI read a name) reach the boxes the person has not
  // typed in. This can run before or after a save's own answer is applied below; both end in the same place.
  const serverSide = JSON.stringify(headerOf(invoice));
  useEffect(() => {
    const fresh = JSON.parse(serverSide) as HeaderForm;
    const before = known.current;
    if (JSON.stringify(before) === serverSide) return;
    known.current = fresh;
    setValues((current) => mergeHeader(current, before, fresh));
  }, [serverSide]);

  const flush = useCallback((): Promise<boolean> => {
    queue.current = queue.current.then(async () => {
      const now = latest.current;
      const changed: Partial<Record<keyof HeaderForm, string | null>> = {};
      for (const key of Object.keys(now) as (keyof HeaderForm)[]) {
        if (now[key] !== known.current[key]) changed[key] = now[key].trim() === '' ? null : now[key];
      }
      if (Object.keys(changed).length === 0) return true;
      try {
        const fresh = headerOf(await send.current({ id, ...changed }));
        setError(null);
        // `now` is what was sent. Boxes still showing it take the server's version; boxes typed in since keep their text.
        known.current = fresh;
        setValues((current) => mergeHeader(current, now, fresh));
        return true;
      } catch (caught) {
        setError(caught instanceof ApiRequestError ? caught : new ApiRequestError(0, 'unknown', 'The invoice details could not be saved.'));
        return false;
      }
    });
    return queue.current;
  }, [id]);

  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => void flushRef.current(), []);

  return {
    values,
    set: (name: keyof HeaderForm, value: string) => setValues((current) => ({ ...current, [name]: value })),
    flush,
    error,
  };
}
