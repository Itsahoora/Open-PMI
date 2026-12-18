/** Toast notifications — transient, honest, never blocking. */

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'warning' | 'error' | 'info';

export interface Toast {
  id: number;
  title: string;
  body?: string;
  variant: ToastVariant;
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

  const toast = useCallback((next: Omit<Toast, 'id'>) => {
    const id = ++counter.current;
    setToasts((current) => [...current.slice(-3), { ...next, id }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 4800);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" role="status" aria-live="polite">
        {toasts.map((item) => {
          const Icon = icons[item.variant];
          return (
            <div key={item.id} className="toast glass-3">
              <Icon size={16} className={`shrink-0 ${iconColors[item.variant]}`} />
              <div className="min-w-0">
                <div className="font-medium">{item.title}</div>
                {item.body && (
                  <div className="text-polar-secondary text-xs mt-0.5 break-words">{item.body}</div>
                )}
              </div>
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
