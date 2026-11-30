import { historicalMetric, metricForMonth } from './kpiMethods.js';
const latestResult = rows => [...rows].sort((a, b) => `${a.observedOn}:${a.recordedAt || ''}:${a.id}`.localeCompare(`${b.observedOn}:${b.recordedAt || ''}:${b.id}`)).at(-1);

// Each published rule set is applied only to its own observations.
export function calculateResult(metric, entries) {
  const rows = entries.filter(e => e.kind !== 'support');
  if (!rows.length) return null;
  if (['weighted_rate','ratio_of_totals'].includes(metric.aggregation)) {
    if (rows.some(e => e.numerator == null || e.denominator == null || !Number.isFinite(Number(e.numerator)) || !Number.isFinite(Number(e.denominator)) || (metric.aggregation === 'weighted_rate' && !(Number(e.denominator) > 0)))) return null;
    const denominator = rows.reduce((n, e) => n + Number(e.denominator), 0);
    return denominator === 0 ? null : rows.reduce((n, e) => n + Number(e.numerator), 0) / denominator * (metric.aggregation === 'weighted_rate' ? 100 : 1);
  }
  if (rows.some(e => e.value == null || !Number.isFinite(Number(e.value)))) return null;
  if (['sum', 'cumulative'].includes(metric.aggregation)) return rows.reduce((n, e) => n + Number(e.value), 0);
  if (metric.aggregation === 'average') return rows.reduce((n, e) => n + Number(e.value), 0) / rows.length;

  return Number(latestResult(rows).value);
}
export function progressSeries(metric, observations, month) {
  const rows = observations.filter(e => e.metricId === metric.id && e.period.slice(0, 4) === month.slice(0, 4));
  return Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => {
    const period = month.slice(0, 4) + '-' + String(i + 1).padStart(2, '0');
    const historical=historicalMetric(metric,period+'-31',rows);
    const effective = historical || metricForMonth(metric, period), method = effective.method;
    if (!historical && metric.methods && (!method || period < method.configuration.startsOn?.slice(0,7))) return { period, value: null, state: 'not_started' };
    const eligible = rows.filter(e => (effective.aggregation === 'cumulative' || effective.reportingMode === 'snapshot' ? e.period <= period : e.period === period) && (!method || e.methodVersionId === method.id));
    const latest = latestResult(eligible.filter(e => e.kind !== 'support'));
    const baseline=effective.reportingMode==='snapshot' && !latest && (metric.baselines?.some(b=>b.date===effective.baseline?.date) || ((!method || method.effective_from<=effective.baseline?.date) && effective.baseline?.date.slice(0,4)===period.slice(0,4))) && effective.baseline?.date<=period+'-31' ? effective.baseline : null;
    return { period, observedOn:effective.reportingMode === 'snapshot' ? latest?.observedOn : undefined, baseline:!!baseline, carried:!!latest && latest.period!==period, value:baseline ? baseline.value : calculateResult(effective, eligible), methodId: method?.id, version: method?.version, target: effective.target, unit: effective.unit, state: eligible.length ? 'reported' : 'missing' };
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
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value) + (unit === 'percent' ? '%' : unit === 'ratio' ? '' : unit ? ` ${unit}` : '');
}
