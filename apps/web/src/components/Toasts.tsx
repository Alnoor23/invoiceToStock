import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export interface Toaster {
  success(message: string): void;
  error(message: string): void;
  warning(message: string): void;
  info(message: string): void;
}

/** Read out before the message so the meaning never depends on colour or icon alone. */
const LABELS: Record<ToastKind, string> = {
  success: 'Success',
  error: 'Error',
  warning: 'Warning',
  info: 'Note',
};

/**
 * Time on screen. Errors stay until dismissed: people need time to read them and act on them,
 * and WCAG 2.2.1 asks for timing that people can adjust or turn off.
 */
const DURATION_MS: Record<ToastKind, number | null> = {
  success: 5_000,
  info: 6_000,
  warning: 9_000,
  error: null,
};

const MAX_VISIBLE = 4;

const noop = () => undefined;
const ToastContext = createContext<Toaster>({ success: noop, error: noop, warning: noop, info: noop });

/**
 * Notifications in the bottom-right corner, colour-coded by kind: green for success, red for errors,
 * amber for warnings and blue for notes. Errors are announced at once (role="alert"); the rest wait
 * for a pause (role="status"). Hovering or focusing a toast pauses its timer.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback((kind: ToastKind, message: string) => {
    const id = nextId.current++;
    setToasts((current) => {
      // The same message twice in a row replaces the first instead of stacking up.
      const rest = current.filter((toast) => !(toast.kind === kind && toast.message === message));
      return [...rest, { id, kind, message }].slice(-MAX_VISIBLE);
    });
  }, []);

  const toaster = useMemo<Toaster>(
    () => ({
      success: (message) => push('success', message),
      error: (message) => push('error', message),
      warning: (message) => push('warning', message),
      info: (message) => push('info', message),
    }),
    [push],
  );

  const alerts = toasts.filter((toast) => toast.kind === 'error');
  const notes = toasts.filter((toast) => toast.kind !== 'error');

  return (
    <ToastContext.Provider value={toaster}>
      {children}
      <div className="toasts">
        {/* Both live regions exist from the start: screen readers only announce changes to regions they already know. */}
        <div role="status" aria-live="polite">
          {notes.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
        <div role="alert">
          {alerts.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false);
  const duration = DURATION_MS[toast.kind];

  useEffect(() => {
    if (duration === null || paused) return;
    const timer = setTimeout(() => onDismiss(toast.id), duration);
    return () => clearTimeout(timer);
  }, [duration, paused, onDismiss, toast.id]);

  return (
    <div
      className={`toast toast-${toast.kind}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <ToastIcon kind={toast.kind} />
      <p>
        <span className="visually-hidden">{LABELS[toast.kind]}: </span>
        {toast.message}
      </p>
      <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => onDismiss(toast.id)}>
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
          <path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}

/** One shape per kind, so the icon carries the meaning for people who cannot tell the colours apart. */
function ToastIcon({ kind }: { kind: ToastKind }) {
  const common = { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': true, focusable: false } as const;
  const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  switch (kind) {
    case 'success':
      return (
        <svg {...common} className="toast-icon">
          <circle cx="12" cy="12" r="9.5" {...stroke} />
          <path d="M7.5 12.5l3 3 6-6.5" {...stroke} />
        </svg>
      );
    case 'error':
      return (
        <svg {...common} className="toast-icon">
          <path d="M8.2 2.5h7.6l5.7 5.7v7.6l-5.7 5.7H8.2L2.5 15.8V8.2z" {...stroke} />
          <path d="M12 7.5v5.5M12 16.2v.1" {...stroke} />
        </svg>
      );
    case 'warning':
      return (
        <svg {...common} className="toast-icon">
          <path d="M12 3.5l9.5 16.5h-19z" {...stroke} />
          <path d="M12 10v4.5M12 17.2v.1" {...stroke} />
        </svg>
      );
    case 'info':
      return (
        <svg {...common} className="toast-icon">
          <circle cx="12" cy="12" r="9.5" {...stroke} />
          <path d="M12 11v5.5M12 7.8v.1" {...stroke} />
        </svg>
      );
  }
}

export const useToast = () => useContext(ToastContext);
