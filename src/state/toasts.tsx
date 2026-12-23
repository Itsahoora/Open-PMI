/** Toast notifications — transient, honest, never blocking. */

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';

export type ToastVariant = 'success' | 'warning' | 'error' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface Toast {
  id: number;
  title: string;
  body?: string;
  variant: ToastVariant;
  /** Optional inline action (e.g. "Refresh now" for an update prompt). */
  action?: ToastAction;
  /** How long the toast stays on screen; actionable toasts stay longer. */
  durationMs?: number;
}

interface ToastContextValue {
  toast: (toast: Omit<Toast, 'id'>) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const icons: Record<ToastVariant, React.ElementType> = {
  success: CheckCircle2,
  warning: AlertTriangle,
  error: XCircle,
  info: Info,
};

const iconColors: Record<ToastVariant, string> = {
  success: 'text-polar-success',
  warning: 'text-polar-warning',
  error: 'text-polar-danger',
  info: 'text-polar-accent-strong',
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const counter = useRef(0);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback(
    (next: Omit<Toast, 'id'>) => {
      const id = ++counter.current;
      // Ordinary notices auto-dismiss quickly; toasts carrying an action
      // (an update prompt the user must act on) stay much longer.
      const duration = next.durationMs ?? (next.action ? 60_000 : 4_800);
      setToasts((current) => [...current.slice(-3), { ...next, id }]);
      const timer = window.setTimeout(() => dismiss(id), duration);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" role="status" aria-live="polite">
        {toasts.map((item) => {
          const Icon = icons[item.variant];
          return (
            <div key={item.id} className="toast glass-3 glass-fx">
              <Icon size={16} className={`shrink-0 ${iconColors[item.variant]}`} />
              <div className="min-w-0">
                <div className="font-medium">{item.title}</div>
                {item.body && (
                  <div className="text-polar-secondary text-xs mt-0.5 break-words">{item.body}</div>
                )}
                {item.action &&
                  (() => {
                    const action = item.action;
                    return (
                      <button
                        type="button"
                        className="polar-button-ghost text-xs mt-1"
                        onClick={() => {
                          action.onClick();
                          dismiss(item.id);
                        }}
                      >
                        {action.label}
                      </button>
                    );
                  })()}
              </div>
              <button
                type="button"
                className="toast-dismiss"
                aria-label="Dismiss notification"
                onClick={() => dismiss(item.id)}
              >
                <X size={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
}
