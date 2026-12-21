import { z } from 'zod';
import { isValidGtin } from './gtin';

/** Required text: trimmed, 1..max characters. */
export const requiredText = (label: string, max: number) =>
  z
    .string()
    .trim()
    .min(1, { error: `Enter ${label}` })
    .max(max, { error: `Use at most ${max} characters` });

/** Optional text: trimmed, and an empty string means "none" (null). */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: `Use at most ${max} characters` })
    .transform((value) => (value === '' ? null : value));

const eanField = optionalText(14)
  .nullable()
  .refine((value) => value === null || isValidGtin(value), {
    error: 'Not a valid barcode. Check the digits (EAN-13, EAN-8 or UPC-A)',
  });

const minStockField = z
  .number({ error: 'Enter a number' })
  .min(0, { error: 'Cannot be negative' })
  .max(99_999_999, { error: 'Too large' })
  .nullable();

// ---- Suppliers ----

export const supplierSchema = z.object({
  id: z.string(),
  name: z.string(),
  taxId: z.string().nullable(),
  createdAt: z.string(),
});
export type Supplier = z.infer<typeof supplierSchema>;

const supplierFields = {
  name: requiredText('a supplier name', 200),
  taxId: optionalText(20).nullable(),
};

export const supplierCreateSchema = z.object({
  name: supplierFields.name,
  taxId: supplierFields.taxId.optional(),
});
export type SupplierCreate = z.infer<typeof supplierCreateSchema>;

export const supplierUpdateSchema = z
  .object({ name: supplierFields.name, taxId: supplierFields.taxId })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to update' });
export type SupplierUpdate = z.infer<typeof supplierUpdateSchema>;

// ---- Products ----

export const productSchema = z.object({
  id: z.string(),
  name: z.string(),
  ean: z.string().nullable(),
  unit: z.string(),
  minStock: z.number().nullable(),
  archived: z.boolean(),
  createdAt: z.string(),
});
export type Product = z.infer<typeof productSchema>;

const productFields = {
  name: requiredText('a product name', 200),
  ean: eanField,
  unit: requiredText('a unit, such as unit, kg or l', 20),
  minStock: minStockField,
};

export const productCreateSchema = z.object({
  name: productFields.name,
  ean: productFields.ean.optional(),
  unit: productFields.unit.optional(),
  minStock: productFields.minStock.optional(),
});
export type ProductCreate = z.infer<typeof productCreateSchema>;

export const productUpdateSchema = z
  .object({ ...productFields, archived: z.boolean() })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to update' });
export type ProductUpdate = z.infer<typeof productUpdateSchema>;

// ---- Lists ----

export const MAX_PAGE_SIZE = 100;

/** Query-string booleans arrive as the text "true" or "false". */
export const booleanQuery = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

export const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export const listResponseSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), total: z.number().int().nonnegative() });

export const productListQuerySchema = listQuerySchema.extend({ includeArchived: booleanQuery });
export type ProductListQuery = z.input<typeof productListQuerySchema>;
