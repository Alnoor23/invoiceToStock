import type { InvoiceSummary } from '@invoice-to-stock/shared';
import { formatDate, formatEuros } from '../../format';

/** Whether the lines were checked against the invoice's own QR code, in words (never colour alone). */
export function VerifiedMark({ verified }: { verified: boolean | null }) {
  if (verified === true) return <span className="mark mark-ok">Matches the code</span>;
  if (verified === false) return <span className="mark mark-warn">Does not match</span>;
  return <span className="mark">Not checked</span>;
}

export function InvoiceRow({ invoice, action }: { invoice: InvoiceSummary; action?: React.ReactNode }) {
  const title = invoice.supplierName ?? 'Supplier not known yet';
  return (
    <li className="invoice-row">
      <a href={`#/scan/${invoice.id}`} className="invoice-link">
        <span className="name">{title}</span>
        <span className="meta">
          {[invoice.docNumber, invoice.issueDate ? formatDate(invoice.issueDate) : null, `${invoice.lineCount} ${invoice.lineCount === 1 ? 'line' : 'lines'}`]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </a>
      <span className="invoice-side">
        {invoice.grossCents !== null && <span className="amount">{formatEuros(invoice.grossCents)}</span>}
        <VerifiedMark verified={invoice.verified} />
      </span>
      {action}
    </li>
  );
}
