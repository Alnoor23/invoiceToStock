import { PASSWORD_MIN_LENGTH } from '@invoice-to-stock/shared';
import { useState, type FormEvent } from 'react';
import { useChangePassword, useLogout, type Authenticated } from '../../api';
import { Field, FormError } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { formatDateTime } from '../../format';
import { useAction } from '../../hooks';

export function AccountSection({ session }: { session: Authenticated }) {
  const logout = useLogout();
  const isDemo = session.user.role === 'demo';

  return (
    <section className="panel" aria-labelledby="account-title">
      <h2 id="account-title">Account</h2>

      <dl className="facts">
        {session.user.email && (
          <div>
            <dt>Signed in as</dt>
            <dd>{session.user.email}</dd>
          </div>
        )}
        {session.workspace.expiresAt && (
          <div>
            <dt>This demo is deleted</dt>
            <dd>{formatDateTime(session.workspace.expiresAt)}</dd>
          </div>
        )}
      </dl>

      {isDemo ? (
        <>
          <p>Ending the demo deletes this shop and everything you added to it, right away.</p>
          <button type="button" className="button button-danger" disabled={logout.isPending} onClick={() => logout.mutate()}>
            End demo and delete this shop
          </button>
        </>
      ) : (
        <>
          <ChangePassword />
          <div>
            <button type="button" className="button" disabled={logout.isPending} onClick={() => logout.mutate()}>
              Sign out
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function ChangePassword() {
  const change = useChangePassword();
  const action = useAction();
  const toast = useToast();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', repeat: '' });
  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (form.newPassword !== form.repeat) {
      action.fail({ repeat: 'The two new passwords are different' });
      return;
    }
    const done = await action.run(async () => {
      await change.mutateAsync({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      return true;
    });
    if (done) {
      setForm({ currentPassword: '', newPassword: '', repeat: '' });
      toast.success('Password changed. Any other devices were signed out.');
    }
  };

  return (
    <form className="form form-inset" onSubmit={submit} noValidate aria-labelledby="password-title">
      <h3 id="password-title">Change password</h3>
      <Field label="Current password" error={action.fieldError('currentPassword')}>
        {(props) => <input {...props} type="password" value={form.currentPassword} onChange={set('currentPassword')} autoComplete="current-password" />}
      </Field>
      <Field label="New password" hint={`At least ${PASSWORD_MIN_LENGTH} characters.`} error={action.fieldError('newPassword')}>
        {(props) => <input {...props} type="password" value={form.newPassword} onChange={set('newPassword')} autoComplete="new-password" />}
      </Field>
      <Field label="New password again" error={action.fieldError('repeat')}>
        {(props) => <input {...props} type="password" value={form.repeat} onChange={set('repeat')} autoComplete="new-password" />}
      </Field>
      <FormError message={action.formError} />
      <div>
        <button type="submit" className="button button-primary" disabled={action.pending}>Change password</button>
      </div>
    </form>
  );
}
