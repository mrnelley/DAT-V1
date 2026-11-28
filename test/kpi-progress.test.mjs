import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateResult, progressSeries, progressStatus } from '../src/features/scorecards/kpiProgress.js';

const result = (value, overrides = {}) => ({ id: 'entry', metricId: 'units', period: '2026-02', observedOn: '2026-02-03', kind: 'result', value, ...overrides });
test('repeated contributions in one department/month are added; supporting work is excluded', () => {
  assert.equal(calculateResult({ aggregation: 'sum' }, [result(12), result(8), result(999, { kind: 'support' })]), 20);
});
test('snapshot KPIs use observation date, then recording order, without summing snapshots', () => {
  const rows = [result(50, { observedOn: '2026-02-20', recordedAt: '2026-02-21T10:00:00Z' }), result(100, { observedOn: '2026-02-01' }), result(55, { observedOn: '2026-02-20', recordedAt: '2026-02-22T10:00:00Z' })];
  assert.equal(calculateResult({ aggregation: 'latest' }, rows), 55);
});
test('utilization combines population counts instead of averaging percentages', () => {
  const metric = { aggregation: 'weighted_rate' };
  assert.equal(calculateResult(metric, [result(90, { numerator: 9, denominator: 10 }), result(10, { numerator: 9, denominator: 90 })]), 18);
  assert.equal(calculateResult(metric, [result(90)]), null);
  assert.equal(calculateResult(metric, [result(90, { numerator: 9, denominator: Infinity })]), null);
});
test('cumulative totals carry across empty months and exclude the prior year', () => {
  const series = progressSeries({ id: 'units', aggregation: 'cumulative' }, [result(999, { period: '2025-12' }), result(4, { period: '2026-01' }), result(3)], '2026-03');
  assert.deepEqual(series.map(p => p.value), [4, 7, 7]);
  assert.equal(progressSeries({ id: 'units', aggregation: 'sum' }, [result(3)], '2026-03').at(-1).value, null);
});
test('target assessment respects strict and lower-is-better comparisons and missing data', () => {
  assert.equal(progressStatus(4, { operator: 'lte', value: 5 }), 'good');
  assert.equal(progressStatus(5, { operator: 'lt', value: 5 }), 'watch');
  assert.equal(progressStatus(null, { operator: 'gte', value: 5 }), 'pending');
  assert.equal(progressStatus(4, null), 'pending');
});
