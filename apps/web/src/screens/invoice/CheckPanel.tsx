import type { InvoiceChecks, InvoiceIssue } from '@invoice-to-stock/shared';
import { formatEuros } from '../../format';

/**
 * The answer to "can I trust these lines?". The seal is the one loud element on the review screen: it says in words
 * whether the lines add up to the totals printed in the invoice's own QR code.
 */
export function Seal({ checks, qrTotalCents }: { checks: InvoiceChecks; qrTotalCents: number | null }) {
  const verification = checks.verification;
  if (!verification) {
    return (
      <div className="seal seal-none" role="status">
        <p className="seal-title">No invoice code scanned</p>
        <p>Without the QR code, the lines cannot be checked against the printed total. Compare them with the picture yourself, or add a photo that shows the code.</p>
      </div>
    );
  }
  if (verification.status === 'match') {
    return (
      <div className="seal seal-ok" role="status">
        <p className="seal-title">Matches the invoice code</p>
        <p>
          The lines and VAT come to {qrTotalCents !== null ? formatEuros(qrTotalCents) : 'the total'}, the same as the QR code printed on the invoice, at every VAT rate.
        </p>
      </div>
    );
  }
  if (verification.status === 'mismatch') {
    return (
      <div className="seal seal-warn" role="status">
        <p className="seal-title">Does not match the invoice code</p>
        <ul>
          {verification.checks
            .filter((check) => !check.ok)
            .map((check) => (
              <li key={check.message}>{check.message}</li>
            ))}
        </ul>
        <p>Compare the lines with the picture. A missing line or a misread price is the usual cause.</p>
      </div>
    );
  }
  return (
    <div className="seal seal-none" role="status">
      <p className="seal-title">Not checked yet</p>
      <p>{verification.checks[0]?.message ?? 'Add the lines to check them against the invoice code.'}</p>
    </div>
  );
}

const GROUPS: { severity: InvoiceIssue['severity']; title: string }[] = [
  { severity: 'error', title: 'To fix before adding to stock' },
  { severity: 'warning', title: 'Worth a look' },
  { severity: 'info', title: 'For your information' },
];

export function IssueList({ issues, onGoToLine }: { issues: InvoiceIssue[]; onGoToLine: (lineNo: number) => void }) {
  // The seal already explains a mismatch in full, so it is not repeated here.
  const shown = issues.filter((issue) => issue.code !== 'qr_mismatch' && issue.code !== 'qr_unverified' && issue.code !== 'no_qr');
  if (shown.length === 0) return null;
  return (
    <div className="issues" id="invoice-issues" tabIndex={-1}>
      {GROUPS.map(({ severity, title }) => {
        const items = shown.filter((issue) => issue.severity === severity);
        if (items.length === 0) return null;
        return (
          <section key={severity} className={`issue-group issue-${severity}`} aria-label={title}>
            <h3>{title}</h3>
            <ul>
              {items.map((issue, i) => (
                <li key={`${issue.code}-${issue.lineNo ?? ''}-${i}`}>
                  {issue.message}
                  {issue.lineNo !== undefined && (
                    <>
                      {' '}
                      <button type="button" className="link-button" onClick={() => onGoToLine(issue.lineNo!)}>
                        Go to line {issue.lineNo}
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
