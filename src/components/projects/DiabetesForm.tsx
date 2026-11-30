import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { Badge, Button, NumberInput, Panel, ProgressBar } from '../ui';
import { useI18n } from '../../i18n';
import { predictDiabetes } from '../../utils/tauri';
import type { DiabetesInput, DiabetesOutput } from '../../types';

interface DiabetesFormProps {
  onPredict?: (input: DiabetesInput) => Promise<void>;
}

const INITIAL_INPUT: DiabetesInput = {
  pregnancies: 1,
  glucose: 120,
  blood_pressure: 70,
  skin_thickness: 20,
  insulin: 80,
  bmi: 25.0,
  diabetes_pedigree: 0.5,
  age: 35,
};

export function DiabetesForm({ onPredict }: DiabetesFormProps) {
  const { t, formatPercent } = useI18n();
  const [formData, setFormData] = useState<DiabetesInput>(INITIAL_INPUT);
  const [result, setResult] = useState<DiabetesOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const handleChange = (field: keyof DiabetesInput, value: number) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setResult(null);
    setError(null);
  };

  const validateForm = (): boolean => {
    if (formData.pregnancies < 0 || formData.pregnancies > 20) {
      setError(t('form.pregnanciesError'));
      return false;
    }
    if (formData.glucose < 0 || formData.glucose > 300) {
      setError(t('form.glucoseError'));
      return false;
    }
    if (formData.blood_pressure < 0 || formData.blood_pressure > 200) {
      setError(t('form.bloodPressureError'));
      return false;
    }
    if (formData.skin_thickness < 0 || formData.skin_thickness > 100) {
      setError(t('form.skinThicknessError'));
      return false;
    }
    if (formData.insulin < 0 || formData.insulin > 1000) {
      setError(t('form.insulinError'));
      return false;
    }
    if (formData.bmi < 10 || formData.bmi > 60) {
      setError(t('form.bmiError'));
      return false;
    }
    if (formData.diabetes_pedigree < 0 || formData.diabetes_pedigree > 3) {
      setError(t('form.pedigreeError'));
      return false;
    }
    if (formData.age < 18 || formData.age > 100) {
      setError(t('form.ageErrorDiabetes'));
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
      const prediction = await predictDiabetes(formData);
      setResult(prediction);
      onPredict?.(formData);
    } catch (err) {
      console.error('Diabetes prediction failed:', err);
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

  const classOne = result?.prediction === 1;

  return (
    <form onSubmit={handleSubmit} className="animate-page space-y-6" noValidate>
      <div
        role="note"
        className="animate-card flex items-start gap-3 rounded-xl border border-theme-warning/30 bg-theme-warning-dim p-4"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-theme-warning-dim text-theme-warning">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <p className="font-semibold text-theme-warning">{t('form.medicalDisclaimer')}</p>
          <p className="mt-1 text-sm leading-relaxed text-theme-text-secondary">{t('disclaimer.full')}</p>
        </div>
      </div>

      <section className="instrument animate-card stagger-1">
        <header className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-theme-border pb-4">
          <div>
            <p className="section-kicker">{t('common.medical')}</p>
            <h2 className="text-xl font-semibold text-theme-text">{t('project.prediction')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-theme-text-secondary">
              {t('project.diabetes.short')}
            </p>
          </div>
          <Badge variant="warning" dot>
            {t('disclaimer.short')}
          </Badge>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <NumberInput
            label={t('form.pregnancies')}
            value={formData.pregnancies}
            onChange={(event) => handleChange('pregnancies', Number.parseInt(event.target.value, 10) || 0)}
            min={0}
            max={20}
            step={1}
            helperText={t('form.pregnanciesHelp')}
          />
          <NumberInput
            label={t('form.glucose')}
            value={formData.glucose}
            onChange={(event) => handleChange('glucose', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={300}
            step={1}
            unit="mg/dL"
            helperText={t('form.glucoseHelp')}
          />
          <NumberInput
            label={t('form.bloodPressure')}
            value={formData.blood_pressure}
            onChange={(event) => handleChange('blood_pressure', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={200}
            step={1}
            unit="mmHg"
            helperText={t('form.bloodPressureHelp')}
          />
          <NumberInput
            label={t('form.skinThickness')}
            value={formData.skin_thickness}
            onChange={(event) => handleChange('skin_thickness', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={100}
            step={1}
            unit="mm"
            helperText={t('form.skinThicknessHelp')}
          />
          <NumberInput
            label={t('form.insulin')}
            value={formData.insulin}
            onChange={(event) => handleChange('insulin', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={1000}
            step={1}
            unit="μU/mL"
            helperText={t('form.insulinHelp')}
          />
          <NumberInput
            label={t('form.bmi')}
            value={formData.bmi}
            onChange={(event) => handleChange('bmi', Number.parseFloat(event.target.value) || 0)}
            min={10}
            max={60}
            step={0.1}
            helperText={t('form.bmiHelp')}
          />
          <NumberInput
            label={t('form.pedigree')}
            value={formData.diabetes_pedigree}
            onChange={(event) => handleChange('diabetes_pedigree', Number.parseFloat(event.target.value) || 0)}
            min={0}
            max={3}
            step={0.01}
            helperText={t('form.pedigreeHelp')}
          />
          <NumberInput
            label={t('form.ageYears')}
            value={formData.age}
            onChange={(event) => handleChange('age', Number.parseFloat(event.target.value) || 0)}
            min={18}
            max={100}
            step={1}
            helperText={t('form.ageHelp')}
          />
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-theme-border pt-5">
          <Button type="submit" loading={isLoading} startIcon={<Activity className="h-4 w-4" />}>
            {t('form.predictDiabetes')}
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
          subtitle={t('project.diabetes.short')}
          icon={<Activity className="h-5 w-5" />}
          className="animate-card stagger-2"
          actions={
            <Badge variant={classOne ? 'warning' : 'success'} dot>
              {t(classOne ? 'form.resultClass1' : 'form.resultClass0')}
            </Badge>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-theme-border bg-theme-bg-secondary/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-theme-text-muted">
                {t('form.diabetesProbability')}
              </p>
              <p className="metric-value mt-2" dir="ltr">
                {formatPercent(result.diabetes_probability)}
              </p>
              <ProgressBar
                value={result.diabetes_probability}
                max={1}
                showLabel={false}
                variant="warning"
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

          <div className="mt-5 flex items-start gap-3 rounded-xl border border-theme-warning/30 bg-theme-warning-dim p-4">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-theme-warning" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold text-theme-warning">
                {t('form.resultDisclaimerLabel')}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-theme-text-secondary">
                {t('disclaimer.full')}
              </p>
            </div>
          </div>
        </Panel>
      )}
    </form>
  );
}
