import { ExternalLink } from '../../components/ExternalLink';

/**
 * Plain-language answers about AI keys. Anything that depends on a provider's plan (limits, prices, what they do with
 * data) is described without numbers, because those change; the page points to the provider's own terms instead.
 */
export function AiFaq() {
  return (
    <section className="panel" aria-labelledby="faq-title">
      <h2 id="faq-title">Questions about AI keys</h2>
      <div className="faq">
        <details>
          <summary>Do I need AI at all?</summary>
          <div className="answer">
            <p>
              No. Everything works without it. You can scan the QR code on an invoice for its totals and type the lines
              in yourself. AI saves the typing: it reads the photo and fills the lines in for you to check.
            </p>
            <p>You always review the lines before any stock changes.</p>
          </div>
        </details>

        <details id="faq-free-key">
          <summary>How do I get a free key?</summary>
          <div className="answer">
            <p>
              Several providers have a free plan. Plans and screens change, so what you see may differ a little from
              these steps.
            </p>
            <h3>Google Gemini (the easiest start)</h3>
            <ol>
              <li>
                Open <ExternalLink href="https://aistudio.google.com/apikey">Google AI Studio's key page</ExternalLink> and
                sign in with a Google account.
              </li>
              <li>Choose “Create API key” and copy the key.</li>
              <li>Come back here, choose Google Gemini, paste the key and press “Save and test”.</li>
            </ol>
            <h3>Groq</h3>
            <ol>
              <li>
                Open <ExternalLink href="https://console.groq.com/keys">Groq's key page</ExternalLink>, sign in and create
                a key.
              </li>
              <li>Choose Groq here and paste it. Only some Groq models can read pictures; the default is one of them.</li>
            </ol>
            <h3>OpenRouter</h3>
            <ol>
              <li>
                Open <ExternalLink href="https://openrouter.ai/keys">OpenRouter's key page</ExternalLink> and create a key.
              </li>
              <li>
                Choose OpenRouter here, paste it, and type the name of a model that accepts images. Free ones have{' '}
                <code>:free</code> at the end of the name.
              </li>
            </ol>
            <p className="fine-print">
              Free plans have limits. If you reach one the app says so: wait a while, use another provider, or type the
              invoice in.
            </p>
          </div>
        </details>

        <details>
          <summary>Which one should I choose?</summary>
          <div className="answer">
            <p>If you are not sure, start with Google Gemini. The others in short:</p>
            <ul>
              <li>Groq: very quick answers. Fewer of its models can read pictures.</li>
              <li>OpenRouter: one key that reaches many models, some of them free.</li>
              <li>Mistral: a French company, with models that can read pictures.</li>
              <li>
                Ollama: runs on your own computer, so invoices never leave it.{' '}
                <ExternalLink href="https://ollama.com/download">It is free</ExternalLink>, but needs a computer strong enough
                for a vision model.
              </li>
              <li>Other: any service that speaks the same language as OpenAI's API.</li>
            </ul>
          </div>
        </details>

        <details>
          <summary>What is sent, and who sees it?</summary>
          <div className="answer">
            <p>
              To read an invoice, the app sends the photo and a short instruction to the company you chose, and nothing
              else.
            </p>
            <p>
              What that company does with it depends on its terms and on your plan. For example,{' '}
              <ExternalLink href="https://ai.google.dev/terms">Google's terms</ExternalLink> say that on its free plan it may
              use what you send to improve its products, and that people may review it. Paid plans and other providers have
              other rules, and the rules differ by region and change over time.
            </p>
            <p>
              If your invoices are confidential, read the provider's terms first, use a paid plan, or use Ollama. This is
              general information, not legal advice.
            </p>
          </div>
        </details>

        <details>
          <summary>Where is my key kept?</summary>
          <div className="answer">
            <p>
              On the computer or server that runs this app, encrypted. It is never shown again, only its last four
              characters, and it is sent only to the provider you chose.
            </p>
            <p>
              If you move the app to another computer, copy the <code>secret.key</code> file along with your backup, or
              enter the key again.
            </p>
          </div>
        </details>

        <details>
          <summary>The test says the model cannot read pictures</summary>
          <div className="answer">
            <p>
              Some models only understand text. They connect fine but cannot read invoices. Choose a model that accepts
              images; the provider's model list says which ones do.
            </p>
          </div>
        </details>

        <details>
          <summary>It says I have used up my allowance</summary>
          <div className="answer">
            <p>
              Free plans limit how many requests you can make per minute or per day. Wait and try again, switch to another
              provider, or type the invoice lines in by hand. The limits are the provider's and they change.
            </p>
          </div>
        </details>
      </div>
      <p className="fine-print">
        Provider names belong to their owners. This project is independent and is not affiliated with or endorsed by them.
        Plans, limits and terms are theirs and can change, so check their pages for the current details.
      </p>
    </section>
  );
}
