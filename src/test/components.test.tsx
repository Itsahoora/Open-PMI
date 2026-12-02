import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, RenderOptions } from '@testing-library/react';
import React from 'react';
import { I18nProvider, useI18n } from '../i18n';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { NumberInput } from '../components/ui/NumberInput';
import { Select } from '../components/ui/Select';
import { cn } from '../utils/cn';

// Wrapper component that provides I18n context for tests
const renderWithI18n = (ui: React.ReactElement, options?: Omit<RenderOptions, 'wrapper'>) => {
  return render(<I18nProvider>{ui}</I18nProvider>, options);
};

// Test component for useI18n
function TestI18nComponent() {
  const { t, locale, dir, setLocale, formatNumber, formatPercent } = useI18n();
  return (
    <div>
      <span data-testid="app-name">{t('app.name')}</span>
      <span data-testid="locale">{locale}</span>
      <span data-testid="dir">{dir}</span>
      <button onClick={() => setLocale(locale === 'fa' ? 'en' : 'fa')}>Switch</button>
      <span data-testid="formatted-number">{formatNumber(1234.56)}</span>
      <span data-testid="formatted-percent">{formatPercent(0.1234)}</span>
    </div>
  );
}

describe('I18n System', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  it('renders Persian as default locale', () => {
    render(
      <I18nProvider>
        <TestI18nComponent />
      </I18nProvider>
    );

    expect(screen.getByTestId('app-name').textContent).toBe('MiniAI Lab');
    expect(screen.getByTestId('locale').textContent).toBe('fa');
    expect(screen.getByTestId('dir').textContent).toBe('rtl');
  });

  it('switches locale when setLocale is called', () => {
    render(
      <I18nProvider>
        <TestI18nComponent />
      </I18nProvider>
    );

    fireEvent.click(screen.getByText('Switch'));

    expect(screen.getByTestId('locale').textContent).toBe('en');
    expect(screen.getByTestId('dir').textContent).toBe('ltr');
  });

  it('formats numbers correctly for Persian locale', () => {
    render(
      <I18nProvider>
        <TestI18nComponent />
      </I18nProvider>
    );

    // Persian locale uses fa-IR-u-nu-latn which keeps Western digits
    expect(screen.getByTestId('formatted-number').textContent).toBe('1,234.56');
    expect(screen.getByTestId('formatted-percent').textContent).toBe('12.3%');
  });

  it('interpolates variables in translations', () => {
    function TestInterpolation() {
      const { t } = useI18n();
      return <span data-testid="interpolated">{t('app.version', { version: '1.0.0' })}</span>;
    }

    render(
      <I18nProvider>
        <TestInterpolation />
      </I18nProvider>
    );

    expect(screen.getByTestId('interpolated').textContent).toBe('نسخه 1.0.0');
  });
});

describe('UI Components', () => {
  describe('Button', () => {
    it('renders with children', () => {
      renderWithI18n(<Button>Click me</Button>);
      expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
    });

    it('applies variant classes', () => {
      renderWithI18n(<Button variant="primary">Primary</Button>);
      const button = screen.getByRole('button');
      expect(button).toHaveClass('btn-primary');
    });

    it('applies size classes', () => {
      renderWithI18n(<Button size="lg">Large</Button>);
      const button = screen.getByRole('button');
      expect(button).toHaveClass('btn-lg');
    });

    it('shows loading state', () => {
      renderWithI18n(<Button loading>Loading</Button>);
      const button = screen.getByRole('button');
      expect(button).toBeDisabled();
      expect(button).toContainHTML('svg');
    });

    it('calls onClick when clicked', () => {
      const handleClick = vi.fn();
      renderWithI18n(<Button onClick={handleClick}>Click me</Button>);
      fireEvent.click(screen.getByRole('button'));
      expect(handleClick).toHaveBeenCalledTimes(1);
    });
  });

  describe('Badge', () => {
    it('renders with children', () => {
      renderWithI18n(<Badge>Test Badge</Badge>);
      expect(screen.getByText('Test Badge')).toBeInTheDocument();
    });

    it('applies variant classes', () => {
      renderWithI18n(<Badge variant="success">Success</Badge>);
      expect(screen.getByText('Success')).toHaveClass('badge-success');
    });

    it('shows dot when dot prop is true', () => {
      renderWithI18n(<Badge variant="primary" dot>With Dot</Badge>);
      const badge = screen.getByText('With Dot').closest('span');
      expect(badge).toContainHTML('span');
    });
  });

  describe('NumberInput', () => {
    it('renders label and input', () => {
      renderWithI18n(<NumberInput label="Age" defaultValue={25} />);
      expect(screen.getByLabelText('Age')).toBeInTheDocument();
      expect(screen.getByDisplayValue('25')).toBeInTheDocument();
    });

    it('shows error message', () => {
      renderWithI18n(<NumberInput label="Age" error="Invalid age" />);
      expect(screen.getByText('Invalid age')).toBeInTheDocument();
    });

    it('shows helper text', () => {
      renderWithI18n(<NumberInput label="Age" helperText="Enter your age" />);
      expect(screen.getByText('Enter your age')).toBeInTheDocument();
    });

    it('increments and decrements value', () => {
      renderWithI18n(<NumberInput label="Age" defaultValue={25} min={0} max={100} step={1} />);
      const increaseBtn = screen.getByLabelText('افزایش');
      const decreaseBtn = screen.getByLabelText('کاهش');

      fireEvent.click(increaseBtn);
      expect(screen.getByDisplayValue('26')).toBeInTheDocument();

      fireEvent.click(decreaseBtn);
      expect(screen.getByDisplayValue('25')).toBeInTheDocument();
    });
  });

  describe('Select', () => {
    it('renders label and options', () => {
      renderWithI18n(
        <Select
          label="Gender"
          options={[
            { value: 'male', label: 'Male' },
            { value: 'female', label: 'Female' },
          ]}
          defaultValue="male"
        />
      );
      expect(screen.getByLabelText('Gender')).toBeInTheDocument();
      expect(screen.getByDisplayValue('Male')).toBeInTheDocument();
    });

    it('shows placeholder when no value selected', () => {
      renderWithI18n(
        <Select
          label="Gender"
          options={[{ value: 'male', label: 'Male' }]}
          placeholder="Select gender"
        />
      );
      expect(screen.getByText('Select gender')).toBeInTheDocument();
    });

    it('shows error message', () => {
      renderWithI18n(
        <Select
          label="Gender"
          options={[{ value: 'male', label: 'Male' }]}
          error="Required"
        />
      );
      expect(screen.getByText('Required')).toBeInTheDocument();
    });
  });

  describe('cn utility', () => {
    it('merges class names correctly', () => {
      expect(cn('a', 'b')).toBe('a b');
    });

    it('handles conditional classes', () => {
      expect(cn('base', true && 'conditional')).toBe('base conditional');
      expect(cn('base', false && 'conditional')).toBe('base');
    });

    it('merges tailwind classes correctly', () => {
      expect(cn('p-2', 'p-4')).toBe('p-4');
      expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500');
    });
  });
});