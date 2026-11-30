export function annualTargetAt(metric, month, fallback) {
  const latest = (metric.annualTargets || []).filter(t => t.effectiveMonth.slice(0,4) === month.slice(0,4) && t.effectiveMonth.slice(0,7) <= month).at(-1);
  return latest ? latest.target?.value == null ? null : latest.target : fallback;
}
export const formulas = {
  reported: { label: 'Use the reported number', inputs: ['value'], defaults: ['Reported result'], equation: 'Reported result' },
  percentage: { label: 'Percentage', inputs: ['numerator', 'denominator'], defaults: ['Participating or successful count', 'Eligible total'], equation: 'A ÷ B × 100' },
  ratio: { label: 'Ratio', inputs: ['numerator', 'denominator'], defaults: ['Amount being compared', 'Comparison amount'], equation: 'A ÷ B' },
  difference: { label: 'Difference', inputs: ['numerator', 'denominator'], defaults: ['Starting amount', 'Amount to subtract'], equation: 'A − B' },
  growth: { label: 'Percentage change', inputs: ['numerator', 'denominator'], defaults: ['Current value', 'Previous value'], equation: '(A − B) ÷ |B| × 100' },
  weighted_blend: { label: 'Weighted percentage blend', inputs: [], defaults: [], equation: 'Each reported percentage × its weight' },
};
export const aggregations = {
  latest: 'Use the latest observation in each month',
  sum: 'Add separate contributions within each month',
  cumulative: 'Running total, restarting when rules or year change',
  average: 'Average the reported results in each month',
  weighted_rate: 'Combine counts, then calculate the percentage',
  ratio_of_totals: 'Combine amounts, then calculate their ratio',
};
export function formulaResult(config, inputs) {
  const type = config.formula || 'reported';
  if (type === 'weighted_blend') {
    if (blendProblem(config)) return null;
    const components = config.components;
    if (components.some(c => inputs[c.key] == null || inputs[c.key] === '' || !Number.isFinite(Number(inputs[c.key])) || Number(inputs[c.key]) < 0 || Number(inputs[c.key]) > 100)) return null;
    return components.reduce((sum, c) => sum + Number(inputs[c.key]) * Number(c.weight) / 100, 0);
  }
  const keys = formulas[type]?.inputs;
  if (!keys || keys.some(key => inputs[key] == null || inputs[key] === '' || !Number.isFinite(Number(inputs[key])))) return null;
  const a = Number(inputs.numerator), b = Number(inputs.denominator);
  if (['percentage', 'ratio', 'growth'].includes(type) && b === 0) return null;
  if (type === 'percentage' && (a < 0 || b <= 0)) return null;
  const value = type === 'reported' ? Number(inputs.value) : type === 'percentage' ? a / b * 100 : type === 'ratio' ? a / b : type === 'difference' ? a - b : (a - b) / Math.abs(b) * 100;
  return Number.isFinite(value) ? value : null;
}
export function methodAt(metric, date) {
  return (metric.methods || []).filter(m => m.state === 'published' && m.effective_from <= date).sort((a, b) => a.effective_from.localeCompare(b.effective_from) || a.version - b.version).at(-1);
}
export function entryMethod(metric,date,versionId) {
  return (versionId && metric.methods?.find(m=>m.state==='published' && m.id===versionId)) || methodAt(metric,date) || [...(metric.methods || [])].filter(m=>m.state==='published').sort((a,b)=>b.effective_from.localeCompare(a.effective_from)||b.version-a.version)[0];
}
// Explicit admin records can use a published rule set outside its planned dates.
export function historicalMetric(metric,date,observations=[]) {
  const rows=observations.filter(e=>e.metricId===metric.id && e.kind!=='support' && e.observedOn<=date && e.period.slice(0,4)===date.slice(0,4));
  const latest=[...rows].sort((a,b)=>(a.observedOn+':'+(a.recordedAt || '')+':'+a.id).localeCompare(b.observedOn+':'+(b.recordedAt || '')+':'+b.id)).at(-1);
  if(!latest?.adminPeriodOverride)return null;
  const method=metric.methods?.find(m=>m.id===latest.methodVersionId),cfg=method?.configuration || metric;
  if(cfg.reportingMode!=='snapshot' && cfg.aggregation!=='cumulative' && latest.period!==date.slice(0,7))return null;
  return {...metric,...cfg,method,planned:true,historical:true,target:annualTargetAt(metric,date.slice(0,7),Number(cfg.year)===Number(date.slice(0,4))?cfg.target:null)};
}
// A baseline is expressed in the unit active on its date; never carry it across a unit change.
export function baselineAt(metric,date,configuration=methodAt(metric,date)?.configuration || metric) {
  const versions=(metric.methods || []).filter(v=>v.state==='published' && v.effective_from<=date).sort((a,b)=>a.effective_from.localeCompare(b.effective_from)||a.version-b.version);
  const lastDifferent=versions.findLastIndex(v=>v.configuration.unit!==configuration.unit);
  const boundary=lastDifferent>=0 ? versions[lastDifferent+1]?.effective_from : null;
  const eligible=b=>b && b.date<=date && (!boundary || b.date>=boundary);
  return (metric.baselines || []).filter(eligible).sort((a,b)=>a.date.localeCompare(b.date)).at(-1) || (eligible(configuration.baseline) ? configuration.baseline : null);
}
export function metricForMonth(metric, month) {
  const baseline=baselineAt(metric,month+'-31');
  if (!metric.methods) return { ...metric, baseline, target: annualTargetAt(metric, month, metric.target) };
  const method = methodAt(metric, month + '-31');
  if (!method) return { ...metric, planned: false, method: null };
  const config = method.configuration;
  const override = (metric.annualTargets || []).some(t => t.effectiveMonth.slice(0,4) === month.slice(0,4) && t.effectiveMonth.slice(0,7) <= month);
  const target = annualTargetAt(metric, month, config.target || null);
  return { ...metric, ...config, id: metric.id, methods: metric.methods, department: config.relatedDepartment, method, baseline, planned: config.year === Number(month.slice(0,4)) && !!config.annualObjectiveId, target, ...(override ? {goalStatus:target ? 'set' : 'tracking'} : {}) };
}
export function blendProblem(config) {
  const components = config.components;
  if (!Array.isArray(components) || components.length < 2 || components.length > 12) return 'Add between two and twelve percentage components.';
  if (new Set(components.map(c => c.key)).size !== components.length || components.some(c => !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(c.key) || !c.label?.trim() || c.weight == null || c.weight === '' || !Number.isFinite(Number(c.weight)) || Number(c.weight) <= 0)) return 'Give each component a unique key, label and positive weight.';
  return Math.abs(components.reduce((sum,c) => sum + Number(c.weight),0) - 100) > 0.000001 ? 'Component weights must total 100%.' : '';
}
export function inputFields(config) {
  if (config.formula === 'weighted_blend') return (config.components || []).map(c => ({...c,label:`${c.label} · ${c.weight}% weight`}));
  const formula = formulas[config.formula] || formulas.reported;
  return formula.inputs.map((key,i) => ({key,label:config.inputLabels?.[key] || formula.defaults[i]}));
}
export function methodDescription(config) {
  if (config.formula === 'weighted_blend') return (config.components || []).map(c => `${c.label} × ${c.weight}%`).join(' + ') + '. Use the latest reported blend; supporting work does not change the result.';
  const type = config.formula || 'reported', labels = config.inputLabels || {}, defaults = formulas[type]?.defaults || ['Result'];
  const a = labels.numerator || defaults[0], b = labels.denominator || defaults[1];
  const equation = type === 'reported' ? (labels.value || 'Reported result') : type === 'percentage' ? `${a} ÷ ${b} × 100` : type === 'ratio' ? `${a} ÷ ${b}` : type === 'difference' ? `${a} − ${b}` : `(${a} − ${b}) ÷ |${b}| × 100`;
  return config.reportingMode==='snapshot' ? equation + '. Latest reported value; the original reporting date stays visible between updates.' : `${equation}. ${aggregations[config.aggregation] || ''}.`;
}
export function compatibleAggregations(formula, unit) {
  return Object.entries(aggregations).filter(([key]) => {
    if (key === 'weighted_rate') return formula === 'percentage';
    if (key === 'ratio_of_totals') return formula === 'ratio';
    if (['sum', 'cumulative'].includes(key)) return !['percent', 'ratio', 'days'].includes(unit) && !['percentage', 'ratio', 'growth'].includes(formula);
    return true;
  });
}
export function configurationProblem(config) {
  if (!config.name?.trim()) return 'Give this KPI a name.';
  if (!config.definition?.trim()) return 'Explain what this KPI tells the team.';
  if (!config.sourceNote?.trim()) return 'Describe where the numbers come from and what to include.';
  if (!config.ownerDepartments?.length) return 'Choose at least one department responsible for success.';
  if (!config.annualObjectiveId) return 'Connect this KPI to an annual objective.';
  if (!config.startsOn || !config.effectiveFrom) return 'Choose the tracking start and when these rules take effect.';
  if (config.effectiveFrom < config.startsOn || Number(config.effectiveFrom.slice(0,4)) !== config.year) return 'The effective date must be on or after the tracking start and within the planning year.';
  if (config.target && (config.target.value == null || !Number.isFinite(Number(config.target.value)))) return 'Enter a numeric target or clear the target field.';
  if (!compatibleAggregations(config.formula, config.unit).some(([key]) => key === config.aggregation)) return 'Choose a calculation and monthly combination rule that work together.';
  if (['percentage','growth','weighted_blend'].includes(config.formula) && config.unit !== 'percent') return 'Percentage calculations use percent units.';
  if (config.formula === 'weighted_blend') return blendProblem(config);
  if (!formulas[config.formula]?.inputs.every(key => config.inputLabels?.[key]?.trim())) return 'Name each input so the person entering data knows what to report.';
  return '';
}
