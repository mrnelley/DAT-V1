// One calculation policy per KPI. Supporting work never changes the numeric result.
export function calculateResult(metric, entries) {
  const rows = entries.filter(e => e.kind !== 'support');
  if (!rows.length) return null;
  if (metric.aggregation === 'weighted_rate') {
    if (rows.some(e => e.numerator == null || e.denominator == null || !Number.isFinite(Number(e.numerator)) || !Number.isFinite(Number(e.denominator)) || !(Number(e.denominator) > 0))) return null;
    return rows.reduce((n, e) => n + Number(e.numerator), 0) / rows.reduce((n, e) => n + Number(e.denominator), 0) * 100;
  }
  if (rows.some(e => e.value == null || !Number.isFinite(Number(e.value)))) return null;
  if (['sum', 'cumulative'].includes(metric.aggregation)) return rows.reduce((n, e) => n + Number(e.value), 0);
  if (metric.aggregation === 'average') return rows.reduce((n, e) => n + Number(e.value), 0) / rows.length;
  const latest = [...rows].sort((a, b) => `${a.observedOn}:${a.recordedAt || ''}:${a.id}`.localeCompare(`${b.observedOn}:${b.recordedAt || ''}:${b.id}`)).at(-1);
  return Number(latest.value);
}
export function progressSeries(metric, observations, month) {
  const rows = observations.filter(e => e.metricId === metric.id && e.period.slice(0, 4) === month.slice(0, 4));
  return Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => {
    const period = month.slice(0, 4) + '-' + String(i + 1).padStart(2, '0');
    const eligible = rows.filter(e => metric.aggregation === 'cumulative' ? e.period <= period : e.period === period);
    return { period, value: calculateResult(metric, eligible) };
  });
}
export function progressStatus(value, target) {
  if (value == null || !target || target.value == null) return 'pending';
  const t = Number(target.value);
  const pass = ({ gte: value >= t, gt: value > t, lte: value <= t, lt: value < t })[target.operator];
  return pass == null ? 'pending' : pass ? 'good' : 'watch';
}
export function formatKpi(value, unit) {
  if (value == null) return 'Not reported';
  if (unit === 'USD') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(value);
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value) + (unit === 'percent' ? '%' : unit === 'ratio' ? '×' : unit ? ` ${unit}` : '');
}
