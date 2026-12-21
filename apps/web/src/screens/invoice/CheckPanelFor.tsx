import type { InvoiceChecks } from '@invoice-to-stock/shared';
import { IssueList, Seal } from './CheckPanel';

/** The seal and the list of things to fix, together, where the lines are reviewed. */
export function CheckPanelFor({
  checks,
  qrTotalCents,
  onGoToLine,
}: {
  checks: InvoiceChecks;
  qrTotalCents: number | null;
  onGoToLine: (lineNo: number) => void;
}) {
  return (
    <div className="check-panel">
      <Seal checks={checks} qrTotalCents={qrTotalCents} />
      <IssueList issues={checks.issues} onGoToLine={onGoToLine} />
    </div>
  );
}
