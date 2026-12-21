# Country packs

> **Status: design.** The configuration setting (`COUNTRY_PACK`) and the Portugal default exist today. The pack
> interface and the Portugal checks are built in milestone 3 of the [roadmap](roadmap.md). This page describes the
> intended shape so contributors can plan ahead; details may change while it is implemented.

## Why packs

Invoices are legal documents and every country has its own rules: tax identifiers, VAT rates, machine-readable
fiscal codes, number formats. Keeping those rules out of the core means:

- the core (upload, extraction, matching, review, stock ledger) stays country-neutral;
- a contributor who knows one country's rules can add a pack without touching anything else;
- every install states plainly which rules it applies (`COUNTRY_PACK`).

## What a pack provides

- **VAT rates.** The valid rates and which product categories they usually apply to, used to flag impossible combinations.
- **Tax-id validation.** For example, the checksum of the national business number.
- **Document checks.** Rules that must hold for a valid invoice in that country, such as how totals relate to VAT.
- **Fiscal code reader.** Where invoices carry a machine-readable code (Portugal's fiscal QR code and ATCUD), a parser and a
  comparison against the extracted data. A mismatch becomes a warning on the invoice.
- **Extraction hints.** Country-specific wording and date or number formats that improve the AI prompt.

A pack only produces findings (`code`, `severity`, `message`); the core decides what to do with them. A pack never
changes stock.

## Portugal (`pt`), first pack

Planned checks: NIF validation, VAT rates for mainland Portugal (and the autonomous regions where relevant), ATCUD
presence, fiscal QR code decoding and comparison with the extracted totals and VAT, and total/VAT arithmetic.

## Adding a country

When the interface lands, a pack will be a folder in the API with a documented entry point and its own tests that run on
synthetic invoices. Until then, the best contribution is to open an issue describing the country's invoice rules and,
if you can, sharing **anonymised or synthetic** sample invoices. Never post real invoices: they contain tax numbers
and business details.
