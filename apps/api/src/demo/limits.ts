/**
 * Ceilings for one demo sandbox. The sandbox lives for a couple of hours and is public, so these
 * keep one visitor from filling the database. They never apply to a real (self-hosted) workspace.
 */
export const DEMO_LIMITS = {
  products: 100,
  suppliers: 30,
  movements: 1000,
  invoices: 15,
  invoiceFiles: 25,
} as const;

export type DemoLimitedEntity = keyof typeof DEMO_LIMITS;
