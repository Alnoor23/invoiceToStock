import { z } from 'zod';
import { appearanceSchema } from './settings';

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ error: 'Enter a valid email address' }));

/** Length matters more than character rules, so only length is enforced. */
const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, { error: `Use at least ${PASSWORD_MIN_LENGTH} characters` })
  .max(PASSWORD_MAX_LENGTH, { error: `Use at most ${PASSWORD_MAX_LENGTH} characters` });

export const userSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  role: z.enum(['owner', 'demo']),
});
export type User = z.infer<typeof userSchema>;

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['standard', 'demo']),
  /** ISO timestamp when a demo sandbox is deleted; null for a normal workspace. */
  expiresAt: z.string().nullable(),
  /** Look and feel, sent with the session so the page can apply it before drawing anything. */
  appearance: appearanceSchema,
});
export type Workspace = z.infer<typeof workspaceSchema>;

/** What the web app needs to know to decide which screen to show. */
export const sessionStateSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('setup_required') }),
  z.object({ state: z.literal('login_required') }),
  z.object({ state: z.literal('demo_available') }),
  z.object({ state: z.literal('authenticated'), user: userSchema, workspace: workspaceSchema }),
]);
export type SessionState = z.infer<typeof sessionStateSchema>;

export const setupRequestSchema = z.object({
  setupCode: z.string().trim().min(1, { error: 'Enter the setup code from the server log' }).max(100),
  shopName: z.string().trim().min(1, { error: 'Enter your shop name' }).max(120),
  email,
  password: newPassword,
});
export type SetupRequest = z.infer<typeof setupRequestSchema>;

export const loginRequestSchema = z.object({
  email,
  // Not length-checked: an existing password must always be accepted as typed.
  password: z.string().min(1, { error: 'Enter your password' }).max(PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, { error: 'Enter your current password' }).max(PASSWORD_MAX_LENGTH),
  newPassword,
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

/** Error body used by every non-2xx API response. */
export const apiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  /** Field-level problems for validation errors: field name → message. */
  fields: z.record(z.string(), z.string()).optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
