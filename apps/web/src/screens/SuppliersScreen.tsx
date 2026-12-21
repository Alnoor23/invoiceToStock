import type { Supplier } from '@invoice-to-stock/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { useCreateSupplier, useDeleteSupplier, useSuppliers, useUpdateSupplier } from '../api';
import { Dialog } from '../components/Dialog';
import { Field, FormError } from '../components/Field';
import { Pager } from '../components/Pager';
import { useToast } from '../components/Toasts';
import { useAction, useDebounced } from '../hooks';

const PAGE_SIZE = 50;

type Dialogs = { kind: 'edit'; supplier: Supplier | null } | { kind: 'delete'; supplier: Supplier } | null;

export function SuppliersScreen() {
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const debounced = useDebounced(search);

  useEffect(() => setOffset(0), [debounced]);
  const suppliers = useSuppliers({ search: debounced, limit: PAGE_SIZE, offset });
  const data = suppliers.data;

  return (
    <section aria-labelledby="suppliers-title">
      <div className="page-head">
        <h1 id="suppliers-title" tabIndex={-1}>Suppliers</h1>
        <button type="button" className="button button-primary" onClick={() => setDialog({ kind: 'edit', supplier: null })}>
          Add supplier
        </button>
      </div>

      <div className="toolbar">
        <div className="search">
          <label htmlFor="supplier-search" className="visually-hidden">Search suppliers by name or tax number</label>
          <input id="supplier-search" type="search" placeholder="Search name or tax number" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {suppliers.isError && <FormError message={suppliers.error.message} />}
      {suppliers.isPending && <p className="empty">Loading suppliers…</p>}
      {data && data.items.length === 0 && (
        <p className="empty">{debounced ? `Nothing matches “${debounced}”.` : 'No suppliers yet. Add the companies you buy from.'}</p>
      )}

      {data && data.items.length > 0 && (
        <div className="table-wrap">
          <table className="table table-stack" role="table">
            <caption className="visually-hidden">Suppliers</caption>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">Supplier</th>
                <th role="columnheader" scope="col" className="hide-small">Tax number</th>
                <th role="columnheader" scope="col" className="col-actions"><span className="visually-hidden">Actions</span></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {data.items.map((supplier) => (
                <tr role="row" key={supplier.id}>
                  <th role="rowheader" scope="row" className="cell-name"><span className="name">{supplier.name}</span></th>
                  <td role="cell" className="hide-small">{supplier.taxId ?? 'Not set'}</td>
                  <td role="cell" className="col-actions">
                    <div className="row-actions">
                      <button type="button" className="link-button" onClick={() => setDialog({ kind: 'edit', supplier })}>
                        Edit<span className="visually-hidden"> {supplier.name}</span>
                      </button>
                      <button type="button" className="link-button link-danger" onClick={() => setDialog({ kind: 'delete', supplier })}>
                        Delete<span className="visually-hidden"> {supplier.name}</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && <Pager offset={offset} limit={PAGE_SIZE} total={data.total} onChange={setOffset} noun="Suppliers" />}

      {dialog?.kind === 'edit' && <SupplierDialog supplier={dialog.supplier} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete' && <DeleteSupplierDialog supplier={dialog.supplier} onClose={() => setDialog(null)} />}
    </section>
  );
}

function SupplierDialog({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const create = useCreateSupplier();
  const update = useUpdateSupplier();
  const action = useAction();
  const toast = useToast();
  const [name, setName] = useState(supplier?.name ?? '');
  const [taxId, setTaxId] = useState(supplier?.taxId ?? '');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const body = { name, taxId: taxId.trim() === '' ? null : taxId };
    const saved = await action.run(() => (supplier ? update.mutateAsync({ id: supplier.id, ...body }) : create.mutateAsync(body)));
    if (saved) {
      toast.success(supplier ? `Saved changes to ${saved.name}.` : `Added ${saved.name}.`);
      onClose();
    }
  };

  return (
    <Dialog title={supplier ? `Edit ${supplier.name}` : 'Add a supplier'} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" error={action.fieldError('name')}>
          {(props) => <input {...props} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />}
        </Field>
        <Field label="Tax number, NIF (optional)" hint="Used later to recognise the supplier on an invoice." error={action.fieldError('taxId')}>
          {(props) => <input {...props} value={taxId} onChange={(e) => setTaxId(e.target.value)} inputMode="numeric" autoComplete="off" />}
        </Field>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={action.pending}>
            {supplier ? 'Save changes' : 'Add supplier'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteSupplierDialog({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const remove = useDeleteSupplier();
  const action = useAction();
  const toast = useToast();

  const confirm = async () => {
    const done = await action.run(async () => {
      await remove.mutateAsync(supplier.id);
      return true;
    });
    if (done) {
      toast.success(`Deleted ${supplier.name}.`);
      onClose();
    }
  };

  return (
    <Dialog title={`Delete ${supplier.name}?`} onClose={onClose}>
      <div className="form">
        <p>This removes the supplier. Invoices already received from them stay, but are no longer linked to a supplier.</p>
        <FormError message={action.formError} />
        <div className="dialog-actions">
          <button type="button" className="button" onClick={onClose}>Cancel</button>
          <button type="button" className="button button-danger" disabled={action.pending} onClick={() => void confirm()}>
            Delete supplier
          </button>
        </div>
      </div>
    </Dialog>
  );
}
