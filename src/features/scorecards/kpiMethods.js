export function annualTargetAt(metric, month, fallback) {
  const latest = (metric.annualTargets || []).filter(t => t.effectiveMonth.slice(0,4) === month.slice(0,4) && t.effectiveMonth.slice(0,7) <= month).at(-1);
  return latest ? latest.target : fallback;
}
export const formulas = {
  reported: { label: 'Use the reported number', inputs: ['value'], defaults: ['Reported result'], equation: 'Reported result' },
  percentage: { label: 'Percentage', inputs: ['numerator', 'denominator'], defaults: ['Participating or successful count', 'Eligible total'], equation: 'A ÷ B × 100' },
  ratio: { label: 'Ratio', inputs: ['numerator', 'denominator'], defaults: ['Amount being compared', 'Comparison amount'], equation: 'A ÷ B' },
  difference: { label: 'Difference', inputs: ['numerator', 'denominator'], defaults: ['Starting amount', 'Amount to subtract'], equation: 'A − B' },
  growth: { label: 'Percentage change', inputs: ['numerator', 'denominator'], defaults: ['Current value', 'Previous value'], equation: '(A − B) ÷ |B| × 100' },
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
export function metricForMonth(metric, month) {
  if (!metric.methods) return { ...metric, target: annualTargetAt(metric, month, metric.target) };
  const method = methodAt(metric, month + '-31');
  if (!method) return { ...metric, planned: false, method: null };
  const config = method.configuration;
  return { ...metric, ...config, id: metric.id, methods: metric.methods, department: config.relatedDepartment, method, planned: config.year === Number(month.slice(0,4)) && !!config.annualObjectiveId, target: annualTargetAt(metric, month, config.target || null) };
}
export function methodDescription(config) {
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
  if (['percentage','growth'].includes(config.formula) && config.unit !== 'percent') return 'Percentages and percentage changes use percent units.';
  if (!formulas[config.formula]?.inputs.every(key => config.inputLabels?.[key]?.trim())) return 'Name each input so the person entering data knows what to report.';
  return '';
}
