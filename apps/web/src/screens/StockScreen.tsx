import type { StockItem } from '@invoice-to-stock/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { useInsights, useMovements, useRecordMovement, useStock, useStocktake } from '../api';
import { Dialog } from '../components/Dialog';
import { Field, FormError } from '../components/Field';
import { Pager } from '../components/Pager';
import { Tag, tagState } from '../components/Tag';
import { useToast } from '../components/Toasts';
import { formatChange, formatDateTime, formatQuantity, parseDecimal, roundQuantity } from '../format';
import { useAction, useDebounced } from '../hooks';

const PAGE_SIZE = 50;

/** One line that says what the Insights tab has for today, so nobody has to open it to find out. */
function AttentionStrip() {
  const { data } = useInsights();
  if (!data) return null;
  const expiring = data.expiring.filter((item) => item.status !== 'upcoming').length;
  const parts = [
    data.reorder.length > 0 && `${data.reorder.length} to order`,
    expiring > 0 && `${expiring} ${expiring === 1 ? 'best-before date' : 'best-before dates'} close`,
    data.slow.length > 0 && `${data.slow.length} not selling`,
  ].filter((part): part is string => part !== false);
  if (parts.length === 0) return null;
  return (
    <p className="attention">
      <span>Today: {parts.join(', ')}.</span>{' '}
      <a href="#/insights">See what to do</a>
    </p>
  );
}

type Dialogs = { kind: 'move' | 'count' | 'history'; item: StockItem } | null;

export function StockScreen() {
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const debounced = useDebounced(search);

  useEffect(() => setOffset(0), [debounced, lowOnly]);
  const stock = useStock({ search: debounced, lowOnly, limit: PAGE_SIZE, offset });
  const data = stock.data;

  return (
    <section aria-labelledby="stock-title">
      <div className="page-head">
        <div>
          <h1 id="stock-title" tabIndex={-1}>
            Stock
          </h1>
          {data && (
            <p className="summary">
              {data.lowCount === 0
                ? 'Every product is above its minimum.'
                : `${data.lowCount} ${data.lowCount === 1 ? 'product needs' : 'products need'} attention.`}
            </p>
          )}
        </div>
        <a className="button button-primary" href="#/scan">
          Scan an invoice
        </a>
      </div>

      <AttentionStrip />

      <div className="toolbar">
        <div className="search">
          <label htmlFor="stock-search" className="visually-hidden">
            Search products by name or barcode
          </label>
          <input id="stock-search" type="search" placeholder="Search name or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button type="button" className="chip" aria-pressed={lowOnly} onClick={() => setLowOnly((value) => !value)}>
          Needs attention{data ? ` (${data.lowCount})` : ''}
        </button>
      </div>

      {stock.isError && <p className="form-error" role="alert">{stock.error.message}</p>}
      {stock.isPending && <p className="empty">Loading stock…</p>}

      {data && data.items.length === 0 && (
        <p className="empty">
          {debounced
            ? `Nothing matches “${debounced}”.`
            : lowOnly
              ? 'Nothing needs attention. Every product is above its minimum.'
              : 'No products yet. Add your first one on the Products tab.'}
        </p>
      )}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="table table-stack" role="table">
            <caption className="visually-hidden">Current stock for each product</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Product</th>
                <th role="columnheader" scope="col" className="col-tag">In stock</th>
                <th role="columnheader" scope="col" className="col-min hide-small num">Minimum</th>
                <th role="columnheader" scope="col" className="col-actions"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((item) => (
                <tr role="row" key={item.productId}>
                  <th role="rowheader" scope="row" className="cell-name">
                    <span className="name">{item.name}</span>
                    {item.ean && <span className="meta">{item.ean}</span>}
                  </th>
                  <td role="cell" className="col-tag">
                    <Tag quantity={item.quantity} unit={item.unit} state={tagState(item.quantity, item.low)} />
                  </td>
                  <td role="cell" className="col-min hide-small num">{item.minStock === null ? 'None' : formatQuantity(item.minStock)}</td>
                  <td role="cell" className="col-actions">
                    <div className="row-actions">
                      <button type="button" className="button button-small button-primary" onClick={() => setDialog({ kind: 'move', item })}>
                        Record change<span className="visually-hidden"> for {item.name}</span>
                      </button>
                      <button type="button" className="link-button" onClick={() => setDialog({ kind: 'count', item })}>
                        Count<span className="visually-hidden"> {item.name}</span>
                      </button>
                      <button type="button" className="link-button" onClick={() => setDialog({ kind: 'history', item })}>
                        History<span className="visually-hidden"> of {item.name}</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && <Pager offset={offset} limit={PAGE_SIZE} total={data.total} onChange={setOffset} noun="Stock" />}

      {dialog?.kind === 'move' && <MovementDialog item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'count' && <CountDialog item={dialog.item} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'history' && <HistoryDialog item={dialog.item} onClose={() => setDialog(null)} />}
    </section>
  );
}

type Direction = 'remove' | 'add';

const REASONS: Record<Direction, { value: 'sale' | 'expiry' | 'adjustment' | 'correction'; label: string }[]> = {
  remove: [
    { value: 'sale', label: 'Sale' },
    { value: 'expiry', label: 'Expired or damaged' },
    { value: 'adjustment', label: 'Lost or used' },
    { value: 'correction', label: 'Correction' },
  ],
  add: [
    { value: 'adjustment', label: 'Stock received' },
    { value: 'correction', label: 'Correction' },
  ],
};

function MovementDialog({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const record = useRecordMovement();
  const action = useAction();
  const toast = useToast();
  const [direction, setDirection] = useState<Direction>('remove');
  const [reason, setReason] = useState<(typeof REASONS)[Direction][number]['value']>('sale');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');

  const amount = parseDecimal(quantity);
  const delta = amount !== null && amount > 0 ? (direction === 'add' ? amount : -amount) : null;

  const chooseDirection = (next: Direction) => {
    setDirection(next);
    setReason(REASONS[next][0]!.value);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (delta === null) {
      action.fail({ quantity: 'Enter a number greater than zero, such as 3 or 1,5' });
      return;
    }
    const result = await action.run(() =>
      record.mutateAsync({ productId: item.productId, quantityDelta: roundQuantity(delta), reason, ...(note.trim() && { note }) }),
    );
    if (result) {
      toast.success(`Recorded ${formatChange(result.delta)} for ${item.name}. Stock is now ${formatQuantity(result.quantity)} ${item.unit}.`);
      onClose();
    }
  };

  return (
    <Dialog title={`Record a change: ${item.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="dialog-note">
          In stock now: <strong>{formatQuantity(item.quantity)} {item.unit}</strong>
        </p>
        <fieldset className="segmented">
          <legend>What happened</legend>
          <label>
            <input type="radio" name="direction" checked={direction === 'remove'} onChange={() => chooseDirection('remove')} />
            <span>Stock went out</span>
          </label>
          <label>
            <input type="radio" name="direction" checked={direction === 'add'} onChange={() => chooseDirection('add')} />
            <span>Stock came in</span>
          </label>
        </fieldset>
        <Field label="Reason" error={action.fieldError('reason')}>
          {(props) => (
            <select {...props} value={reason} onChange={(e) => setReason(e.target.value as typeof reason)}>
              {REASONS[direction].map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label={`Quantity (${item.unit})`}
          error={action.fieldError('quantity') ?? action.fieldError('quantityDelta')}
          hint={delta !== null ? `Stock will go from ${formatQuantity(item.quantity)} to ${formatQuantity(roundQuantity(item.quantity + delta))}.` : undefined}
        >
          {(props) => <input {...props} value={quantity} onChange={(e) => setQuantity(e.target.value)} inputMode="decimal" autoComplete="off" />}
        </Field>
        <Field label="Note (optional)" error={action.fieldError('note')}>
          {(props) => <input {...props} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
        </Field>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={action.pending}>Record change</button>
        </div>
      </form>
    </Dialog>
  );
}

function CountDialog({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const count = useStocktake();
  const action = useAction();
  const toast = useToast();
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');

  const amount = parseDecimal(counted);
  const valid = amount !== null && amount >= 0;
  const difference = valid ? roundQuantity(amount - item.quantity) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid) {
      action.fail({ counted: 'Enter the number you counted, such as 12 or 0' });
      return;
    }
    const result = await action.run(() =>
      count.mutateAsync({ productId: item.productId, countedQuantity: amount, ...(note.trim() && { note }) }),
    );
    if (result) {
      toast.success(
        result.delta === 0
          ? `Count saved for ${item.name}. It matches the books.`
          : `Count saved for ${item.name}. Stock changed by ${formatChange(result.delta)} to ${formatQuantity(result.quantity)} ${item.unit}.`,
      );
      onClose();
    }
  };

  return (
    <Dialog title={`Count the shelf: ${item.name}`} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="dialog-note">
          The books say: <strong>{formatQuantity(item.quantity)} {item.unit}</strong>
        </p>
        <Field
          label={`How many ${item.unit} are on the shelf?`}
          error={action.fieldError('counted') ?? action.fieldError('countedQuantity')}
          hint={
            difference === null
              ? 'Count what you can see, then enter it. The difference is recorded for you.'
              : difference === 0
                ? 'That matches the books. Nothing will change.'
                : `This will record ${formatChange(difference)} to match your count.`
          }
        >
          {(props) => <input {...props} value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="decimal" autoComplete="off" />}
        </Field>
        <Field label="Note (optional)" error={action.fieldError('note')}>
          {(props) => <input {...props} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
        </Field>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={action.pending}>Save count</button>
        </div>
      </form>
    </Dialog>
  );
}

const REASON_LABELS: Record<string, string> = {
  invoice: 'Invoice',
  sale: 'Sale',
  stocktake: 'Count',
  expiry: 'Expired or damaged',
  adjustment: 'Adjustment',
  correction: 'Correction',
};

function HistoryDialog({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const [offset, setOffset] = useState(0);
  const history = useMovements(item.productId, { limit: 15, offset });

  return (
    <Dialog title={`History: ${item.name}`} onClose={onClose} wide>
      {history.isError && <FormError message={history.error.message} />}
      {history.isPending && <p className="empty">Loading history…</p>}
      {history.data && history.data.items.length === 0 && <p className="empty">Nothing recorded for this product yet.</p>}
      {history.data && history.data.items.length > 0 && (
        <div className="table-wrap">
          <table className="table table-compact" role="table">
            <caption className="visually-hidden">Stock changes, newest first</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">When</th>
                <th role="columnheader" scope="col">Reason</th>
                <th role="columnheader" scope="col" className="num">Change</th>
                <th role="columnheader" scope="col" className="hide-small">Note</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {history.data.items.map((movement) => (
                <tr role="row" key={movement.id}>
                  <td role="cell">{formatDateTime(movement.createdAt)}</td>
                  <td role="cell">{REASON_LABELS[movement.reason] ?? movement.reason}</td>
                  <td role="cell" className={movement.quantityDelta < 0 ? 'num change-out' : 'num change-in'}>{formatChange(movement.quantityDelta)}</td>
                  <td role="cell" className="hide-small">{movement.note ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history.data && <Pager offset={offset} limit={15} total={history.data.total} onChange={setOffset} noun="History" />}
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>Close</button>
      </div>
    </Dialog>
  );
}
