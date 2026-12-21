import { ALL_VAT_RATES, type InvoiceIssue } from '@invoice-to-stock/shared';
import { useId } from 'react';
import { parseDecimal } from '../../format';
import type { LineErrors, LineForm } from './form';

function matchNote(line: LineForm): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  if (line.skipped) return { text: 'Skipped: not added to stock', tone: 'warn' };
  if (!line.productId) return { text: 'No product chosen yet', tone: 'bad' };
  switch (line.matchMethod) {
    case 'ean':
      return { text: 'Found by barcode', tone: 'ok' };
    case 'supplier_code':
      return { text: 'Found by the supplier’s code', tone: 'ok' };
    case 'manual':
      return { text: 'Chosen by you', tone: 'ok' };
    default:
      return line.confirmed ? { text: 'Suggested from the name, and confirmed', tone: 'ok' } : { text: 'Suggested from the name. Is it right?', tone: 'warn' };
  }
}

interface Props {
  line: LineForm;
  /** Position in the list, starting at 1. */
  number: number;
  errors: LineErrors | null;
  issues: InvoiceIssue[];
  /** Posted invoices are shown, not edited. */
  readOnly?: boolean;
  onChange: (patch: Partial<LineForm>) => void;
  onChoose: () => void;
  onRemove: () => void;
}

function Cell({ label, error, hint, className, children }: { label: string; error?: string | undefined; hint?: string; className?: string; children: (id: string, describedBy: string | undefined, invalid: true | undefined) => React.ReactNode }) {
  const id = useId();
  const note = error ? `${id}-e` : hint ? `${id}-h` : undefined;
  return (
    <div className={`cell${className ? ` ${className}` : ''}${error ? ' cell-invalid' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, note, error ? true : undefined)}
      {error ? <p className="field-error" id={`${id}-e`}>{error}</p> : hint ? <p className="field-hint" id={`${id}-h`}>{hint}</p> : null}
    </div>
  );
}

/** One invoice line: what it says, which product it is, and how much of it arrives. */
export function LineCard({ line, number, errors, issues, readOnly = false, onChange, onChoose, onRemove }: Props) {
  const titleId = useId();
  const note = matchNote(line);
  const rate = parseDecimal(line.vatRate);
  const rates = rate !== null && !ALL_VAT_RATES.includes(rate) ? [...ALL_VAT_RATES, rate].sort((a, b) => a - b) : ALL_VAT_RATES;
  const text = (name: keyof LineForm) => ({
    value: String(line[name] ?? ''),
    disabled: readOnly,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange({ [name]: event.target.value } as Partial<LineForm>),
  });

  return (
    <li className={`line${line.skipped ? ' line-skipped' : ''}`} id={`line-${number}`} tabIndex={-1} aria-labelledby={titleId}>
      <div className="line-head">
        <span className="line-no" aria-hidden="true">{number}</span>
        <h3 id={titleId} className="visually-hidden">Line {number}: {line.description || 'no description'}</h3>
        <Cell label="Description" error={errors?.description} className="cell-wide">
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('description')} autoComplete="off" />}
        </Cell>
      </div>

      <div className="line-product">
        <span className={`mark mark-${note.tone}`}>{note.text}</span>
        <span className="product-name">{line.productName ?? ''}</span>
        {!readOnly && (
          <span className="line-product-actions">
            {line.productId && !line.skipped && !line.confirmed && line.matchMethod === 'fuzzy' && (
              <button type="button" className="button button-small button-primary" onClick={() => onChange({ confirmed: true })}>
                Yes, this one<span className="visually-hidden"> for line {number}</span>
              </button>
            )}
            {!line.skipped && (
              <button type="button" className="button button-small" onClick={onChoose}>
                {line.productId ? 'Change product' : 'Choose or add product'}<span className="visually-hidden"> for line {number}</span>
              </button>
            )}
          </span>
        )}
      </div>

      <div className="line-numbers">
        <Cell label="Quantity" error={errors?.quantity}>
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('quantity')} inputMode="decimal" autoComplete="off" />}
        </Cell>
        <Cell label="Unit">
          {(id) => <input id={id} {...text('unit')} autoComplete="off" />}
        </Cell>
        <Cell label="Price each (€)" error={errors?.unitPrice}>
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('unitPrice')} inputMode="decimal" autoComplete="off" />}
        </Cell>
        <Cell label="VAT %" error={errors?.vatRate}>
          {(id, describedBy, invalid) => (
            <select id={id} aria-describedby={describedBy} aria-invalid={invalid} value={line.vatRate === '' ? '' : String(rate ?? '')} disabled={readOnly} onChange={(e) => onChange({ vatRate: e.target.value })}>
              <option value="">Not shown</option>
              {rates.map((r) => (
                <option key={r} value={String(r)}>{r}%</option>
              ))}
            </select>
          )}
        </Cell>
        <Cell label="Line total (€)" error={errors?.lineTotal}>
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('lineTotal')} inputMode="decimal" autoComplete="off" />}
        </Cell>
        <Cell label="Units per pack" error={errors?.packSize} hint="A box of 12: type 12">
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('packSize')} inputMode="decimal" autoComplete="off" />}
        </Cell>
        <Cell label="Best before" error={errors?.expiryDate}>
          {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} type="date" {...text('expiryDate')} />}
        </Cell>
      </div>

      <details className="line-more">
        <summary>Codes</summary>
        <div className="line-numbers">
          <Cell label="Supplier’s code">
            {(id) => <input id={id} {...text('supplierCode')} autoComplete="off" spellCheck={false} />}
          </Cell>
          <Cell label="Barcode" error={errors?.ean}>
            {(id, describedBy, invalid) => <input id={id} aria-describedby={describedBy} aria-invalid={invalid} {...text('ean')} inputMode="numeric" autoComplete="off" spellCheck={false} />}
          </Cell>
        </div>
      </details>

      {issues.filter((i) => i.severity !== 'error' || i.code === 'line_invalid').map((issue, i) => (
        <p key={`${issue.code}-${i}`} className={`line-issue line-issue-${issue.severity}`}>{issue.message}</p>
      ))}

      {!readOnly && (
        <div className="line-actions">
          <button type="button" className="link-button" onClick={() => onChange({ skipped: !line.skipped, confirmed: false })}>
            {line.skipped ? 'Add this line to stock' : 'Skip this line'}<span className="visually-hidden"> (line {number})</span>
          </button>
          <button type="button" className="link-button link-danger" onClick={onRemove}>
            Remove<span className="visually-hidden"> line {number}</span>
          </button>
        </div>
      )}
    </li>
  );
}
