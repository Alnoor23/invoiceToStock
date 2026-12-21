import { useState, type FormEvent } from 'react';
import { PASSWORD_MIN_LENGTH } from '@invoice-to-stock/shared';
import { useLogin, useSetup, useStartDemo } from '../api';
import { Field, FormError } from '../components/Field';
import { Tag } from '../components/Tag';
import { useAction } from '../hooks';

function AuthFrame({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <main className="auth" id="content">
      <p className="wordmark">Invoice to Stock</p>
      <h1>{title}</h1>
      {intro && <p className="lead">{intro}</p>}
      {children}
    </main>
  );
}

export function SetupScreen() {
  const setup = useSetup();
  const action = useAction();
  const [form, setForm] = useState({ setupCode: '', shopName: '', email: '', password: '' });
  const set = (name: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run(() => setup.mutateAsync(form));
  };

  return (
    <AuthFrame
      title="Set up your shop"
      intro="This is a new installation. Create the owner account to start. The setup code is printed in the server log, which proves you control the server."
    >
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Setup code" hint="Looks like ABCD-EFGH-JKLM. Find it in the output of the server (docker compose logs app)." error={action.fieldError('setupCode')}>
          {(props) => <input {...props} value={form.setupCode} onChange={set('setupCode')} autoComplete="off" autoCapitalize="characters" spellCheck={false} />}
        </Field>
        <Field label="Shop name" error={action.fieldError('shopName')}>
          {(props) => <input {...props} value={form.shopName} onChange={set('shopName')} autoComplete="organization" />}
        </Field>
        <Field label="Your email" error={action.fieldError('email')}>
          {(props) => <input {...props} type="email" value={form.email} onChange={set('email')} autoComplete="username" />}
        </Field>
        <Field label="Password" hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few words in a row works well.`} error={action.fieldError('password')}>
          {(props) => <input {...props} type="password" value={form.password} onChange={set('password')} autoComplete="new-password" />}
        </Field>
        <FormError message={action.formError} />
        <button type="submit" className="button button-primary" disabled={action.pending}>
          {action.pending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthFrame>
  );
}

export function LoginScreen() {
  const login = useLogin();
  const action = useAction();
  const [form, setForm] = useState({ email: '', password: '' });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action.run(() => login.mutateAsync(form));
  };

  return (
    <AuthFrame title="Sign in">
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Email" error={action.fieldError('email')}>
          {(props) => (
            <input {...props} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="username" />
          )}
        </Field>
        <Field label="Password" error={action.fieldError('password')}>
          {(props) => (
            <input {...props} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
          )}
        </Field>
        <FormError message={action.formError} />
        <button type="submit" className="button button-primary" disabled={action.pending}>
          {action.pending ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="field-hint">
          Forgot your password? On the server, run <code>docker compose exec app node apps/api/dist/cli.js reset-password you@example.com</code>
        </p>
      </form>
    </AuthFrame>
  );
}

export function DemoLanding() {
  const start = useStartDemo();
  const action = useAction();

  return (
    <main className="landing" id="content">
      <p className="wordmark">Invoice to Stock</p>
      <h1>A stock book for a small shop</h1>
      <p className="lead">
        See what is on the shelf, record sales and deliveries, and count the shelf when something looks wrong. Every change is
        written to a ledger that cannot be edited afterwards.
      </p>

      <div className="landing-tags" aria-label="Examples of how stock is shown">
        <figure>
          <Tag quantity={58} unit="unit" state="ok" />
          <figcaption>Leite meio-gordo 1 L</figcaption>
        </figure>
        <figure>
          <Tag quantity={4} unit="unit" state="low" />
          <figcaption>Pão de forma</figcaption>
        </figure>
        <figure>
          <Tag quantity={0} unit="unit" state="out" />
          <figcaption>Cerveja lager 33 cl</figcaption>
        </figure>
      </div>

      <div className="landing-action">
        <button type="button" className="button button-primary button-large" disabled={action.pending} onClick={() => void action.run(() => start.mutateAsync())}>
          {action.pending ? 'Opening the shop…' : 'Open the demo shop'}
        </button>
        <p className="field-hint">
          It is a made-up shop with 16 products and two weeks of sales. Nothing to sign up for. It deletes itself after a couple of
          hours, or sooner when you end the demo.
        </p>
        <FormError message={action.formError} />
      </div>
    </main>
  );
}
