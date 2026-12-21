import type { Settings } from '@invoice-to-stock/shared';
import { useState, type FormEvent } from 'react';
import { useUpdateShop } from '../../api';
import { Field, FormError } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { useAction } from '../../hooks';

export function ShopSection({ settings }: { settings: Settings }) {
  const update = useUpdateShop();
  const action = useAction();
  const toast = useToast();
  const [name, setName] = useState(settings.shop.name);
  const unchanged = name.trim() === settings.shop.name;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await action.run(() => update.mutateAsync({ name }));
    if (saved) {
      setName(saved.shop.name);
      toast.success('Shop name saved');
    }
  };

  return (
    <form className="panel form" onSubmit={submit} noValidate aria-labelledby="shop-title">
      <h2 id="shop-title">Shop</h2>
      <Field label="Shop name" hint="Shown at the top of every page." error={action.fieldError('name')}>
        {(props) => (
          <input {...props} value={name} onChange={(event) => setName(event.target.value)} autoComplete="organization" maxLength={120} />
        )}
      </Field>
      <FormError message={action.formError} />
      <div>
        <button type="submit" className="button button-primary" disabled={action.pending || unchanged}>
          Save name
        </button>
      </div>
    </form>
  );
}
