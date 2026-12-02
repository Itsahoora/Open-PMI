import React from 'react';
import { cn } from '../../utils/cn';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'signal';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  /** Logical aliases: rendered at the inline start / end. */
  startIcon?: React.ReactNode;
  endIcon?: React.ReactNode;
  /** Backwards-compatible physical aliases. */
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      loading,
      startIcon,
      endIcon,
      leftIcon,
      rightIcon,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const leading = startIcon ?? leftIcon;
    const trailing = endIcon ?? rightIcon;
    const variantClasses = {
      primary: 'btn-primary',
      secondary: 'btn-secondary',
      ghost: 'btn-ghost',
      danger: 'btn-danger',
      signal: 'btn-signal',
    };
    const sizeClasses = { sm: 'btn-sm', md: '', lg: 'btn-lg' };

    return (
      <button
        ref={ref}
        className={cn('btn', variantClasses[variant], sizeClasses[size], className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" aria-hidden="true">
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="3"
              fill="none"
              strokeDasharray="31.4 31.4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
        {!loading && leading && <span className="flex-shrink-0">{leading}</span>}
        <span>{children}</span>
        {!loading && trailing && <span className="flex-shrink-0">{trailing}</span>}
      </button>
    );
  }
);

Button.displayName = 'Button';
