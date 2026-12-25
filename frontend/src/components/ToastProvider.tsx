"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X, XCircle } from "lucide-react";

export type ToastKind = "success" | "warning" | "error" | "info";

export interface ToastOptions {
  kind: ToastKind;
  message: string;
  durationMs?: number;
}

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

interface ToastContextValue {
  show: (options: ToastOptions) => string;
  success: (message: string, durationMs?: number) => string;
  warning: (message: string, durationMs?: number) => string;
  error: (message: string, durationMs?: number) => string;
  info: (message: string, durationMs?: number) => string;
  dismiss: (id: string) => void;
}

const DEFAULT_DURATION_MS = 4000;
const MAX_TOASTS = 3;

const noop = () => "";
const ToastContext = createContext<ToastContextValue>({
  show: noop,
  success: noop,
  warning: noop,
  error: noop,
  info: noop,
  dismiss: () => undefined,
});

const VARIANT_STYLES: Record<
  ToastKind,
  { border: string; iconWrap: string }
> = {
  success: {
    border: "border-emerald-500/30",
    iconWrap: "bg-emerald-500/12 text-emerald-700",
  },
  warning: {
    border: "border-amber-500/35",
    iconWrap: "bg-amber-500/15 text-amber-800",
  },
  error: {
    border: "border-rose-500/35",
    iconWrap: "bg-rose-500/12 text-rose-700",
  },
  info: {
    border: "border-primary/25",
    iconWrap: "bg-primary-container/80 text-primary",
  },
};

function ToastIcon({ kind }: { kind: ToastKind }) {
  switch (kind) {
    case "success":
      return <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case "warning":
      return <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />;
    case "error":
      return <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />;
    default:
      return <Info className="w-4 h-4 shrink-0" aria-hidden="true" />;
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );
  const counterRef = useRef(0);

  const dismiss = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    ({ kind, message, durationMs = DEFAULT_DURATION_MS }: ToastOptions) => {
      const id = `toast-${Date.now()}-${++counterRef.current}`;
      setToasts((prev) => {
        const next = [...prev, { id, kind, message }];
        if (next.length > MAX_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_TOASTS);
          for (const item of evicted) {
            const oldTimer = timersRef.current.get(item.id);
            if (oldTimer) {
              clearTimeout(oldTimer);
              timersRef.current.delete(item.id);
            }
          }
          return next.slice(next.length - MAX_TOASTS);
        }
        return next;
      });

      if (durationMs > 0) {
        const timer = setTimeout(() => {
          timersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, durationMs);
        timersRef.current.set(id, timer);
      }

      return id;
    },
    []
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      show,
      success: (message, durationMs) =>
        show({ kind: "success", message, durationMs }),
      warning: (message, durationMs) =>
        show({ kind: "warning", message, durationMs }),
      error: (message, durationMs) =>
        show({ kind: "error", message, durationMs }),
      info: (message, durationMs) => show({ kind: "info", message, durationMs }),
      dismiss,
    }),
    [show, dismiss]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toasts.length > 0 && (
        <div
          aria-label="Notifications"
          className="fixed z-[120] pointer-events-none flex flex-col gap-2 bottom-[92px] left-1/2 -translate-x-1/2 w-[calc(100vw-2rem)] max-w-sm items-center md:bottom-6 md:right-6 md:left-auto md:translate-x-0 md:w-auto md:max-w-md md:items-end"
        >
          {toasts.map((t) => {
            const variant = VARIANT_STYLES[t.kind];
            return (
              <div
                key={t.id}
                role={t.kind === "error" ? "alert" : "status"}
                aria-live={t.kind === "error" ? "assertive" : "polite"}
                className={`pointer-events-auto w-full md:w-auto md:min-w-[280px] max-w-full bg-white/92 backdrop-blur-xl border ${variant.border} shadow-lg rounded-2xl md:rounded-xl px-3.5 py-2.5 flex items-center gap-2.5 text-on-surface animate-fade-in-up`}
              >
                <span
                  className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${variant.iconWrap}`}
                >
                  <ToastIcon kind={t.kind} />
                </span>
                <span className="flex-1 min-w-0 font-body text-[13px] font-medium leading-snug break-words">
                  {t.message}
                </span>
                <button
                  type="button"
                  onClick={() => dismiss(t.id)}
                  aria-label="Dismiss notification"
                  className="w-6 h-6 rounded-full flex items-center justify-center text-on-surface-muted hover:text-on-surface hover:bg-slate-900/5 transition-colors shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
