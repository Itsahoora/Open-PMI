import React from 'react';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  helperText?: string;
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, helperText, startIcon, endIcon, leftIcon, rightIcon, id, ...props }, ref) => {
    const { dir } = useI18n();
    const isRtl = dir === 'rtl';
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const leading = startIcon ?? leftIcon;
    const trailing = endIcon ?? rightIcon;

    const leadingPos = isRtl ? 'end-0 pe-3' : 'start-0 ps-3';
    const leadingPad = isRtl ? 'pe-10' : 'ps-10';
    const trailingPos = isRtl ? 'start-0 ps-3' : 'end-0 pe-3';
    const trailingPad = isRtl ? 'ps-10' : 'pe-10';

    return (
      <div className="form-group">
        {label && (
          <label htmlFor={inputId} className="label">
            {label}
          </label>
        )}
        <div className="relative">
          {leading && (
            <div className={`pointer-events-none absolute inset-y-0 flex items-center text-theme-text-muted ${leadingPos}`}>
              {leading}
            </div>
          )}
          <input
            ref={ref}
            id={inputId}
            className={cn(
              'input',
              leading && leadingPad,
              trailing && trailingPad,
              error && 'input-error',
              className
            )}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={
              error ? `${inputId}-error` : helperText ? `${inputId}-helper` : undefined
            }
            {...props}
          />
          {trailing && (
            <div className={`pointer-events-none absolute inset-y-0 flex items-center text-theme-text-muted ${trailingPos}`}>
              {trailing}
            </div>
          )}
        </div>
        {error && (
          <p id={`${inputId}-error`} className="flex items-center gap-1 text-xs text-theme-danger">
            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={`${inputId}-helper`} className="text-xs text-theme-text-muted">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
