import { isValidGtin, type Product } from '@invoice-to-stock/shared';
import { useState, type FormEvent } from 'react';
import { useCreateProduct, useProducts } from '../api';
import { useAction, useDebounced } from '../hooks';
import { Dialog } from './Dialog';
import { Field, FormError } from './Field';

export interface PickerLine {
  description: string;
  ean: string;
  unit: string;
}

/** How the invoice counts it, as the stock unit to suggest: weighed and poured goods keep their unit, the rest are counted. */
export function suggestUnit(invoiceUnit: string): string {
  const unit = invoiceUnit.trim().toLowerCase();
  if (unit === 'kg' || unit === 'l') return unit;
  if (unit === 'lt' || unit === 'litro' || unit === 'litros') return 'l';
  return 'unit';
}

/** The first words of a description make a good first search: "LEITE UHT M/GORDO MIMOSA 1L" finds the milks. */
const firstWords = (text: string): string => text.trim().split(/\s+/).slice(0, 2).join(' ');

/**
 * Choose which of the shop's products an invoice line is, or add it as a new product. A full-screen sheet on phones
 * and a dialog on larger screens, so there is room for a search box and a short list.
 */
export function ProductPickerDialog({
  line,
  currentId,
  onPick,
  onClose,
}: {
  line: PickerLine;
  currentId: string | null;
  onPick: (product: Pick<Product, 'id' | 'name'> | null) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState(firstWords(line.description));
  const [creating, setCreating] = useState(false);
  const debounced = useDebounced(search, 200);
  const results = useProducts({ search: debounced, limit: 8 });

  if (creating) {
    return <NewProductDialog line={line} onBack={() => setCreating(false)} onCreated={onPick} onClose={onClose} />;
  }

  const items = results.data?.items ?? [];
  return (
    <Dialog title="Choose the product" onClose={onClose}>
      <div className="form">
        <p className="dialog-note">
          For the invoice line <strong>{line.description || 'without a name'}</strong>.
        </p>
        <div className="field">
          <label htmlFor="picker-search">Search your products</label>
          <input id="picker-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
        </div>
        <p className="visually-hidden" role="status">
          {results.isPending ? 'Searching' : `${results.data?.total ?? 0} products found`}
        </p>
        {results.isError && <FormError message={results.error.message} />}
        {results.data && items.length === 0 && <p className="empty">Nothing matches “{debounced}”.</p>}
        {items.length > 0 && (
          <ul className="pick-list">
            {items.map((product) => (
              <li key={product.id}>
                <button type="button" className="pick" aria-current={product.id === currentId ? 'true' : undefined} onClick={() => onPick(product)}>
                  <span className="name">{product.name}</span>
                  <span className="meta">
                    {product.unit}
                    {product.ean ? ` · ${product.ean}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {results.data && results.data.total > items.length && <p className="fine-print">Showing the first {items.length}. Type more to narrow it down.</p>}
        <div className="dialog-actions dialog-actions-split">
          {currentId && (
            <button type="button" className="link-button link-danger" onClick={() => onPick(null)}>
              Unlink this product
            </button>
          )}
          <button type="button" className="button button-primary" onClick={() => setCreating(true)}>
            Add as a new product
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function NewProductDialog({
  line,
  onBack,
  onCreated,
  onClose,
}: {
  line: PickerLine;
  onBack: () => void;
  onCreated: (product: Pick<Product, 'id' | 'name'>) => void;
  onClose: () => void;
}) {
  const create = useCreateProduct();
  const action = useAction();
  const [form, setForm] = useState({
    name: line.description.trim(),
    ean: isValidGtin(line.ean.replace(/\s+/g, '')) ? line.ean.replace(/\s+/g, '') : '',
    unit: suggestUnit(line.unit),
  });
  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await action.run(() =>
      create.mutateAsync({ name: form.name, ean: form.ean.trim() === '' ? null : form.ean, unit: form.unit, minStock: null }),
    );
    if (saved) onCreated(saved);
  };

  return (
    <Dialog title="Add a new product" onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" hint="How you want it to appear in your stock list." error={action.fieldError('name')}>
          {(props) => <input {...props} value={form.name} onChange={set('name')} autoComplete="off" />}
        </Field>
        <Field label="Barcode (optional)" hint="The number under the barcode. Later invoices with this barcode link to it by themselves." error={action.fieldError('ean')}>
          {(props) => <input {...props} value={form.ean} onChange={set('ean')} inputMode="numeric" autoComplete="off" spellCheck={false} />}
        </Field>
        <Field label="Unit" hint="How you count it in stock: unit, kg or l." error={action.fieldError('unit')}>
          {(props) => <input {...props} value={form.unit} onChange={set('unit')} autoComplete="off" />}
        </Field>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onBack}>Back to the list</button>
          <button type="submit" className="button button-primary" disabled={action.pending}>Add and use it</button>
        </div>
      </form>
    </Dialog>
  );
}
