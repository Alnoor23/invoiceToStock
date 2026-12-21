import type { ExpiringItem, ReorderItem, SlowItem } from '@invoice-to-stock/shared';
import { useInsightSummary, useInsights, useSettings } from '../api';
import { Tag } from '../components/Tag';
import { formatAmount, formatDate, formatDaysAgo, formatExpiry, formatLasts, formatQuantity } from '../format';

export function InsightsScreen({ demo }: { demo: boolean }) {
  const insights = useInsights();
  const data = insights.data;
  const attention = data ? data.reorder.length + data.expiring.filter((i) => i.status !== 'upcoming').length : 0;

  return (
    <section aria-labelledby="insights-title">
      <div className="page-head">
        <div>
          <h1 id="insights-title" tabIndex={-1}>
            Insights
          </h1>
          {data && (
            <p className="summary">
              {attention === 0
                ? 'Nothing needs your attention today.'
                : `${attention} ${attention === 1 ? 'thing needs' : 'things need'} your attention today.`}
            </p>
          )}
        </div>
      </div>

      {insights.isError && (
        <p className="form-error" role="alert">
          {insights.error.message}
        </p>
      )}
      {insights.isPending && <p className="empty">Working it out…</p>}

      {data && (
        <>
          <Digest demo={demo} />
          <ReorderSection items={data.reorder} />
          <ExpirySection items={data.expiring} />
          <SlowSection items={data.slow} available={data.slowAvailable} now={data.generatedAt} />
        </>
      )}
    </section>
  );
}

/** A few sentences that say what to do first. The shop's AI writes them when it has one; the demo puts them together without. */
function Digest({ demo }: { demo: boolean }) {
  const settings = useSettings();
  const summary = useInsightSummary();
  const noAi = !demo && settings.data?.ai.source === 'none';
  const canWrite = demo || (settings.data !== undefined && !noAi);

  return (
    <div className="digest">
      <h2 className="subhead">In short</h2>
      <div role="status" aria-live="polite">
        {summary.data && (
          <>
            <p className="digest-text">{summary.data.text}</p>
            <p className="fine-print">
              {summary.data.source === 'ai'
                ? 'Written by your AI from the lists below. Check it before you act on it.'
                : 'Put together from the lists below. The demo has no AI, so it does not write its own sentences.'}
            </p>
          </>
        )}
      </div>
      {summary.isError && (
        <p className="form-error" role="alert">
          {summary.error.message}
        </p>
      )}
      {canWrite && (
        <>
          <button type="button" className="button" disabled={summary.isPending} onClick={() => summary.mutate()}>
            {summary.isPending ? 'Writing…' : summary.data ? 'Write it again' : 'Write a short summary'}
          </button>
          {!demo && <p className="fine-print">Product names and quantities (never prices or invoices) are sent to your AI provider.</p>}
        </>
      )}
      {noAi && (
        <p className="fine-print">
          Want the lists below in a few sentences? Add a free AI key in <a href="#/settings">Settings</a>.
        </p>
      )}
    </div>
  );
}

function ReorderSection({ items }: { items: ReorderItem[] }) {
  // Orders go to one supplier at a time, so the list is grouped the way people place them.
  const groups = new Map<string, ReorderItem[]>();
  for (const item of items) {
    const key = item.supplierName ?? '';
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'pt')));

  return (
    <section className="insight" aria-labelledby="reorder-title">
      <h2 className="subhead" id="reorder-title">
        Order soon <span className="count">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="empty">Nothing to order. Every product is above its minimum.</p>
      ) : (
        <>
          <p className="fine-print">Products at or below their minimum, with enough suggested to last about three weeks at the current pace.</p>
          {ordered.map(([supplier, group]) => (
            <div key={supplier} className="insight-group">
              {ordered.length > 1 || supplier !== '' ? (
                <h3 className="group-title">{supplier === '' ? 'Supplier not known yet' : `Usually from ${supplier}`}</h3>
              ) : null}
              <ul className="insight-list">
                {group.map((item) => (
                  <li key={item.productId} className="insight-row">
                    <Tag quantity={item.stock} unit={item.unit} state={item.stock < 0 ? 'negative' : item.level} />
                    <div className="insight-main">
                      <p className="insight-name">{item.name}</p>
                      <p className="insight-meta">
                        {item.level === 'out' ? 'Out of stock' : `Minimum ${formatQuantity(item.minStock)}`}
                        {'. '}
                        {item.daysLeft !== null && item.level !== 'out'
                          ? `${formatLasts(item.daysLeft)} at the current pace.`
                          : item.soldLast30 > 0
                            ? `Sold ${formatAmount(item.soldLast30, item.unit)} in the last 30 days.`
                            : 'Nothing sold in the last 30 days.'}
                      </p>
                    </div>
                    <p className="insight-action insight-order">
                      <span className="order-label">Order</span>
                      <span>
                        <span className="order-amount">{formatQuantity(item.suggested)}</span>
                        {item.unit !== 'unit' && <span className="order-unit"> {item.unit}</span>}
                      </span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function ExpirySection({ items }: { items: ExpiringItem[] }) {
  return (
    <section className="insight" aria-labelledby="expiry-title">
      <h2 className="subhead" id="expiry-title">
        Best-before dates <span className="count">{items.length}</span>
      </h2>
      {items.length === 0 ? (
        <p className="empty">Nothing expires in the next 30 days. Best-before dates from your invoices show up here.</p>
      ) : (
        <>
          <p className="fine-print">
            Quantities are estimates. The app assumes you sell the stock that expires first, because it cannot see which packs left the shelf.
          </p>
          <ul className="insight-list">
            {items.map((item) => (
              <li key={`${item.productId}-${item.expiryDate}`} className="insight-row insight-row-two">
                <div className="insight-main">
                  <p className="insight-name">{item.name}</p>
                  <p className="insight-meta">
                    About {formatAmount(item.quantity, item.unit)} left, best before {formatDate(item.expiryDate)}.
                  </p>
                </div>
                <p className="insight-action">
                  <span className={`when when-${item.status}`}>{formatExpiry(item.daysLeft)}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function SlowSection({ items, available, now }: { items: SlowItem[]; available: boolean; now: string }) {
  return (
    <section className="insight" aria-labelledby="slow-title">
      <h2 className="subhead" id="slow-title">
        Not selling {available && <span className="count">{items.length}</span>}
      </h2>
      {!available ? (
        <p className="empty">
          Slow sellers show up here once sales or stocktakes are recorded. Deliveries alone cannot show what is not selling. Count the shelf now and then on the Stock tab, or record sales as they happen.
        </p>
      ) : items.length === 0 ? (
        <p className="empty">Everything on the shelf is selling at a healthy pace.</p>
      ) : (
        <>
          <p className="fine-print">On the shelf for over a month and either not sold at all, or more than three months of stock at the current pace. A small discount or a spot near the till can help.</p>
          <ul className="insight-list">
            {items.map((item) => (
              <li key={item.productId} className="insight-row insight-row-two">
                <div className="insight-main">
                  <p className="insight-name">{item.name}</p>
                  <p className="insight-meta">
                    {formatAmount(item.stock, item.unit)} on the shelf.{' '}
                    {item.daysOfStock === null
                      ? item.lastSoldAt
                        ? `None sold in 30 days. Last sold ${formatDaysAgo(item.lastSoldAt, now)}.`
                        : 'No sale recorded yet.'
                      : `Sold ${formatAmount(item.soldLast30, item.unit)} in 30 days.`}
                  </p>
                </div>
                <p className="insight-action">
                  <span className="when when-slow">{item.daysOfStock === null ? 'Not moving' : `${item.daysOfStock} days of stock`}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
