import { ownerSignal } from './kpiSignals.js';
import { canonicalKpiId } from './kpiIdentity.js';
import { approvedAnnualDomains, annualMetricIds } from './annual2026.js';
import { pillars, strategicMetrics } from '../planning/catalog.js';
import { historicalMetric, metricForMonth } from './kpiMethods.js';
import { progressSeries, progressStatus } from './kpiProgress.js';
import { groupStatus, targetStatus } from './rollups.js';

const outcomeSources = {
  'strategic-metric-5': 'human-resources-1',
  'strategic-metric-6': 'human-resources-12',
  'strategic-metric-10': 'finance-1',
  'strategic-metric-18': 'resident-services-2',
};

export function metricReading(metric, observations, month) {
  const series = progressSeries(metric, observations, month);
  const reading = series.at(-1);
  return { metric, series, reading, status: ownerSignal(metric,month+'-31',progressStatus(reading?.baseline ? null : reading?.value, assessmentTarget(metric))) };
}
export function assessmentTarget(metric) { return ['review','provisional','baseline'].includes(metric.goalStatus) ? null : metric.target; }
export const goalLabels = { tracking:'Tracking only', unset:'Target not set', review:'Target needs clarification', provisional:'Provisional target', baseline:'Establishing baseline' };

export function scorecardGroups({ kind, data, metrics, observations, month, region }) {
  const read = metric => metricReading(metric, observations, month);
  const wrap = (id, name, items) => ({ id, name, items, status: groupStatus(items) });
  if (kind === 'strategic') {
    const outcomes = data.strategicMeasures?.length ? data.strategicMeasures : strategicMetrics.map(m => ({
      id: m.id, title: m.name, target: m.target, pillar_id: m.pillarId,
    }));
    return pillars.map(pillar => wrap(pillar.id, pillar.title, outcomes.filter(o => o.pillar_id === pillar.id).map(outcome => {
      const sourceId = canonicalKpiId(outcomeSources[outcome.id] || outcome.id);
      const source = metrics.find(m => m.id === sourceId);
      const target = region ? null : outcome.target;
      const metric = { ...source, id: source?.id || outcome.id, name: outcome.title, unit: target?.unit || source?.unit, visualization: source?.visualization || 'line', target };
      const result = read(metric);
      const goalIds = new Set((data.annualObjectives || []).filter(goal => goal.strategic_measure_id === outcome.id).map(goal => goal.id));
      const related = metrics.filter(m => m.planned && goalIds.has(m.annualObjectiveId));
      const series = result.series.map(point => ({ ...point, target: typeof target?.value === 'number' ? target : null }));
      return { ...result, series, id: outcome.id, source, outcome, related, status: Array.isArray(source?.signals) ? (related.length?groupStatus(related.map(read)):result.status) : target ? targetStatus(result.reading?.baseline ? null : result.reading?.value, target) : 'pending' };
    })));
  }
  if (kind === 'leadership') {
    return (data.annualObjectives || []).map(goal => wrap(goal.id, goal.title, metrics.filter(m => m.planned && m.annualObjectiveId === goal.id).map(read))).filter(group => group.items.length);
  }
  return approvedAnnualDomains.map(domain => {
    const items = Number(month.slice(0,4)) >= 2027 ? metrics.filter(m => m.planned && m.domain === domain.name).map(read) : domain.metrics.map(definition => {
      const metric = metrics.find(m => m.id === canonicalKpiId(definition.id));
      return read(metric || { ...definition, id:canonicalKpiId(definition.id), target: null, planned: false });
    });
    if (domain.name === 'Enterprise Priorities') {
      const updates = data.workContributions || [];
      const seen = new Set();
      const priorities = [...updates].sort((a,b) => b.week.localeCompare(a.week)).filter(({ priority }) => {
        if (!priority.objectiveId || seen.has(priority.id)) return false;
        seen.add(priority.id);
        return true;
      });
      const status = groupStatus([...items,...priorities.map(({ priority }) => ({ status: priority.status || 'pending' }))]);
      return { ...wrap(domain.name, domain.name, items), priorities, status };
    }
    return wrap(domain.name, domain.name, items);
  });
}

export function additionalAnnualMeasures(metrics, observations, month) {
  return metrics.filter(m => m.planned && (Number(month.slice(0,4)) >= 2027 ? !approvedAnnualDomains.some(d=>d.name === m.domain) : ![...annualMetricIds].some(id=>canonicalKpiId(id)===m.id)))
    .map(metric => metricReading(metric, observations, month));
}

export function scorecardMetrics(data, month, region) {
  return (data.metrics || []).map(metric => {
    const filtered = region ? { ...metric, target: null, annualTargets: [], methods: metric.methods?.map(version => ({
      ...version, configuration: { ...version.configuration, target: null, baseline: null },
    })), baseline: null } : metric;
    const result=historicalMetric(filtered,month+'-31',data.observations || []) || metricForMonth(filtered, month);
    return {...result,...(metric.signals?{signals:metric.signals,signalOwners:metric.signalOwners,reporters:metric.reporters}:{})};
  });
}
