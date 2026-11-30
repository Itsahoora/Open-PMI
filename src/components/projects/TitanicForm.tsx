import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BadgeCheck,
  FlaskConical,
  RotateCcw,
} from 'lucide-react';
import { Badge, Button, NumberInput, Panel, ProgressBar, Select } from '../ui';
import { useI18n } from '../../i18n';
import { predictTitanic } from '../../utils/tauri';
import type { TitanicInput, TitanicOutput } from '../../types';

interface TitanicFormProps {
  onPredict?: (input: TitanicInput) => Promise<void>;
}

const INITIAL_INPUT: TitanicInput = {
  pclass: 3,
  sex: 'male',
  age: 30,
  sibsp: 0,
  parch: 0,
  fare: 32.0,
  embarked: 'S',
};

export function TitanicForm({ onPredict }: TitanicFormProps) {
  const { t, formatPercent } = useI18n();
  const [formData, setFormData] = useState<TitanicInput>(INITIAL_INPUT);
  const [result, setResult] = useState<TitanicOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleChange = (field: keyof TitanicInput, value: string | number) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setResult(null);
    setError(null);
  };

  const validateForm = (): boolean => {
    if (formData.age < 0 || formData.age > 120) {
      setError(t('form.ageError'));
      return false;
    }
    if (formData.fare < 0) {
      setError(t('form.fareError'));
      return false;
    }
    if (formData.sibsp < 0 || formData.sibsp > 10) {
      setError(t('form.sibspError'));
      return false;
    }
    if (formData.parch < 0 || formData.parch > 10) {
      setError(t('form.parchError'));
      return false;
    }
    return true;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!validateForm()) return;

    setIsLoading(true);
    setError(null);

    try {
      const prediction = await predictTitanic(formData);
      setResult(prediction);
      await onPredict?.(formData);
    } catch (err) {
      console.error('Titanic prediction failed:', err);
      setError(t('form.genericError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleReset = () => {
    setFormData(INITIAL_INPUT);
    setResult(null);
    setError(null);
  };

  const classOptions = [
    { value: '1', label: t('form.class1') },
    { value: '2', label: t('form.class2') },
    { value: '3', label: t('form.class3') },
  ];
  const sexOptions = [
    { value: 'male', label: t('form.male') },
    { value: 'female', label: t('form.female') },
  ];
  const portOptions = [
    { value: 'C', label: t('form.portC') },
    { value: 'Q', label: t('form.portQ') },
    { value: 'S', label: t('form.portS') },
  ];

  const survived = result?.prediction === 1;

  return (
    <form onSubmit={handleSubmit} className="animate-page space-y-6" noValidate>
      <section className="instrument animate-card">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-theme-border pb-4">
          <div>
            <p className="section-kicker">{t('common.tabular')}</p>
            <h2 className="text-xl font-semibold text-theme-text">{t('project.prediction')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-theme-text-secondary">
              {t('project.titanic.short')}
            </p>
          </div>
          <Badge variant="primary" dot>
            {t('common.localOnly')}
          </Badge>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Select
            label={t('form.passengerClass')}
            options={classOptions}
            value={String(formData.pclass)}
            onChange={(event) => handleChange('pclass', Number.parseInt(event.target.value, 10))}
            placeholder={t('form.selectClass')}
          />
          <Select
            label={t('form.sex')}
            options={sexOptions}
            value={formData.sex}
            onChange={(event) => handleChange('sex', event.target.value as TitanicInput['sex'])}
            placeholder={t('form.selectSex')}
          />
          <NumberInput
            label={t('form.age')}
            value={formData.age}
            onChange={(event) => handleChange('age', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={120}
            step={0.5}
            helperText={t('form.ageHelp')}
          />
          <NumberInput
            label={t('form.sibsp')}
            value={formData.sibsp}
            onChange={(event) => handleChange('sibsp', Number.parseInt(event.target.value, 10) || 0)}
            min={0}
            max={10}
            step={1}
            helperText={t('form.sibspHelp')}
          />
          <NumberInput
            label={t('form.parch')}
            value={formData.parch}
            onChange={(event) => handleChange('parch', Number.parseInt(event.target.value, 10) || 0)}
            min={0}
            max={10}
            step={1}
            helperText={t('form.parchHelp')}
          />
          <NumberInput
            label={t('form.fare')}
            value={formData.fare}
            onChange={(event) => handleChange('fare', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={600}
            step={0.5}
            unit="£"
            helperText={t('form.fareHelp')}
          />
          <Select
            label={t('form.embarked')}
            options={portOptions}
            value={formData.embarked}
            onChange={(event) => handleChange('embarked', event.target.value as TitanicInput['embarked'])}
            placeholder={t('form.selectPort')}
            helperText={t('form.embarkedHelp')}
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-theme-border pt-5">
          <Button type="submit" loading={isLoading} startIcon={<FlaskConical className="h-4 w-4" />}>
            {t('form.predictTitanic')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={handleReset}
            disabled={isLoading}
            startIcon={<RotateCcw className="h-4 w-4" />}
          >
            {t('common.reset')}
          </Button>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="animate-card flex items-start gap-3 rounded-xl border border-theme-danger/30 bg-theme-danger-dim p-4"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-theme-danger" aria-hidden="true" />
          <div>
            <p className="font-semibold text-theme-danger">{t('form.errorTitle')}</p>
            <p className="mt-1 text-sm text-theme-text-secondary">{error}</p>
          </div>
        </div>
      )}

      {result && (
        <Panel
          title={t('form.result')}
          subtitle={t('project.titanic.short')}
          icon={<BadgeCheck className="h-5 w-5" />}
          className="animate-card stagger-2"
          actions={
            <Badge variant={survived ? 'success' : 'danger'} dot>
              {t(survived ? 'form.resultSurvived' : 'form.resultNotSurvived')}
            </Badge>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-theme-text-muted">
                {t('form.survivalProbability')}
              </p>
              <p className="metric-value mt-2" dir="ltr">
                {formatPercent(result.survival_probability)}
              </p>
              <ProgressBar
                value={result.survival_probability}
                max={1}
                showLabel={false}
                variant="success"
                size="lg"
                className="mt-4"
              />
            </div>
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-theme-text-muted">
                {t('form.confidence')}
              </p>
              <p className="metric-value mt-2" dir="ltr">
                {formatPercent(result.confidence)}
              </p>
              <ProgressBar
                value={result.confidence}
                max={1}
                showLabel={false}
                variant="info"
                size="lg"
                className="mt-4"
              />
            </div>
          </div>

          <div className="mt-5 flex items-start gap-3 rounded-xl border border-theme-info/30 bg-theme-info-dim p-4">
            <Activity className="mt-0.5 h-4 w-4 shrink-0 text-theme-info" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-theme-info">{t('form.interpretationLabel')}</p>
              <p className="mt-1 text-sm leading-relaxed text-theme-text-secondary">
                {t('form.interpretation', { value: formatPercent(result.survival_probability) })}
              </p>
            </div>
          </div>
        </Panel>
      )}
    </form>
  );
}
