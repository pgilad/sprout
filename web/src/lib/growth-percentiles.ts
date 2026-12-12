import { ageInDays } from './journal.ts';
import type { Child, Measurement, Metric } from './journal';
import reference from './reference/who-growth.json' with { type: 'json' };

const daysPerMonth = 30.4375;
const firstReferenceMonth = 61;
const firstStandingDay = 731;

export const growthReferenceUrl = 'https://www.who.int/tools/growth-reference-data-for-5to19-years';

export function usesLength(birthDate: string, measuredOn: string) {
  const days = ageInDays(birthDate, measuredOn);
  return days >= 0 && days < firstStandingDay;
}

function coefficients(table: typeof reference.girl.heightCm, days: number) {
  if (days < table.days.length) return table.days[days];

  const age = days / daysPerMonth;
  const month = Math.floor(age);
  const index = month - firstReferenceMonth;
  const lower = table.months[index];
  if (!lower) return undefined;

  // WHO AnthroPlus uses the last published values through the end of the final month.
  const upper = table.months[index + 1] ?? lower;
  return lower.map((value, i) => value + (age - month) * (upper[i] - value));
}

function normalPercentile(z: number) {
  if (z === 0) return 50;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const density = Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  const tail = density * t * (0.319381530 + t * (-0.356563782 +
    t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return 100 * (z < 0 ? tail : 1 - tail);
}

export function growthPercentile(child: Child, measurement: Measurement, metric: Metric): number | null {
  if (child.gender !== 'girl' && child.gender !== 'boy') return null;

  const value = measurement[metric];
  const days = ageInDays(child.birthDate, measurement.measuredOn);
  if (value === null || !Number.isFinite(value) || value <= 0 || !Number.isInteger(days) || days < 0) return null;
  const lms = coefficients(reference[child.gender][metric], days);
  if (!lms) return null;

  const [power, median, spread] = lms;
  const logRatio = Math.log(value) - Math.log(median);
  const z = power === 0 ? logRatio / spread : Math.expm1(power * logRatio) / (power * spread);
  // WHO reports percentiles only within the fitted range. The labels show the tails as bounds.
  return normalPercentile(Math.max(-3, Math.min(3, z)));
}

const ordinals = new Intl.PluralRules('en', { type: 'ordinal' });
const suffixes: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };

export function percentileLabel(percentile: number) {
  if (percentile < 1) return 'below 1st percentile';
  if (percentile > 99) return 'above 99th percentile';
  const whole = Math.round(percentile);
  return `${whole}${suffixes[ordinals.select(whole)]} percentile`;
}
