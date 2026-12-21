import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AiSettingsUpdate,
  AiTestResult,
  AppearanceUpdate,
  ChangePasswordRequest,
  InvoiceConfirmInput,
  InvoiceDetail,
  InvoiceLineInput,
  InvoiceList,
  InvoiceStatus,
  InsightSummary,
  Insights,
  InvoiceUpdate,
  LoginRequest,
  Movement,
  MovementCreate,
  MovementResult,
  Product,
  ProductCreate,
  ProductUpdate,
  ScanResult,
  SessionState,
  SetupRequest,
  Settings,
  ShopUpdate,
  StockListResponse,
  StocktakeCreate,
  Supplier,
  SupplierCreate,
  SupplierUpdate,
  SampleInfo,
} from '@invoice-to-stock/shared';

/** An error answer from the API: a stable code, a message fit to show people, and per-field messages. */
export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
    /** Extra facts the server sent along, such as the id of the invoice that already exists. */
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * Where the API lives: next to the page. The address is relative, so it resolves against the folder the page was
 * opened from, whether that is the root of a site or a folder like /demo/invoice-to-stock/. Everything goes through here.
 */
export const apiUrl = (path: string): string => path.replace(/^\//, '');

async function request<T>(method: string, path: string, body?: unknown, upload?: Blob): Promise<T> {
  let response: Response;
  try {
    response = await fetch(apiUrl(path), {
      method,
      credentials: 'same-origin',
      // Only send a content type with a body: the server rejects an empty JSON body.
      // A picture goes as it is, with its own type, so no form encoding is needed.
      headers: upload ? { 'content-type': upload.type || 'application/octet-stream' } : body === undefined ? undefined : { 'content-type': 'application/json' },
      body: upload ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
  } catch {
    throw new ApiRequestError(0, 'network', 'Cannot reach the server. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { error, message, fields, ...details } = (data ?? {}) as {
      error?: string;
      message?: string;
      fields?: Record<string, string>;
    };
    throw new ApiRequestError(
      response.status,
      error ?? 'error',
      message ?? 'Something went wrong. Try again.',
      fields,
      details,
    );
  }
  return data as T;
}

/** `?a=1&b=2` from an object, leaving out empty values and false flags. */
function queryString(params: object): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params) as [string, unknown][]) {
    if (value === undefined || value === '' || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

interface Page<T> {
  items: T[];
  total: number;
}

// ---- Session ----

export const SESSION_KEY = ['session'] as const;

export function useSession() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => request<SessionState>('GET', '/api/session'),
    retry: 1,
  });
}

/** Sign in, set up or start a demo: all of them answer with the new session state. */
function useSessionMutation<V>(send: (variables: V) => Promise<SessionState>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (session) => {
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
      client.setQueryData(SESSION_KEY, session);
    },
  });
}

export const useSetup = () => useSessionMutation((body: SetupRequest) => request('POST', '/api/setup', body));
export const useLogin = () => useSessionMutation((body: LoginRequest) => request('POST', '/api/auth/login', body));
export const useStartDemo = () => useSessionMutation((_: void) => request('POST', '/api/demo/start'));

export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request<void>('POST', '/api/auth/logout'),
    onSettled: async () => {
      // The next person (or the same one signing back in) should land on the first tab, not on Account.
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      client.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] });
      await client.invalidateQueries({ queryKey: SESSION_KEY });
    },
  });
}

export const useChangePassword = () =>
  useMutation({ mutationFn: (body: ChangePasswordRequest) => request<void>('POST', '/api/auth/change-password', body) });

// ---- Data ----

export interface PageParams {
  search?: string;
  limit?: number;
  offset?: number;
}

export function useStock(params: PageParams & { lowOnly?: boolean }) {
  return useQuery({
    queryKey: ['stock', params],
    queryFn: () => request<StockListResponse>('GET', `/api/stock${queryString(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useProducts(params: PageParams & { includeArchived?: boolean }) {
  return useQuery({
    queryKey: ['products', params],
    queryFn: () => request<Page<Product>>('GET', `/api/products${queryString(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useSuppliers(params: PageParams) {
  return useQuery({
    queryKey: ['suppliers', params],
    queryFn: () => request<Page<Supplier>>('GET', `/api/suppliers${queryString(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useMovements(productId: string, params: PageParams) {
  return useQuery({
    queryKey: ['movements', productId, params],
    queryFn: () => request<Page<Movement>>('GET', `/api/products/${productId}/movements${queryString(params)}`),
    placeholderData: keepPreviousData,
  });
}

/** A write that makes the named lists stale so they reload. */
function useWrite<V, R>(send: (variables: V) => Promise<R>, refresh: string[]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async () => {
      await Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] })));
    },
  });
}

const STOCK_VIEWS = ['stock', 'movements', 'insights'];

export const useCreateProduct = () =>
  useWrite((body: ProductCreate) => request<Product>('POST', '/api/products', body), ['products', 'stock', 'insights']);
export const useUpdateProduct = () =>
  useWrite(
    ({ id, ...body }: { id: string } & ProductUpdate) => request<Product>('PATCH', `/api/products/${id}`, body),
    ['products', 'stock', 'insights'],
  );
export const useDeleteProduct = () =>
  useWrite((id: string) => request<void>('DELETE', `/api/products/${id}`), ['products', 'stock', 'insights']);

export const useCreateSupplier = () =>
  useWrite((body: SupplierCreate) => request<Supplier>('POST', '/api/suppliers', body), ['suppliers']);
export const useUpdateSupplier = () =>
  useWrite(
    ({ id, ...body }: { id: string } & SupplierUpdate) => request<Supplier>('PATCH', `/api/suppliers/${id}`, body),
    ['suppliers'],
  );
export const useDeleteSupplier = () =>
  useWrite((id: string) => request<void>('DELETE', `/api/suppliers/${id}`), ['suppliers']);

export const useRecordMovement = () =>
  useWrite((body: MovementCreate) => request<MovementResult>('POST', '/api/stock/movements', body), STOCK_VIEWS);
export const useStocktake = () =>
  useWrite((body: StocktakeCreate) => request<MovementResult>('POST', '/api/stock/stocktake', body), STOCK_VIEWS);

// ---- Invoices ----

export function useInvoices(params: { status?: InvoiceStatus; limit?: number; offset?: number } = {}) {
  return useQuery({
    queryKey: ['invoices', 'list', params],
    queryFn: () => request<InvoiceList>('GET', `/api/invoices${queryString(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useInvoice(id: string) {
  return useQuery({
    queryKey: ['invoices', 'detail', id],
    queryFn: () => request<InvoiceDetail>('GET', `/api/invoices/${id}`),
  });
}

/** Everything that shows invoices or the stock they changed. */
const INVOICE_VIEWS = ['invoices'];
const POSTED_VIEWS = ['invoices', 'stock', 'movements', 'products', 'suppliers', 'insights'];

export const useScanPhoto = () =>
  useWrite((photo: Blob) => request<ScanResult>('POST', '/api/invoices/scan', undefined, photo), INVOICE_VIEWS);
export const useScanQr = () =>
  useWrite((text: string) => request<ScanResult>('POST', '/api/invoices/qr', { text }), INVOICE_VIEWS);
export const useCreateManualInvoice = () =>
  useWrite((_: void) => request<InvoiceDetail>('POST', '/api/invoices/manual', {}), INVOICE_VIEWS);

/** The cache entry for one invoice is replaced with what the server just answered, so screens update without a reload. */
function useInvoiceWrite<V, R extends InvoiceDetail | ScanResult>(
  send: (variables: V) => Promise<R>,
  refresh: string[] = INVOICE_VIEWS,
) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: async (result) => {
      const invoice: InvoiceDetail = 'invoice' in result ? result.invoice : result;
      client.setQueryData(['invoices', 'detail', invoice.id], invoice);
      await Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key], refetchType: key === 'invoices' ? 'inactive' : 'active' })));
    },
  });
}

export const useAddPage = () =>
  useInvoiceWrite(({ id, photo }: { id: string; photo: Blob }) => request<ScanResult>('POST', `/api/invoices/${id}/pages`, undefined, photo));
export const useExtractInvoice = () =>
  useInvoiceWrite((id: string) => request<ScanResult>('POST', `/api/invoices/${id}/extract`, {}));
export const useUpdateInvoice = () =>
  useInvoiceWrite(({ id, ...body }: { id: string } & InvoiceUpdate) => request<InvoiceDetail>('PATCH', `/api/invoices/${id}`, body));
export const useSaveInvoiceLines = () =>
  useInvoiceWrite(({ id, lines }: { id: string; lines: InvoiceLineInput[] }) => request<InvoiceDetail>('PUT', `/api/invoices/${id}/lines`, { lines }));
export const usePostInvoice = () =>
  useInvoiceWrite(({ id, ...body }: { id: string } & Partial<InvoiceConfirmInput>) => request<InvoiceDetail>('POST', `/api/invoices/${id}/post`, body), POSTED_VIEWS);

export function useDeleteInvoice() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => request<void>('DELETE', `/api/invoices/${id}`),
    onSuccess: async (_result, id) => {
      client.removeQueries({ queryKey: ['invoices', 'detail', id] });
      await client.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
}

// ---- Settings ----

export const SETTINGS_KEY = ['settings'] as const;

export function useSettings() {
  return useQuery({ queryKey: SETTINGS_KEY, queryFn: () => request<Settings>('GET', '/api/settings') });
}

type Authenticated = Extract<SessionState, { state: 'authenticated' }>;

/** Keep the session (shop name in the header, look of the app) in step with what Settings just saved. */
function syncSession(client: ReturnType<typeof useQueryClient>, settings: Settings) {
  client.setQueryData<SessionState>(SESSION_KEY, (session) =>
    session?.state === 'authenticated'
      ? { ...session, workspace: { ...session.workspace, name: settings.shop.name, appearance: settings.appearance } }
      : session,
  );
}

/** A settings write that answers with the new settings, which then replace the cached ones. */
function useSettingsWrite<V>(send: (variables: V) => Promise<Settings>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: (settings) => {
      client.setQueryData(SETTINGS_KEY, settings);
      syncSession(client, settings);
    },
  });
}

export const useUpdateShop = () => useSettingsWrite((body: ShopUpdate) => request('PATCH', '/api/settings/shop', body));
export const useSaveAi = () => useSettingsWrite((body: AiSettingsUpdate) => request('PUT', '/api/settings/ai', body));

export function useRemoveAi() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => request<void>('DELETE', '/api/settings/ai'),
    onSuccess: () => client.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
}

export const useTestAi = () => useMutation({ mutationFn: () => request<AiTestResult>('POST', '/api/settings/ai/test') });

/**
 * Appearance changes show at once: the session is updated before the server answers (the app reads the look
 * from it), and put back if the save fails.
 */
export function useUpdateAppearance() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AppearanceUpdate) => request<Settings>('PATCH', '/api/settings/appearance', body),
    onMutate: async (body) => {
      await client.cancelQueries({ queryKey: SESSION_KEY });
      const previous = client.getQueryData<SessionState>(SESSION_KEY);
      client.setQueryData<SessionState>(SESSION_KEY, (session) =>
        session?.state === 'authenticated'
          ? { ...session, workspace: { ...session.workspace, appearance: { ...session.workspace.appearance, ...body } } }
          : session,
      );
      return { previous };
    },
    onError: (_error, _body, context) => {
      if (context?.previous) client.setQueryData(SESSION_KEY, context.previous);
    },
    onSuccess: (settings) => client.setQueryData(SETTINGS_KEY, settings),
  });
}

export type { Authenticated };


// ---- Insights ----

export function useInsights() {
  return useQuery({ queryKey: ['insights'], queryFn: () => request<Insights>('GET', '/api/insights') });
}

/** Asks for the short written summary. It is not cached: each press writes a fresh one. */
export const useInsightSummary = () => useMutation({ mutationFn: (_: void) => request<InsightSummary>('POST', '/api/insights/summary', {}) });

// ---- Sample invoices (demo only) ----

export function useSamples(enabled: boolean) {
  return useQuery({
    queryKey: ['samples'],
    queryFn: () => request<SampleInfo[]>('GET', '/api/samples'),
    enabled,
    staleTime: Infinity,
  });
}

export const sampleImageUrl = (id: string, thumbnail = false): string => apiUrl(`/api/samples/${encodeURIComponent(id)}/image${thumbnail ? '?w=thumb' : ''}`);

/** The picture of a sample invoice, ready to be sent through the normal scan. */
export async function fetchSampleImage(id: string): Promise<File> {
  let response: Response;
  try {
    response = await fetch(sampleImageUrl(id), { credentials: 'same-origin' });
  } catch {
    throw new ApiRequestError(0, 'network', 'Cannot reach the server. Check your connection and try again.');
  }
  if (!response.ok) throw new ApiRequestError(response.status, 'error', 'Could not open the sample. Try again.');
  return new File([await response.blob()], `${id}.jpg`, { type: 'image/jpeg' });
}
