import {
  AI_PROVIDER_INFO,
  type AiProvider,
  type AiSettingsUpdate,
  type AiTestResult,
  type Settings,
} from '@invoice-to-stock/shared';
import { useState, type FormEvent } from 'react';
import { useRemoveAi, useSaveAi, useTestAi } from '../../api';
import { Field, FormError } from '../../components/Field';
import { useToast } from '../../components/Toasts';
import { useAction } from '../../hooks';

type Ai = Settings['ai'];

interface Form {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
}

const ORDER: AiProvider[] = ['none', 'gemini', 'groq', 'openrouter', 'mistral', 'ollama', 'openai-compatible'];

const providerLabel = (provider: AiProvider): string =>
  provider === 'none' ? 'No AI: I will type invoices in myself' : AI_PROVIDER_INFO[provider].label;

/** The form for a provider, starting from what is saved when it is the same provider and from sensible defaults otherwise. */
function formFor(provider: AiProvider, saved: Pick<Ai, 'provider' | 'model' | 'baseUrl'>): Form {
  if (provider === 'none') return { provider, model: '', baseUrl: '', apiKey: '' };
  const info = AI_PROVIDER_INFO[provider];
  const same = saved.provider === provider;
  return {
    provider,
    model: (same ? saved.model : null) ?? info.defaultModel,
    baseUrl: (same ? saved.baseUrl : null) ?? info.baseUrl ?? '',
    apiKey: '',
  };
}

function describeCurrent(ai: Ai): string {
  if (ai.source === 'none') return 'AI is off. You can still scan the QR code on an invoice and type the lines in by hand.';
  const info = AI_PROVIDER_INFO[ai.provider as Exclude<AiProvider, 'none'>];
  const model = ai.model ? ` (${ai.model})` : '';
  if (ai.source === 'server') {
    return `Using the setup this server was started with: ${info.label}${model}. Saving here replaces it for your shop.`;
  }
  const key = ai.keyLast4 ? `, key ending in ${ai.keyLast4}` : '';
  return `Using ${info.label}${model}${key}.`;
}

function openFreeKeyHelp() {
  const details = document.getElementById('faq-free-key');
  if (!(details instanceof HTMLDetailsElement)) return;
  details.open = true;
  details.scrollIntoView({ block: 'start' });
  details.querySelector('summary')?.focus();
}

export function AiSection({ settings }: { settings: Settings }) {
  const { ai } = settings;

  if (ai.locked === 'demo') {
    return (
      <section className="panel" aria-labelledby="ai-title">
        <h2 id="ai-title">AI invoice reading</h2>
        <p className="note">
          This demo reads its three sample invoices from saved results, so no AI key is needed and none can be entered
          here. In your own copy of the app, this is where you add one.
        </p>
      </section>
    );
  }

  return <AiForm ai={ai} />;
}

function AiForm({ ai }: { ai: Ai }) {
  const save = useSaveAi();
  const remove = useRemoveAi();
  const test = useTestAi();
  const saveAction = useAction();
  const testAction = useAction();
  const toast = useToast();

  const [form, setForm] = useState<Form>(() => formFor(ai.provider, ai));
  const [result, setResult] = useState<AiTestResult | null>(null);

  const info = form.provider === 'none' ? null : AI_PROVIDER_INFO[form.provider];
  const keyIsSavedHere = ai.hasKey && ai.provider === form.provider;
  const busy = saveAction.pending || testAction.pending || remove.isPending;

  const set = (name: keyof Form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((current) => ({ ...current, [name]: event.target.value }));

  const choose = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setResult(null);
    setForm(formFor(event.target.value as AiProvider, ai));
  };

  const runTest = async () => {
    setResult(null);
    const outcome = await testAction.run(() => test.mutateAsync());
    if (outcome) setResult(outcome);
  };

  const submit = async (withTest: boolean) => {
    const body: AiSettingsUpdate = { provider: form.provider };
    if (info) {
      if (form.model.trim()) body.model = form.model.trim();
      if (info.editableBaseUrl && form.baseUrl.trim()) body.baseUrl = form.baseUrl.trim();
      if (form.apiKey.trim()) body.apiKey = form.apiKey.trim();
    }
    const saved = await saveAction.run(() => save.mutateAsync(body));
    if (!saved) return;
    setForm((current) => ({ ...current, apiKey: '' }));
    toast.success(form.provider === 'none' ? 'AI turned off' : 'AI settings saved');
    if (withTest && form.provider !== 'none') await runTest();
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(true);
  };

  const removeSaved = async () => {
    try {
      await remove.mutateAsync();
      setResult(null);
      setForm(formFor('none', ai));
      toast.success('Saved AI setup removed');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not remove it. Try again.');
    }
  };

  const keyHint = !info
    ? undefined
    : keyIsSavedHere
      ? ai.keyLast4
        ? `A key ending in ${ai.keyLast4} is saved. Leave this empty to keep it, or paste a new one to replace it.`
        : 'This server already has a key. Paste one here to use your own instead.'
      : info.needsKey
        ? `Paste the key from ${info.label}. It is stored encrypted and never shown again.`
        : 'Optional. Most setups that run on your own computer need no key.';

  return (
    <section className="panel" aria-labelledby="ai-title">
      <h2 id="ai-title">AI invoice reading</h2>
      <p>{describeCurrent(ai)}</p>

      <form className="form form-inset" onSubmit={onSubmit} noValidate aria-label="AI settings">
        <Field label="Provider" error={saveAction.fieldError('provider')}>
          {(props) => (
            <select {...props} value={form.provider} onChange={choose}>
              {ORDER.map((provider) => (
                <option key={provider} value={provider}>
                  {providerLabel(provider)}
                </option>
              ))}
            </select>
          )}
        </Field>

        {info && (
          <>
            <Field label="Model" hint={info.modelHint} error={saveAction.fieldError('model')}>
              {(props) => (
                <input {...props} value={form.model} onChange={set('model')} autoComplete="off" spellCheck={false} />
              )}
            </Field>

            {info.editableBaseUrl && (
              <Field
                label="Address"
                hint="Where the service answers. On Docker, a program on this computer is at host.docker.internal, not localhost."
                error={saveAction.fieldError('baseUrl')}
              >
                {(props) => (
                  <input
                    {...props}
                    value={form.baseUrl}
                    onChange={set('baseUrl')}
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                  />
                )}
              </Field>
            )}

            <Field label="API key" hint={keyHint} error={saveAction.fieldError('apiKey')}>
              {(props) => (
                <input
                  {...props}
                  type="password"
                  value={form.apiKey}
                  onChange={set('apiKey')}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={keyIsSavedHere && ai.keyLast4 ? `Saved, ending in ${ai.keyLast4}` : undefined}
                />
              )}
            </Field>

            {info.needsKey && !keyIsSavedHere && (
              <p>
                <button type="button" className="link-button" onClick={openFreeKeyHelp}>
                  No key yet? See how to get a free one
                </button>
              </p>
            )}
          </>
        )}

        <FormError message={saveAction.formError} />

        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {info ? (testAction.pending ? 'Testing…' : 'Save and test') : 'Save'}
          </button>
          {info && (
            <button type="button" className="button" disabled={busy} onClick={() => void submit(false)}>
              Save without testing
            </button>
          )}
        </div>
      </form>

      <div className="test-area" aria-busy={testAction.pending}>
        {result && <TestResult result={result} />}
        <FormError message={testAction.formError} />
        {ai.source !== 'none' && (
          <div>
            <button type="button" className="button button-small button-quiet" disabled={busy} onClick={() => void runTest()}>
              Test the current setup
            </button>
          </div>
        )}
      </div>

      {ai.source === 'workspace' && (
        <div>
          <button type="button" className="link-button link-danger" disabled={busy} onClick={() => void removeSaved()}>
            Remove the saved setup and key
          </button>
        </div>
      )}
    </section>
  );
}

function TestResult({ result }: { result: AiTestResult }) {
  const kind = !result.ok ? 'bad' : result.vision ? 'ok' : 'warn';
  const label = { ok: 'Works', warn: 'Check this', bad: 'Not working' }[kind];
  return (
    <p className={`test-result test-${kind}`} role="status">
      <strong>{label}.</strong> {result.message}
      <span className="fine-print"> ({result.latencyMs} ms)</span>
    </p>
  );
}
