import {
  checkInvoice,
  normalizeDocNumber,
  type InvoiceDetail,
  type InvoiceIssue,
} from '@invoice-to-stock/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiRequestError,
  useAddPage,
  useDeleteInvoice,
  useExtractInvoice,
  useInvoice,
  usePostInvoice,
} from '../api';
import { Dialog } from '../components/Dialog';
import { Field } from '../components/Field';
import { ProductPickerDialog } from '../components/ProductPicker';
import { useToast } from '../components/Toasts';
import { formatDateTime, formatEuros, formatQuantity } from '../format';
import { CheckPanelFor } from './invoice/CheckPanelFor';
import { blankLine, lineErrors, toCheckable, toForm, withProduct, withTotal } from './invoice/form';
import { LineCard } from './invoice/LineCard';
import { PagePreview } from './invoice/PagePreview';
import { DOC_TYPES, useHeaderEditor } from './invoice/useHeaderEditor';
import { useLinesEditor, type SaveState } from './invoice/useLinesEditor';
import { prepareUpload } from './scan/prepare-image';

export function InvoiceScreen({ id }: { id: string }) {
  const query = useInvoice(id);

  if (query.isPending) return <p className="empty" role="status">Loading the invoice…</p>;
  if (query.isError || !query.data) {
    const missing = query.error instanceof ApiRequestError && query.error.status === 404;
    return (
      <section aria-labelledby="invoice-title">
        <h1 id="invoice-title" tabIndex={-1}>{missing ? 'Invoice not found' : 'Could not open the invoice'}</h1>
        <p className="lead">{missing ? 'It may have been discarded.' : (query.error?.message ?? 'Try again.')}</p>
        <a className="button button-primary" href="#/scan">Back to scanning</a>
      </section>
    );
  }
  return query.data.status === 'draft' ? <DraftView key={id} invoice={query.data} /> : <PostedView invoice={query.data} />;
}

const SAVE_TEXT: Record<SaveState, string> = {
  saved: 'All changes saved',
  dirty: 'Saving in a moment…',
  saving: 'Saving…',
  invalid: 'Fix the marked fields to save your changes',
  error: 'Not saved',
};

function DraftView({ invoice }: { invoice: InvoiceDetail }) {
  const editor = useLinesEditor(invoice);
  const header = useHeaderEditor(invoice);
  const addPage = useAddPage();
  const extract = useExtractInvoice();
  const post = usePostInvoice();
  const toast = useToast();
  const [picking, setPicking] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<'discard' | 'reread' | null>(null);
  const [accept, setAccept] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  // Toasts sit bottom right, so they are lifted above this bar instead of covering the Add to stock button.
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--toast-offset', `${element.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--toast-offset');
    };
  }, []);

  // The same checks the server runs before posting, run on what is on screen, so the answer is instant.
  const checks = useMemo(
    () =>
      checkInvoice({
        docType: header.values.docType || null,
        docNumber: header.values.docNumber.trim() ? normalizeDocNumber(header.values.docNumber) : null,
        issueDate: header.values.issueDate || null,
        supplierName: header.values.supplierName.trim() || null,
        qr: invoice.qr,
        lines: editor.lines.map((line, i) => toCheckable(line, i + 1)),
      }),
    [header.values, invoice.qr, editor.lines],
  );
  const errors = useMemo(() => lineErrors(editor.lines), [editor.lines]);
  const blocking = checks.issues.filter((issue) => issue.severity === 'error');
  const mismatch = checks.needsMismatchAcceptance;
  const toStock = editor.lines.filter((line) => !line.skipped).length;

  const goToLine = (lineNo: number) => {
    const element = document.getElementById(`line-${lineNo}`);
    element?.scrollIntoView({ block: 'center' });
    element?.focus({ preventScroll: true });
  };

  const addToStock = async () => {
    if (blocking.length > 0 || (mismatch && !accept)) {
      // Point at whatever is in the way: the list of things to fix, or else the box that confirms a mismatch.
      document.getElementById(blocking.length > 0 ? 'invoice-issues' : 'accept-mismatch')?.focus();
      toast.warning(
        blocking.length > 0
          ? `${blocking.length === 1 ? 'One thing needs' : `${blocking.length} things need`} fixing before this can go into stock.`
          : 'Tick the box to confirm you want to add lines that do not match the invoice code.',
      );
      return;
    }
    setWorking('Adding to stock…');
    try {
      const [linesSaved, headerSaved] = [await editor.flush(), await header.flush()];
      if (!linesSaved || !headerSaved) {
        toast.error('Fix the marked fields first, then try again.');
        return;
      }
      const result = await post.mutateAsync({ id: invoice.id, acceptMismatch: mismatch && accept });
      toast.success(`Added ${result.lines.filter((l) => !l.skipped).length} ${result.stockEffect === 'out' ? 'returned lines to' : 'lines to'} stock.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add it to stock. Try again.');
    } finally {
      setWorking(null);
    }
  };

  const takePhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setWorking('Adding the picture…');
    try {
      await editor.flush();
      const result = await addPage.mutateAsync({ id: invoice.id, photo: await prepareUpload(file) });
      if (result.notice) toast.warning(result.notice);
      else toast.success(result.found.qr ? 'Added the picture and found the invoice code.' : 'Added the picture.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the picture.');
    } finally {
      setWorking(null);
    }
  };

  const readAgain = async () => {
    setConfirm(null);
    setWorking('Reading the invoice. With a free AI key this can take up to a minute.');
    try {
      await editor.flush();
      const result = await extract.mutateAsync(invoice.id);
      editor.reset(result.invoice.lines);
      if (result.notice) toast.warning(result.notice);
      else toast.success(`Read ${result.invoice.lines.length} lines from the picture.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not read the invoice.');
    } finally {
      setWorking(null);
    }
  };

  const picked = picking === null ? null : editor.lines[picking];
  const lineIssues = (lineNo: number): InvoiceIssue[] => checks.issues.filter((issue) => issue.lineNo === lineNo);
  const busy = working !== null;
  const hasEdits = editor.lines.length > 0;

  return (
    <section aria-labelledby="invoice-title">
      <p className="crumb"><a href="#/scan">← All scans</a></p>
      <div className="page-head">
        <h1 id="invoice-title" tabIndex={-1}>Check the invoice</h1>
        <p className={`save-state save-${editor.state}`} role="status">{editor.problem && editor.state === 'error' ? editor.problem : SAVE_TEXT[editor.state]}</p>
      </div>
      <p className="busy" role="status">{working}</p>

      <div className="review">
        <div className="review-desk">
          <PagePreview invoice={invoice} />
          <div className="desk-actions">
            <button type="button" className="button button-small" disabled={busy || invoice.pages.length >= 6} onClick={() => camera.current?.click()}>
              {invoice.pages.length === 0 ? 'Add a photo' : 'Add a page'}
            </button>
            {invoice.pages.length > 0 && (
              <button type="button" className="button button-small" disabled={busy} onClick={() => (hasEdits ? setConfirm('reread') : void readAgain())}>
                Read lines with AI
              </button>
            )}
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void takePhoto(e)} />
          </div>
          {invoice.extraction && !invoice.extraction.ok && invoice.extraction.message && (
            <p className="line-issue line-issue-warning">{invoice.extraction.message}</p>
          )}
        </div>

        <div className="review-ledger">
          <CheckPanelFor checks={checks} qrTotalCents={invoice.qr?.grossTotalCents ?? null} onGoToLine={goToLine} />
          {mismatch && (
            <label className="check accept-box">
              <input id="accept-mismatch" type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
              <span>I have checked the lines against the picture and want to add them even though they do not match the invoice code</span>
            </label>
          )}

          <fieldset className="header-form">
            <legend>Invoice details</legend>
            <div className="header-grid">
              <Field label="Supplier" error={undefined}>
                {(props) => (
                  <input {...props} value={header.values.supplierName} autoComplete="off" onChange={(e) => header.set('supplierName', e.target.value)} onBlur={() => void header.flush()} />
                )}
              </Field>
              <Field label="Supplier tax number (NIF)">
                {(props) => (
                  <input {...props} value={header.values.supplierTaxId} inputMode="numeric" autoComplete="off" spellCheck={false} onChange={(e) => header.set('supplierTaxId', e.target.value)} onBlur={() => void header.flush()} />
                )}
              </Field>
              <Field label="Invoice number" error={header.error?.code === 'duplicate_invoice' ? undefined : header.error?.fields?.docNumber}>
                {(props) => (
                  <input {...props} value={header.values.docNumber} autoComplete="off" spellCheck={false} onChange={(e) => header.set('docNumber', e.target.value)} onBlur={() => void header.flush()} />
                )}
              </Field>
              <Field label="Invoice date" error={header.error?.fields?.issueDate}>
                {(props) => (
                  <input {...props} type="date" value={header.values.issueDate} onChange={(e) => header.set('issueDate', e.target.value)} onBlur={() => void header.flush()} />
                )}
              </Field>
              <Field label="Document type" hint={invoice.stockEffect === 'out' ? 'This takes stock out.' : invoice.stockEffect === 'none' ? 'This does not change stock.' : undefined}>
                {(props) => (
                  <select {...props} value={header.values.docType} onChange={(e) => header.set('docType', e.target.value)} onBlur={() => void header.flush()}>
                    {[...new Set([...DOC_TYPES, header.values.docType])].filter(Boolean).map((code) => (
                      <option key={code} value={code}>{DOC_TYPE_NAMES[code] ?? code}</option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {header.error && (
              <p className="form-error" role="alert">
                {header.error.message}
                {typeof header.error.details.existingId === 'string' && (
                  <> <a href={`#/scan/${header.error.details.existingId}`}>Open that invoice</a></>
                )}
              </p>
            )}
          </fieldset>

          <h2 className="subhead">Lines</h2>
          <p className="fine-print">Prices and totals are in euros, before VAT, as on the invoice.</p>
          {editor.lines.length === 0 && (
            <p className="empty">
              No lines yet. {invoice.pages.length > 0 ? 'Press “Read lines with AI”, or add them by hand.' : 'Add a photo to read them, or add them by hand.'}
            </p>
          )}
          <ol className="lines">
            {editor.lines.map((line, i) => (
              <LineCard
                key={line.key}
                line={line}
                number={i + 1}
                errors={errors[i] ?? null}
                issues={lineIssues(i + 1)}
                onChange={(patch) => editor.update(i, withTotal(line, patch))}
                onChoose={() => setPicking(i)}
                onRemove={() => editor.remove(i)}
              />
            ))}
          </ol>
          <button type="button" className="button" onClick={editor.add}>Add a line</button>
        </div>
      </div>

      <div className="action-bar" ref={bar}>
        <div className="action-summary">
          <p>
            <strong>{toStock}</strong> {toStock === 1 ? 'line' : 'lines'} {invoice.stockEffect === 'out' ? 'to take out of stock' : invoice.stockEffect === 'none' ? 'recorded (stock does not change)' : 'to add to stock'}
            {editor.lines.length > toStock ? `, ${editor.lines.length - toStock} skipped` : ''}
            {invoice.qr?.grossTotalCents != null ? ` · invoice total ${formatEuros(invoice.qr.grossTotalCents)}` : ''}
          </p>
          {mismatch && !accept && blocking.length === 0 && <p className="action-reason" id="post-reason">Tick the box under the check result first.</p>}
          {blocking.length > 0 && <p className="action-reason" id="post-reason">{blocking[0]!.message}{blocking.length > 1 ? ` (and ${blocking.length - 1} more)` : ''}</p>}
        </div>
        <div className="action-buttons">
          <button type="button" className="button button-quiet" disabled={busy} onClick={() => setConfirm('discard')}>Discard</button>
          <button
            type="button"
            className="button button-primary button-large"
            aria-describedby={blocking.length > 0 || (mismatch && !accept) ? 'post-reason' : undefined}
            disabled={busy || post.isPending}
            onClick={() => void addToStock()}
          >
            {invoice.stockEffect === 'out' ? 'Take out of stock' : invoice.stockEffect === 'none' ? 'Record invoice' : 'Add to stock'}
          </button>
        </div>
      </div>

      {picked && picking !== null && (
        <ProductPickerDialog
          line={{ description: picked.description, ean: picked.ean, unit: picked.unit }}
          currentId={picked.productId}
          onClose={() => setPicking(null)}
          onPick={(product) => {
            editor.replace(picking, withProduct(picked, product));
            setPicking(null);
          }}
        />
      )}
      {confirm === 'discard' && <DiscardDialog invoice={invoice} onClose={() => setConfirm(null)} />}
      {confirm === 'reread' && (
        <Dialog title="Read the picture again?" onClose={() => setConfirm(null)}>
          <div className="form">
            <p>The lines below are replaced with what the AI reads from the picture. Your changes to them are lost.</p>
            <div className="dialog-actions">
              <button type="button" className="button" onClick={() => setConfirm(null)}>Keep my lines</button>
              <button type="button" className="button button-primary" onClick={() => void readAgain()}>Replace the lines</button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

const DOC_TYPE_NAMES: Record<string, string> = {
  FT: 'FT: Invoice',
  FR: 'FR: Invoice-receipt',
  FS: 'FS: Simplified invoice',
  NC: 'NC: Credit note',
  ND: 'ND: Debit note',
  GR: 'GR: Delivery note',
  GT: 'GT: Transport guide',
  VD: 'VD: Sales receipt',
};

function DiscardDialog({ invoice, onClose }: { invoice: InvoiceDetail; onClose: () => void }) {
  const remove = useDeleteInvoice();
  const toast = useToast();
  const confirm = async () => {
    try {
      await remove.mutateAsync(invoice.id);
      toast.success('Discarded. You can scan it again whenever you like.');
      window.location.hash = '#/scan';
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not discard it. Try again.');
    }
  };
  return (
    <Dialog title="Discard this invoice?" onClose={onClose}>
      <div className="form">
        <p>The scan, its picture and the lines are deleted. Your stock is not changed.</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Keep it</button>
          <button type="button" className="button button-danger" disabled={remove.isPending} onClick={() => void confirm()}>Discard invoice</button>
        </div>
      </div>
    </Dialog>
  );
}

/** An invoice that is already in the stock records: shown as it was posted, not editable. */
function PostedView({ invoice }: { invoice: InvoiceDetail }) {
  const lines = invoice.lines.map(toForm);
  // Reaching this view by pressing Add to stock leaves the page scrolled down the review: start from the top.
  useEffect(() => {
    window.scrollTo({ top: 0 });
    document.getElementById('invoice-title')?.focus({ preventScroll: true });
  }, []);
  const verb = invoice.stockEffect === 'out' ? 'Taken out of stock' : invoice.stockEffect === 'none' ? 'Recorded' : 'Added to stock';
  return (
    <section aria-labelledby="invoice-title">
      <p className="crumb"><a href="#/scan">← All scans</a></p>
      <div className="page-head">
        <h1 id="invoice-title" tabIndex={-1}>{invoice.supplierName ?? 'Invoice'} {invoice.docNumber ?? ''}</h1>
      </div>
      <p className="lead">
        {verb} {invoice.postedAt ? formatDateTime(invoice.postedAt) : ''}.
        {invoice.grossCents !== null ? ` Invoice total ${formatEuros(invoice.grossCents)}.` : ''}
      </p>
      <div className="review">
        <div className="review-desk">
          <PagePreview invoice={invoice} />
        </div>
        <div className="review-ledger">
          <CheckPanelFor
            checks={{ issues: invoice.issues, verification: invoice.verification, canPost: false, needsMismatchAcceptance: false }}
            qrTotalCents={invoice.qr?.grossTotalCents ?? null}
            onGoToLine={() => undefined}
          />
          <h2 className="subhead">Lines</h2>
          <ul className="posted-lines">
            {lines.map((line, i) => (
              <li key={line.key}>
                <span className="name">{line.description}</span>
                <span className="meta">
                  {line.skipped ? 'Skipped' : `${invoice.stockEffect === 'out' ? '−' : '+'}${formatQuantity(Number(line.quantity.replace(',', '.')) * Number(line.packSize.replace(',', '.') || 1))}`}
                  {line.productName ? ` · ${line.productName}` : ''}
                  {line.expiryDate ? ` · best before ${line.expiryDate}` : ''}
                </span>
                <span className="visually-hidden">Line {i + 1}</span>
              </li>
            ))}
          </ul>
          <div className="actions">
            <a className="button button-primary" href="#/scan">Scan another invoice</a>
            <a className="button" href="#/stock">See stock</a>
          </div>
        </div>
      </div>
    </section>
  );
}
