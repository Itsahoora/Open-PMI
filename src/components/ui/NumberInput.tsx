import React from 'react';
import { cn } from '../../utils/cn';
import { useI18n } from '../../i18n';

interface NumberInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string;
  error?: string;
  helperText?: string;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  ({ className, label, error, helperText, min, max, step = 1, unit, id, value: controlledValue, defaultValue, ...props }, ref) => {
    const { t, dir } = useI18n();
    const isRtl = dir === 'rtl';
    const generatedId = React.useId();
    const inputId = id ?? generatedId;
    const isControlled = controlledValue !== undefined;
    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(
      String(defaultValue ?? '')
    );
    const value = isControlled ? String(controlledValue) : uncontrolledValue;

    React.useEffect(() => {
      if (isControlled) setUncontrolledValue(String(controlledValue));
    }, [controlledValue, isControlled]);

    const commit = (next: string) => {
      if (!isControlled) setUncontrolledValue(next);
      props.onChange?.({
        target: { name: props.name, value: next },
      } as React.ChangeEvent<HTMLInputElement>);
    };

    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const next = event.target.value;
      if (next === '' || /^-?\d*\.?\d*$/.test(next)) commit(next);
    };

    const nudge = (direction: -1 | 1) => {
      const current = Number.parseFloat(value);
      const base = Number.isFinite(current) ? current : 0;
      const unbounded = base + direction * step;
      const bounded = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, unbounded));
      const rounded = Math.round(bounded * 10000) / 10000;
      commit(String(rounded));
    };

    const decPos = isRtl ? 'end-0 pe-1.5' : 'start-0 ps-1.5';
    const incPos = isRtl ? 'start-0 ps-1.5' : 'end-0 pe-1.5';
    const unitMargin = isRtl ? 'me-1' : 'ms-1';
    const inputPad = isRtl ? 'pe-11 ps-12' : 'ps-11 pe-12';

    return (
      <div className="form-group">
        {label && (
          <label htmlFor={inputId} className="label">
            {label}
          </label>
        )}
        <div className="relative">
          <div className={`absolute inset-y-0 flex items-center ${decPos}`}>
            <button
              type="button"
              onClick={() => nudge(-1)}
              className="pointer-events-auto rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-accent-dim hover:text-theme-accent"
              aria-label={t('ui.decrease')}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" />
              </svg>
            </button>
          </div>
          <div className={`absolute inset-y-0 flex items-center ${incPos}`}>
            {unit && <span className={`${unitMargin} text-xs text-theme-text-muted`}>{unit}</span>}
            <button
              type="button"
              onClick={() => nudge(1)}
              className="pointer-events-auto rounded-md p-1.5 text-theme-text-muted transition-colors hover:bg-theme-accent-dim hover:text-theme-accent"
              aria-label={t('ui.increase')}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>
          <input
            {...props}
            ref={ref}
            id={inputId}
            type="number"
            value={value}
            onChange={handleChange}
            min={min}
            max={max}
            step={step}
            className={cn(`input ${inputPad}`, error && 'input-error', className)}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={
              error ? `${inputId}-error` : helperText ? `${inputId}-helper` : undefined
            }
          />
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

NumberInput.displayName = 'NumberInput';
