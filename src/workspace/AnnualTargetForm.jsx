import { useState } from 'react';
import { formatKpi } from '../features/scorecards/kpiProgress.js';
import { useOperation, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Field, Notice, Panel } from './ui.jsx';

export default function AnnualTargetForm({ metric, month, reload, close, onCancel = close }) {
  const { store } = useWorkspace();
  const operation = useOperation({ target: '#annual-target-form' });
  const [value, setValue] = useState(metric.target?.value ?? '');
  const [operator, setOperator] = useState(metric.target?.operator || (metric.id === 'finance-3' ? 'lte' : 'gte'));
  const [saved, setSaved] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [expectedRevision] = useState(() => metric.annualTargets?.find(target => target.effectiveMonth.slice(0, 7) === month)?.revision ?? null);
  useUnsaved(!saved && (String(value) !== String(metric.target?.value ?? '') || operator !== (metric.target?.operator || (metric.id === 'finance-3' ? 'lte' : 'gte'))), operation.busy);
  const refresh = async () => {
    if (!await reload()) throw new Error('Target saved. Refresh the scorecard to see the change.');
    close();
  };
  const save = () => operation.run(async () => {
    if (value === '' || !Number.isFinite(Number(value))) throw new Error('Enter a target value.');
    await store.saveAnnualTarget({ requestId, metricId: metric.id, effectiveMonth: month + '-01', expectedRevision, value: Number(value), operator });
    setSaved(true);
    await refresh();
  }, 'Annual target saved.', { focus: false });
  return <Panel component="form" id="annual-target-form" className="workspace-form" onSubmit={event => { event.preventDefault(); save(); }}>
    <h4>{metric.target ? 'Change annual target' : 'Set annual target'}</h4>
    <p>Applies from {month} through the end of the year, or until the next target change.{metric.target ? ` Current target value is ${formatKpi(metric.target.value, metric.unit)}.` : ''}</p>
    <fieldset className="workspace-fieldset workspace-form" disabled={operation.busy || saved}>
      <Field label="Target comparison" value={operator} onChange={event => setOperator(event.target.value)}>
        <option value="gte">At least</option><option value="lte">At most</option><option value="gt">Greater than</option><option value="lt">Less than</option>
      </Field>
      <Field name="annualTarget" label={metric.unit ? `Target value (${metric.unit})` : 'Target value'} type="number" inputProps={{ step: 'any' }} required value={value} onChange={event => setValue(event.target.value)} />
      <div className="workspace-actions"><Action primary type="submit">Save target</Action><Action onClick={onCancel}>Cancel</Action></div>
    </fieldset>
    <Notice error={operation.failed}>{operation.message}</Notice>
    {saved && <Action disabled={operation.busy} onClick={() => operation.run(refresh, 'Scorecard refreshed.', { focus: false })}>Try again</Action>}
  </Panel>;
}
