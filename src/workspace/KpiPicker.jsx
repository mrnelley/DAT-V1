import { Autocomplete, TextField, createFilterOptions } from '@mui/material';

const team = metric => metric.department || metric.relatedDepartment || metric.trackingArea || metric.ownerDepartments?.[0] || 'Shared KPIs';
const filter = createFilterOptions({ stringify: metric => `${metric.name} ${team(metric)} ${(metric.ownerDepartments || []).join(' ')} ${metric.scope || ''}` });
export default function KpiPicker({ metrics, value, onChange, label = 'Measure', name = 'metric', disabled, allowEmpty = false, getOptionStatus }) {
  const options = [...metrics].sort((a,b) => team(a).localeCompare(team(b)) || a.name.localeCompare(b.name));
  return <Autocomplete fullWidth size="small" disabled={disabled} disableClearable={!allowEmpty} openOnFocus
    options={options} groupBy={team} filterOptions={filter} getOptionLabel={m=>m.name}
    isOptionEqualToValue={(a,b)=>a.id===b.id} value={options.find(m=>m.id===value) || null}
    onChange={(_,metric)=>onChange(metric?.id || '')}
    noOptionsText="No matching KPIs for this year. Try a name or team."
    renderOption={(props,metric)=><li {...props} key={metric.id} style={{whiteSpace:'normal',overflowWrap:'anywhere'}}><span>{metric.name}</span>{getOptionStatus && <span className="planning-option-status">{getOptionStatus(metric)}</span>}</li>}
    renderInput={params=><TextField {...params} name={name} label={label} placeholder="Search by KPI or team" InputLabelProps={{shrink:true}} />} />;
}
