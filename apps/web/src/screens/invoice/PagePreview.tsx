import type { InvoiceDetail } from '@invoice-to-stock/shared';
import { useState } from 'react';
import { apiUrl } from '../../api';

/** The photo of the invoice, kept beside the lines so each one can be compared with the paper. */
export function PagePreview({ invoice }: { invoice: Pick<InvoiceDetail, 'id' | 'pages'> }) {
  const [page, setPage] = useState(1);
  const [zoomed, setZoomed] = useState(false);
  const pages = invoice.pages;
  if (pages.length === 0) {
    return (
      <div className="desk-empty">
        <p>There is no picture of this invoice yet.</p>
        <p className="fine-print">Add a photo to read the lines automatically and to keep the paper beside them.</p>
      </div>
    );
  }
  const current = pages.find((p) => p.pageNo === page) ?? pages[0]!;
  const src = apiUrl(`api/invoices/${invoice.id}/pages/${current.pageNo}/image`);

  return (
    <figure className="desk">
      <div className={zoomed ? 'desk-frame desk-zoomed' : 'desk-frame'} tabIndex={0} aria-label="Picture of the invoice. Scroll to move around when zoomed in.">
        <img src={src} width={current.width} height={current.height} alt={`Photo of the invoice, page ${current.pageNo} of ${pages.length}`} />
      </div>
      <figcaption className="desk-tools">
        {pages.length > 1 && (
          <span className="desk-pages" role="group" aria-label="Pages">
            {pages.map((p) => (
              <button key={p.pageNo} type="button" className="chip" aria-pressed={p.pageNo === current.pageNo} onClick={() => setPage(p.pageNo)}>
                Page {p.pageNo}
              </button>
            ))}
          </span>
        )}
        <button type="button" className="link-button" aria-pressed={zoomed} onClick={() => setZoomed((z) => !z)}>
          {zoomed ? 'Fit to screen' : 'Zoom in'}
        </button>
        <a className="link-button" href={src} target="_blank" rel="noreferrer">
          Open full size<span className="visually-hidden"> (new tab)</span>
        </a>
      </figcaption>
    </figure>
  );
}
