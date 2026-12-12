export const genders = {
  girl: 'Girl',
  boy: 'Boy',
  nonbinary: 'Nonbinary',
  another: 'Another gender',
  unspecified: 'Prefer not to say'
};

export type Gender = keyof typeof genders;

export interface Child {
  id: number;
  name: string;
  gender: Gender;
  birthDate: string;
  hasPhoto: boolean;
  photoVersion: number;
}

export interface Measurement {
  id: number;
  childId: number;
  measuredOn: string;
  heightCm: number | null;
  weightKg: number | null;
}

export interface Journal {
  children: Child[];
  measurements: Measurement[];
}

export type Metric = 'heightCm' | 'weightKg';
export type ChartMode = 'age' | 'calendar' | 'change';

export const metrics = {
  heightCm: { label: 'Height', unit: 'cm' },
  weightKg: { label: 'Weight', unit: 'kg' }
};

const colors = [
  { line: '#7050c6', fill: '#eaddff', text: '#4c2e96' },
  { line: '#b65329', fill: '#ffe3c3', text: '#833619' },
  { line: '#3278ad', fill: '#dcefff', text: '#25598a' },
  { line: '#aa467d', fill: '#fce0f0', text: '#80315b' },
  { line: '#986a16', fill: '#fff0b6', text: '#705010' },
  { line: '#287c87', fill: '#dcf4f1', text: '#195964' }
];

export function childColor(id: number) {
  return colors[(Math.abs(id) - 1) % colors.length];
}

export function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase() ?? '')
    .join('');
}

export function photoUrl(child: Child) {
  return child.hasPhoto ? `/api/children/${child.id}/photo?v=${child.photoVersion}` : '';
}

const dayMs = 86_400_000;
const dateOptions = { timeZone: 'UTC' } as const;
const shortDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, day: 'numeric', month: 'short', year: 'numeric' });
const monthDate = new Intl.DateTimeFormat('en-GB', { ...dateOptions, day: 'numeric', month: 'short', year: '2-digit' });
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 6 });

export function today() {
  return localDate.format(new Date());
}

export function dateLabel(date: string) {
  return shortDate.format(new Date(`${date}T00:00:00Z`));
}

export function calendarTick(day: number) {
  return monthDate.format(new Date(day * dayMs));
}

export function measurementValue(value: number) {
  if (value !== 0 && (Math.abs(value) < 0.000001 || Math.abs(value) >= 1e9)) {
    return value.toExponential(3);
  }
  return number.format(value);
}

function dayNumber(date: string) {
  return Date.parse(`${date}T00:00:00Z`) / dayMs;
}

export function ageInDays(birthDate: string, measuredOn: string) {
  return dayNumber(measuredOn) - dayNumber(birthDate);
}

function monthAnniversary(start: string, offset: number) {
  const [year, month, day] = start.split('-').map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1 + offset + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getTime() / dayMs;
}

export function elapsedMonths(start: string, end: string) {
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  const endDay = dayNumber(end);
  let months = (endYear - startYear) * 12 + endMonth - startMonth;
  if (monthAnniversary(start, months) > endDay) months -= 1;
  const lastAnniversary = monthAnniversary(start, months);
  const nextAnniversary = monthAnniversary(start, months + 1);
  return months + (endDay - lastAnniversary) / (nextAnniversary - lastAnniversary);
}

export function durationLabel(months: number) {
  const completeMonths = Math.floor(months + 1e-8);
  const years = Math.floor(completeMonths / 12);
  const remainder = completeMonths % 12;
  return [years ? `${years}y` : '', remainder ? `${remainder}m` : ''].filter(Boolean).join(' ') || (completeMonths === 0 ? '< 1m' : '0m');
}

export function ageLabel(birthDate: string, on = today()) {
  return durationLabel(elapsedMonths(birthDate, on));
}

export const chartModes = {
  age: { label: 'By age', caption: 'Each point shows the child’s age on the measurement date.', axis: 'Age at measurement' },
  calendar: { label: 'By date', caption: 'Each point shows the date of the measurement.', axis: 'Measurement date' },
  change: { label: 'Since first entry', caption: 'Each child starts at zero. The chart shows change from their first reading for this measure.', axis: 'Time since first reading' }
};

export interface GrowthPoint {
  x: number;
  y: number;
  measurement: Measurement;
}

export function growthSeries(children: Child[], measurements: Measurement[], metric: Metric, mode: ChartMode) {
  const byChild = new Map<number, Measurement[]>();
  for (const measurement of measurements) {
    if (measurement[metric] === null) continue;
    const readings = byChild.get(measurement.childId) ?? [];
    readings.push(measurement);
    byChild.set(measurement.childId, readings);
  }

  return children.flatMap((child) => {
    const entries = byChild.get(child.id)?.sort((a, b) => a.measuredOn.localeCompare(b.measuredOn));
    if (!entries?.length) return [];
    const first = entries[0];
    const points: GrowthPoint[] = entries.map((measurement) => {
      const value = measurement[metric] as number;
      const x = mode === 'calendar' ? dayNumber(measurement.measuredOn) :
        elapsedMonths(mode === 'age' ? child.birthDate : first.measuredOn, measurement.measuredOn);
      return { x, y: mode === 'change' ? value - (first[metric] as number) : value, measurement };
    });
    return [{ child, points }];
  });
}
