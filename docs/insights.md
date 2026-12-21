# Insights

The Insights tab turns the stock history into three short lists. Nothing here needs AI: the lists come from
the stock ledger. AI is only used if the owner presses **Write a short summary**.

The numbers live in `packages/shared/src/insights.ts`, so the server, the screen and the tests agree.

## Order soon

A product is listed when it is at or below its minimum, or when its stock is negative. This is the same rule as the
**Needs attention** filter on the Stock tab, so the two never disagree.

- **Out** means nothing is left (or more was sold than was received). These come first.
- **Suggested order** is enough for twice the minimum, or three weeks at the pace of the last 30 days, whichever is more,
  minus what is on the shelf. Kilos and litres round up to a tenth.
- Orders are grouped by the supplier the product last arrived from, taken from approved invoices.

## Best-before dates

Dates come from invoice lines (read from the invoice or typed in) and are stored on the delivery in the ledger.
The ledger knows which dated deliveries arrived and how much left, but not which packs left. So the app assumes the
shop sells the soonest-to-expire stock first: everything that leaves comes off the batch that expires first, then off
stock with no date. The quantity on screen is therefore an estimate, and the screen says so.

Batches are listed when they expire within 30 days, or have already expired. Seven days or fewer is "soon".

## Not selling

A product is listed when it is on the shelf, has been in the ledger for at least 30 days, and either sold nothing in the
last 30 days or has more than 90 days of stock at the current pace.

"Sold" means sales and stocktake losses. Deliveries alone cannot show what does not sell, so the list stays hidden, with an
explanation, until at least five outflows were recorded in the last 30 days.

## The written summary

- **With AI** (the shop's own key in Settings): the app sends the three lists to the provider. Only product names, quantities,
  dates and the usual supplier's name are sent, never prices, invoice pictures or personal details. The reply is trimmed
  and shown with a note to check it.
- **Without AI** (the demo): the same lists are put into plain sentences by a template. The screen says so.
- Requests count against `AI_RATE_LIMIT_PER_MINUTE`.
