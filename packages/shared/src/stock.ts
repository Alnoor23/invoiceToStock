import { z } from 'zod';
import { MAX_PAGE_SIZE, booleanQuery } from './catalog';

/** Reasons a person can record by hand. 'invoice' is reserved for posting invoices, 'stocktake' has its own endpoint. */
export const MANUAL_MOVEMENT_REASONS = ['adjustment', 'sale', 'expiry', 'correction'] as const;
export type ManualMovementReason = (typeof MANUAL_MOVEMENT_REASONS)[number];

export const MOVEMENT_REASONS = ['invoice', 'sale', 'stocktake', 'expiry', 'adjustment', 'correction'] as const;
export type MovementReason = (typeof MOVEMENT_REASONS)[number];

/** Quantities have at most 3 decimals (the database column is numeric(14,3)). */
const quantity = z
  .number({ error: 'Enter a number' })
  .refine((value) => Number.isFinite(value) && Math.abs(value) <= 99_999_999, { error: 'Too large' })
  .refine((value) => Math.round(value * 1000) / 1000 === value, { error: 'Use at most 3 decimals' });

const note = z
  .string()
  .trim()
  .max(500, { error: 'Use at most 500 characters' })
  .transform((value) => (value === '' ? null : value));

export const stockItemSchema = z.object({
  productId: z.string(),
  name: z.string(),
  ean: z.string().nullable(),
  unit: z.string(),
  quantity: z.number(),
  minStock: z.number().nullable(),
  /** True when stock is at or below the product's minimum, or has gone negative (something was not recorded). */
  low: z.boolean(),
  archived: z.boolean(),
});
export type StockItem = z.infer<typeof stockItemSchema>;

export const stockListResponseSchema = z.object({
  items: z.array(stockItemSchema),
  /** Matches for the current search and filters (ignoring paging). */
  total: z.number().int().nonnegative(),
  /** Active products that need attention, whatever the current search is. */
  lowCount: z.number().int().nonnegative(),
});
export type StockListResponse = z.infer<typeof stockListResponseSchema>;

export const stockQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  /** Only products that need attention: at or below minimum, or negative. */
  lowOnly: booleanQuery,
  includeArchived: booleanQuery,
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type StockQuery = z.input<typeof stockQuerySchema>;

export const movementCreateSchema = z
  .object({
    productId: z.uuid({ error: 'Choose a product' }),
    /** Positive adds stock, negative removes it. */
    quantityDelta: quantity.refine((value) => value !== 0, { error: 'The quantity cannot be zero' }),
    reason: z.enum(MANUAL_MOVEMENT_REASONS),
    note: note.optional(),
  })
  .refine((value) => !['sale', 'expiry'].includes(value.reason) || value.quantityDelta < 0, {
    path: ['quantityDelta'],
    error: 'Sales and expired stock remove stock, so the quantity must be negative',
  });
export type MovementCreate = z.infer<typeof movementCreateSchema>;

export const stocktakeCreateSchema = z.object({
  productId: z.uuid({ error: 'Choose a product' }),
  countedQuantity: quantity.refine((value) => value >= 0, { error: 'A count cannot be negative' }),
  note: note.optional(),
});
export type StocktakeCreate = z.infer<typeof stocktakeCreateSchema>;

export const movementSchema = z.object({
  id: z.number(),
  quantityDelta: z.number(),
  reason: z.enum(MOVEMENT_REASONS),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type Movement = z.infer<typeof movementSchema>;

/** Result of recording a movement or a stocktake. */
export const movementResultSchema = z.object({
  /** Stock level after the change. */
  quantity: z.number(),
  /** What was added (positive) or removed (negative). Zero means a stocktake found no difference. */
  delta: z.number(),
});
export type MovementResult = z.infer<typeof movementResultSchema>;

export const movementListResponseSchema = z.object({
  items: z.array(movementSchema),
  total: z.number().int().nonnegative(),
});
export type MovementListResponse = z.infer<typeof movementListResponseSchema>;
