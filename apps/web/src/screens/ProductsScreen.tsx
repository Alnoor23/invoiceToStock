import type { Product } from '@invoice-to-stock/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { useCreateProduct, useDeleteProduct, useProducts, useUpdateProduct } from '../api';
import { Dialog } from '../components/Dialog';
import { Field, FormError } from '../components/Field';
import { Pager } from '../components/Pager';
import { useToast } from '../components/Toasts';
import { formatQuantity, parseDecimal } from '../format';
import { useAction, useDebounced } from '../hooks';

const PAGE_SIZE = 50;

type Dialogs = { kind: 'edit'; product: Product | null } | { kind: 'delete'; product: Product } | null;

export function ProductsScreen() {
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [offset, setOffset] = useState(0);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const debounced = useDebounced(search);
  const update = useUpdateProduct();
  const toast = useToast();
  const action = useAction();

  useEffect(() => setOffset(0), [debounced, showArchived]);
  const products = useProducts({ search: debounced, includeArchived: showArchived, limit: PAGE_SIZE, offset });
  const data = products.data;

  const setArchived = async (product: Product, archived: boolean) => {
    const result = await action.run(() => update.mutateAsync({ id: product.id, archived }));
    if (result) toast.success(archived ? `Archived ${product.name}. It stays in the history and can be restored.` : `Restored ${product.name}.`);
  };

  return (
    <section aria-labelledby="products-title">
      <div className="page-head">
        <h1 id="products-title" tabIndex={-1}>Products</h1>
        <button type="button" className="button button-primary" onClick={() => setDialog({ kind: 'edit', product: null })}>
          Add product
        </button>
      </div>

      <div className="toolbar">
        <div className="search">
          <label htmlFor="product-search" className="visually-hidden">Search products by name or barcode</label>
          <input id="product-search" type="search" placeholder="Search name or barcode" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          <span>Show archived</span>
        </label>
      </div>

      <FormError message={action.formError} />
      {products.isError && <FormError message={products.error.message} />}
      {products.isPending && <p className="empty">Loading products…</p>}
      {data && data.items.length === 0 && (
        <p className="empty">{debounced ? `Nothing matches “${debounced}”.` : 'No products yet. Add one to start keeping count.'}</p>
      )}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="table table-stack" role="table">
            <caption className="visually-hidden">Products</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Product</th>
                <th role="columnheader" scope="col" className="hide-small">Unit</th>
                <th role="columnheader" scope="col" className="hide-small num">Minimum</th>
                <th role="columnheader" scope="col" className="col-actions"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((product) => (
                <tr role="row" key={product.id} className={product.archived ? 'row-archived' : undefined}>
                  <th role="rowheader" scope="row" className="cell-name">
                    <span className="name">
                      {product.name}
                      {product.archived && <span className="badge">Archived</span>}
                    </span>
                    {product.ean && <span className="meta">{product.ean}</span>}
                  </th>
                  <td role="cell" className="hide-small">{product.unit}</td>
                  <td role="cell" className="hide-small num">{product.minStock === null ? 'None' : formatQuantity(product.minStock)}</td>
                  <td role="cell" className="col-actions">
                    <div className="row-actions">
                      <button type="button" className="link-button" onClick={() => setDialog({ kind: 'edit', product })}>
                        Edit<span className="visually-hidden"> {product.name}</span>
                      </button>
                      <button type="button" className="link-button" onClick={() => void setArchived(product, !product.archived)}>
                        {product.archived ? 'Restore' : 'Archive'}<span className="visually-hidden"> {product.name}</span>
                      </button>
                      <button type="button" className="link-button link-danger" onClick={() => setDialog({ kind: 'delete', product })}>
                        Delete<span className="visually-hidden"> {product.name}</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && <Pager offset={offset} limit={PAGE_SIZE} total={data.total} onChange={setOffset} noun="Products" />}

      {dialog?.kind === 'edit' && <ProductDialog product={dialog.product} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && (
        <DeleteProductDialog
          product={dialog.product}
          onClose={() => setDialog(null)}
          onArchive={async () => {
            await setArchived(dialog.product, true);
            setDialog(null);
          }}
        />
      )}
    </section>
  );
}

function ProductDialog({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const create = useCreateProduct();
  const update = useUpdateProduct();
  const action = useAction();
  const toast = useToast();
  const [form, setForm] = useState({
    name: product?.name ?? '',
    ean: product?.ean ?? '',
    unit: product?.unit ?? 'unit',
    minStock: product?.minStock === null || product === null ? '' : String(product?.minStock ?? ''),
  });
  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    let minStock: number | null = null;
    if (form.minStock.trim() !== '') {
      minStock = parseDecimal(form.minStock);
      if (minStock === null || minStock < 0) {
        action.fail({ minStock: 'Enter a number, such as 6 or 2,5. Leave it empty for no minimum.' });
        return;
      }
    }
    const body = { name: form.name, ean: form.ean.trim() === '' ? null : form.ean, unit: form.unit, minStock };
    const saved = await action.run(() => (product ? update.mutateAsync({ id: product.id, ...body }) : create.mutateAsync(body)));
    if (saved) {
      toast.success(product ? `Saved changes to ${saved.name}.` : `Added ${saved.name}. Record its first stock from the Stock tab.`);
      onClose();
    }
  };

  return (
    <Dialog title={product ? `Edit ${product.name}` : 'Add a product'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" error={action.fieldError('name')}>
          {(props) => <input {...props} value={form.name} onChange={set('name')} autoComplete="off" />}
        </Field>
        <Field label="Barcode (optional)" hint="The number under the barcode: EAN-13, EAN-8 or UPC-A." error={action.fieldError('ean')}>
          {(props) => <input {...props} value={form.ean} onChange={set('ean')} inputMode="numeric" autoComplete="off" spellCheck={false} />}
        </Field>
        <div className="form-row">
          <Field label="Unit" hint="How you count it." error={action.fieldError('unit')}>
            {(props) => (
              <>
                <input {...props} value={form.unit} onChange={set('unit')} list="unit-options" autoComplete="off" />
                <datalist id="unit-options">
                  {['unit', 'kg', 'l', 'pack', 'box'].map((unit) => <option key={unit} value={unit} />)}
                </datalist>
              </>
            )}
          </Field>
          <Field label="Minimum stock (optional)" hint="You are warned at or below this." error={action.fieldError('minStock')}>
            {(props) => <input {...props} value={form.minStock} onChange={set('minStock')} inputMode="decimal" autoComplete="off" />}
          </Field>
        </div>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={action.pending}>
            {product ? 'Save changes' : 'Add product'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteProductDialog({ product, onClose, onArchive }: { product: Product; onClose: () => void; onArchive: () => Promise<void> }) {
  const remove = useDeleteProduct();
  const action = useAction();
  const toast = useToast();
  const hasHistory = action.error?.code === 'has_history';

  const confirm = async () => {
    const done = await action.run(async () => {
      await remove.mutateAsync(product.id);
      return true;
    });
    if (done) {
      toast.success(`Deleted ${product.name}.`);
      onClose();
    }
  };

  return (
    <Dialog title={`Delete ${product.name}?`} onClose={onClose}>
      <div className="form">
        <p>This removes the product for good.</p>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          {hasHistory ? (
            <button key="archive" type="button" className="button button-primary" onClick={() => void onArchive()}>Archive instead</button>
          ) : (
            <button key="delete" type="button" className="button button-danger" disabled={action.pending} onClick={() => void confirm()}>
              Delete product
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
