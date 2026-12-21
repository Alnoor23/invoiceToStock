import type { InvoiceDetail, InvoiceLine, InvoiceLineInput } from '@invoice-to-stock/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSaveInvoiceLines } from '../../api';
import { blankLine, mergeSaved, toForm, toInput, type LineForm } from './form';

export type SaveState = 'saved' | 'dirty' | 'saving' | 'invalid' | 'error';

const AUTOSAVE_AFTER_MS = 900;

/**
 * The lines of a draft while they are being edited. Every change is kept in the browser at once and saved to the
 * server a moment after the person stops typing, so nothing is lost if the tab closes, and there is no Save button
 * to forget. Saves never overlap, and a save that finishes while more typing happened does not touch what was typed.
 */
export function useLinesEditor(invoice: InvoiceDetail) {
  const mutation = useSaveInvoiceLines();
  const send = useRef(mutation.mutateAsync);
  send.current = mutation.mutateAsync;

  const [lines, setLines] = useState<LineForm[]>(() => invoice.lines.map(toForm));
  const [state, setState] = useState<SaveState>('saved');
  const [problem, setProblem] = useState<string | null>(null);

  const id = invoice.id;
  const latest = useRef(lines);
  latest.current = lines;
  /** Counts edits; a save covers every edit up to the number it started with. */
  const edits = useRef(0);
  const saved = useRef(0);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));

  const flush = useCallback((): Promise<boolean> => {
    queue.current = queue.current.then(async () => {
      if (saved.current === edits.current) return true;
      const covers = edits.current;
      const inputs: InvoiceLineInput[] = [];
      for (const line of latest.current) {
        const result = toInput(line);
        if (!result.ok) {
          setState('invalid');
          return false;
        }
        inputs.push(result.value);
      }
      setState('saving');
      try {
        const detail = await send.current({ id, lines: inputs });
        saved.current = covers;
        setProblem(null);
        if (edits.current === covers) {
          setLines((current) => mergeSaved(current, detail.lines));
          setState('saved');
        } else {
          setState('dirty');
        }
        return true;
      } catch (error) {
        setState('error');
        setProblem(error instanceof Error ? error.message : 'The lines could not be saved.');
        return false;
      }
    });
    return queue.current;
  }, [id]);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => {
    if (state !== 'dirty') return;
    const timer = setTimeout(() => void flush(), AUTOSAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state, lines, flush]);

  // Leaving the screen (or closing the tab) with unsaved edits: save them, and warn if the browser is closing.
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (saved.current !== edits.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      void flushRef.current();
    };
  }, []);

  const change = useCallback((next: LineForm[]) => {
    edits.current += 1;
    setLines(next);
    setState('dirty');
  }, []);

  return {
    lines,
    state,
    problem,
    flush,
    update: (index: number, patch: Partial<LineForm>) => change(latest.current.map((line, i) => (i === index ? { ...line, ...patch } : line))),
    replace: (index: number, line: LineForm) => change(latest.current.map((old, i) => (i === index ? line : old))),
    add: () => change([...latest.current, blankLine()]),
    remove: (index: number) => change(latest.current.filter((_, i) => i !== index)),
    /** Start over from lines the server produced, for example after the AI read the picture again. */
    reset: (fresh: InvoiceLine[]) => {
      edits.current = 0;
      saved.current = 0;
      setLines(fresh.map(toForm));
      setState('saved');
      setProblem(null);
    },
  };
}
