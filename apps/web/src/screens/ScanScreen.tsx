import { useRef, useState } from 'react';
import { ApiRequestError, fetchSampleImage, useCreateManualInvoice, useDeleteInvoice, useInvoices, useScanPhoto, useScanQr } from '../api';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toasts';
import { canScanLive, LiveScanner } from './scan/LiveScanner';
import { InvoiceRow } from './scan/InvoiceRows';
import { Samples } from './scan/Samples';
import { prepareUpload } from './scan/prepare-image';
import type { InvoiceSummary, ScanResult } from '@invoice-to-stock/shared';

const open = (id: string) => {
  window.location.hash = `#/scan/${id}`;
};

export function ScanScreen({ demo }: { demo: boolean }) {
  const photo = useScanPhoto();
  const qr = useScanQr();
  const manual = useCreateManualInvoice();
  const drafts = useInvoices({ status: 'draft', limit: 50 });
  const posted = useInvoices({ status: 'posted', limit: 8 });
  const toast = useToast();
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [discard, setDiscard] = useState<InvoiceSummary | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  /** What to say after a scan, then open the invoice for review. */
  const arrive = (result: ScanResult, what: 'photo' | 'code') => {
    if (result.notice) toast.warning(result.notice);
    else if (what === 'code') toast.success('Found the invoice code. Now add the lines, or take a photo of the invoice.');
    else toast.success(result.found.qr ? 'Scanned. The lines will be checked against the invoice code.' : 'Scanned. Compare the lines with the picture.');
    open(result.invoice.id);
  };

  /** A refused scan because the invoice is already known leads to that invoice instead of a dead end. */
  const refused = (error: unknown) => {
    if (error instanceof ApiRequestError && typeof error.details.existingId === 'string') {
      toast.warning(error.message);
      open(error.details.existingId);
      return;
    }
    toast.error(error instanceof Error ? error.message : 'Something went wrong. Try again.');
  };

  const choosePicture = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset, so choosing the same picture again still counts as a change.
    event.target.value = '';
    if (!file) return;
    setBusy('Reading the invoice. With a free AI key this can take up to a minute.');
    try {
      arrive(await photo.mutateAsync(await prepareUpload(file)), 'photo');
    } catch (error) {
      refused(error);
    } finally {
      setBusy(null);
    }
  };

  const openSample = async (id: string, title: string) => {
    setBusy(`Opening “${title}”…`);
    try {
      arrive(await photo.mutateAsync(await fetchSampleImage(id)), 'photo');
    } catch (error) {
      refused(error);
    } finally {
      setBusy(null);
    }
  };

  const foundCode = async (text: string) => {
    setLive(false);
    setBusy('Opening the invoice…');
    try {
      arrive(await qr.mutateAsync(text), 'code');
    } catch (error) {
      refused(error);
    } finally {
      setBusy(null);
    }
  };

  const typeItIn = async () => {
    try {
      open((await manual.mutateAsync()).id);
    } catch (error) {
      refused(error);
    }
  };

  const draftItems = drafts.data?.items ?? [];
  const postedItems = posted.data?.items ?? [];
  const working = busy !== null;

  return (
    <section aria-labelledby="scan-title">
      <div className="page-head">
        <h1 id="scan-title" tabIndex={-1}>Scan an invoice</h1>
      </div>

      <div className="capture">
        <div className="capture-main">
          <p className="lead">
            Take a photo of your supplier’s invoice. The app reads the lines, finds your products and checks the total against the
            QR code printed on the invoice. Nothing changes in your stock until you press Add to stock.
          </p>
          <div className="capture-actions">
            <button type="button" className="button button-primary button-large" disabled={working} onClick={() => camera.current?.click()}>
              Take a photo
            </button>
            {canScanLive() && (
              <button type="button" className="button button-large" disabled={working} onClick={() => setLive(true)}>
                Scan the QR code
              </button>
            )}
          </div>
          <p className="capture-or">
            <button type="button" className="link-button" disabled={working} onClick={() => gallery.current?.click()}>
              Choose a picture
            </button>
            <span aria-hidden="true">or</span>
            <button type="button" className="link-button" disabled={working || manual.isPending} onClick={() => void typeItIn()}>
              type it in by hand
            </button>
          </p>
          {/* The buttons above open these. capture="environment" asks phones for the rear camera. */}
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void choosePicture(e)} />
          <input ref={gallery} type="file" accept="image/*" hidden onChange={(e) => void choosePicture(e)} />
          {!canScanLive() && (
            <p className="fine-print">
              Scanning the QR code live needs a secure connection (https). Taking a photo works everywhere.
            </p>
          )}
          <p className="busy" role="status">
            {busy}
          </p>
        </div>
        <ol className="how" aria-label="How it works">
          <li><strong>Photograph</strong> the invoice, or scan its QR code.</li>
          <li><strong>Check</strong> the lines next to the picture. Fix anything the AI misread.</li>
          <li><strong>Add to stock</strong> once the lines match the code.</li>
        </ol>
      </div>

      {demo && <Samples busy={working} onPick={(id, title) => void openSample(id, title)} />}

      <h2 className="subhead">Waiting for review</h2>
      {drafts.isPending && <p className="empty">Loading…</p>}
      {drafts.isError && <p className="form-error" role="alert">{drafts.error.message}</p>}
      {drafts.data && draftItems.length === 0 && <p className="empty">Nothing waiting. Scanned invoices stay here until you add them to stock.</p>}
      {draftItems.length > 0 && (
        <ul className="invoice-list">
          {draftItems.map((invoice) => (
            <InvoiceRow
              key={invoice.id}
              invoice={invoice}
              action={
                <button type="button" className="link-button link-danger" onClick={() => setDiscard(invoice)}>
                  Discard<span className="visually-hidden"> {invoice.supplierName ?? invoice.docNumber ?? 'this invoice'}</span>
                </button>
              }
            />
          ))}
        </ul>
      )}

      {postedItems.length > 0 && (
        <>
          <h2 className="subhead">Recently added to stock</h2>
          <ul className="invoice-list">
            {postedItems.map((invoice) => (
              <InvoiceRow key={invoice.id} invoice={invoice} />
            ))}
          </ul>
        </>
      )}

      {live && <LiveScanner onCode={(text) => void foundCode(text)} onClose={() => setLive(false)} />}
      {discard && <DiscardDialog invoice={discard} onClose={() => setDiscard(null)} />}
    </section>
  );
}

function DiscardDialog({ invoice, onClose }: { invoice: InvoiceSummary; onClose: () => void }) {
  const remove = useDeleteInvoice();
  const toast = useToast();
  const name = invoice.supplierName ?? invoice.docNumber ?? 'this invoice';

  const confirm = async () => {
    try {
      await remove.mutateAsync(invoice.id);
      toast.success('Discarded. You can scan it again whenever you like.');
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not discard it. Try again.');
    }
  };

  return (
    <Dialog title={`Discard ${name}?`} onClose={onClose}>
      <div className="form">
        <p>The scan, its picture and the lines you checked are deleted. Your stock is not changed.</p>
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Keep it</button>
          <button type="button" className="button button-danger" disabled={remove.isPending} onClick={() => void confirm()}>
            Discard invoice
          </button>
        </div>
      </div>
    </Dialog>
  );
}
