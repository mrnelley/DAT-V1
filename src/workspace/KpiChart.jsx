import { Tooltip } from '@mui/material';
import { formatKpi, progressStatus } from '../features/scorecards/kpiProgress.js';

const finite = value => value != null && Number.isFinite(Number(value));
const compact = (value,unit) => new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1,...(unit==='USD'?{style:'currency',currency:'USD'}:{})}).format(value)+(unit==='percent'?'%':'');
const dateLabel = period => new Intl.DateTimeFormat('en-US',{month:'short',...(period.length>7?{day:'numeric'}:{}),timeZone:'UTC'}).format(new Date(period.length===7?period+'-01T12:00:00Z':period+'T12:00:00Z'));
const targetAt = (point,metric) => point.state==='not_started' ? null : point.methodId ? point.target : metric.target;
function PlotTip({point,metric,children,observations=[]}) {
  const rows=observations.filter(e=>point.period.length===7?e.period===point.period:e.observedOn===point.period);
  return <Tooltip arrow title={<div><strong>{point.period}: {formatKpi(point.value,point.unit || metric.unit)}</strong>{point.observedOn && <p>Observed {point.observedOn}</p>}{finite(targetAt(point,metric)?.value) && <p>Goal: {formatKpi(targetAt(point,metric).value,point.unit || metric.unit)}</p>}{point.carried && <p>Latest available result</p>}{point.baseline && <p>Opening baseline</p>}{!!rows.length && <ul>{rows.map(e=><li key={e.id}>{formatKpi(e.value,point.unit || metric.unit)} · {e.observedOn}{e.description && ' · '+e.description}</li>)}</ul>}</div>}><g tabIndex={0} aria-label={`${point.period}: ${formatKpi(point.value,point.unit || metric.unit)}`}>{children}</g></Tooltip>;
}

export default function KpiChart({metric,series=[],observations=[]}) {
  const points=series.filter(p=>finite(p.value)), latest=series.at(-1), current=latest?.value;
  const target=latest ? targetAt(latest,metric) : metric.target;
  const hasTarget=finite(target?.value), status=progressStatus(latest?.baseline?null:current,target);
  const style=metric.visualization || 'line';
  const gauge=style==='progress' && metric.unit==='percent' && finite(current) && current>=0 && current<=100 && (!hasTarget || (target.value>=0 && target.value<=100));
  const bullet=style==='progress' && !gauge && finite(current) && current>=0 && hasTarget && target.value>0;
  const ticks=[...points.map(p=>Number(p.value)),...series.map(p=>targetAt(p,metric)?.value).filter(finite).map(Number),0];
  const min=Math.min(...ticks), max=Math.max(...ticks,1), span=max-min;
  const low=min<0?min-span*.08:0, high=max+span*.12;
  const y=value=>198-(Number(value)-low)/(high-low)*160;
  const stamps=series.map(p=>Date.parse(p.period.length===7?p.period+'-01':p.period));
  const first=stamps[0], last=stamps.at(-1);
  const x=index=>first===last?340:88+(stamps[index]-first)/(last-first)*490;
  const barWidth=Math.max(3,Math.min(36,400/Math.max(1,series.length)));
  const targetCaption=hasTarget?({gte:'At least ',gt:'Greater than ',lte:'At most ',lt:'Less than '}[target.operator] || '')+formatKpi(target.value,metric.unit):'No numeric target';
  const labelIndices=new Set([0,Math.floor((series.length-1)/4),Math.floor((series.length-1)/2),Math.floor((series.length-1)*3/4),series.length-1]);
  return <section className={'kpi-chart kpi-visual '+status} aria-label={metric.name+' visualization'}>
    <div className="kpi-visual-heading"><div><span className="eyebrow">{style==='progress'?'Result against goal':style==='number'?'Reported result':'Performance over time'}</span><p>{hasTarget?'Goal: '+targetCaption:targetCaption}</p></div>{finite(current) && style!=='number' && !gauge && <strong>{formatKpi(current,metric.unit)}</strong>}</div>
    <Tooltip arrow title={<ul>{(observations.length?observations:series).map((p,i)=><li key={p.id || i}>{p.observedOn || p.period}: {formatKpi(p.value,p.unit || metric.unit)}{p.description && ' · '+p.description}</li>)}</ul>}><button type="button" className="kpi-datapoint-help" aria-label="View reported datapoints">Data points</button></Tooltip>
    {!points.length ? <div className="kpi-chart-empty"><span aria-hidden="true">↗</span><p>{latest?.state==='not_started'?'Tracking has not started for this period.':'Your first reported result will appear here.'}</p></div> : <>
      {style==='number' ? <div className="kpi-number-display"><strong>{formatKpi(current,metric.unit)}</strong><span>{latest?.observedOn?'Last reported '+latest.observedOn:'Result for '+latest?.period}</span></div> : gauge ? <div className="kpi-gauge"><svg viewBox="0 0 260 240" role="img" aria-label={`${metric.name}: ${formatKpi(current,metric.unit)}; goal ${targetCaption}`}>
        <circle cx="130" cy="116" r="82" fill="none" stroke="var(--hdc-line)" strokeWidth="16"/>
        <circle cx="130" cy="116" r="82" fill="none" className="result-stroke" strokeWidth="16" pathLength="100" strokeDasharray={`${Math.max(0,current)} 100`} transform="rotate(-90 130 116)" strokeLinecap="round"/>
        {hasTarget && <line x1={130+70*Math.cos(target.value/100*Math.PI*2-Math.PI/2)} y1={116+70*Math.sin(target.value/100*Math.PI*2-Math.PI/2)} x2={130+94*Math.cos(target.value/100*Math.PI*2-Math.PI/2)} y2={116+94*Math.sin(target.value/100*Math.PI*2-Math.PI/2)} stroke="var(--kpi-target,#936328)" strokeWidth="4"><title>Goal: {targetCaption}</title></line>}
        <text x="130" y="116" textAnchor="middle" className="gauge-value">{formatKpi(current,metric.unit)}</text><text x="130" y="141" textAnchor="middle" className="chart-label">Reported rate</text><text x="130" y="227" textAnchor="middle" className="chart-label">Scale: 0–100%</text>
      </svg></div> : bullet ? <svg viewBox="0 0 640 112" role="img" aria-label={`${metric.name}: ${formatKpi(current,metric.unit)}; goal ${targetCaption}`}>
        <rect x="32" y="30" width="576" height="24" rx="12" fill="var(--hdc-line)"/><rect x="32" y="30" width={576*current/(Math.max(current,target.value)*1.12)} height="24" rx="12" className="result-fill"/>
        <line x1={32+576*target.value/(Math.max(current,target.value)*1.12)} x2={32+576*target.value/(Math.max(current,target.value)*1.12)} y1="20" y2="65" stroke="var(--kpi-target,#936328)" strokeWidth="3"/>
        <text x="32" y="88" className="chart-label">0</text><text x="608" y="88" textAnchor="end" className="chart-label">Goal: {formatKpi(target.value,metric.unit)}</text>
      </svg> : <svg viewBox="0 0 640 252" role="img" aria-label={`${metric.name}: ${style==='bar'?'columns':'trend'} from ${series[0]?.period} to ${latest?.period}`}>
        {[0,1,2,3,4].map(n=>{const value=low+(high-low)*n/4;return <g key={n}><line x1="88" x2="596" y1={y(value)} y2={y(value)} stroke="var(--hdc-line)" strokeDasharray={n?'3 5':undefined}/><text x="77" y={y(value)+4} textAnchor="end" className="chart-label">{compact(value,metric.unit)}</text></g>;})}
        {series.map((p,i)=>{const goal=targetAt(p,metric);return !finite(goal?.value)?null:<line key={'target'+i} x1={i?((x(i-1)+x(i))/2):88} x2={i===series.length-1?596:(x(i)+x(i+1))/2} y1={y(goal.value)} y2={y(goal.value)} stroke="var(--kpi-target,#936328)" strokeDasharray="6 4" strokeWidth="2"><title>{p.period} target: {formatKpi(goal.value,p.unit||metric.unit)}</title></line>;})}
        {series.map((p,i)=>finite(p.value)?<PlotTip key={p.id || p.period+':'+i} point={p} metric={metric} observations={observations}>{style==='bar'?<rect x={x(i)-barWidth/2} y={Math.min(y(0),y(p.value))} width={barWidth} height={Math.max(2,Math.abs(y(0)-y(p.value)))} rx="3" className="result-fill" opacity={p.carried ? 0.65 : 1}/> : <>{i>0 && finite(series[i-1].value) && series[i-1].methodId===p.methodId && <line x1={x(i-1)} x2={x(i)} y1={y(series[i-1].value)} y2={y(p.value)} className="result-stroke" strokeWidth="3" strokeDasharray={p.carried?'4 3':undefined}/>}<circle cx={x(i)} cy={y(p.value)} r="5" fill="white" className="result-stroke" strokeWidth="2.5"/><circle cx={x(i)} cy={y(p.value)} r="13" fill="transparent"/></>}</PlotTip>:null)}
        {[...labelIndices].filter(i=>i>=0).map(i=><text key={i} x={x(i)} y="228" textAnchor="middle" className="chart-label">{dateLabel(series[i].period)}</text>)}
      </svg>}
      <div className="kpi-chart-legend"><span><i className="result-fill"/>Reported result</span>{hasTarget && <span><i className="target-key"/>Goal</span>}{series.some(p=>p.carried) && <span>Dashed trend: latest available result</span>}</div>
      {latest?.baseline && <p className="chart-note">Opening balance only. No progress update has been reported yet.</p>}
      {!finite(current) && <p className="chart-note">No result reported for the ending period.</p>}
    </>}
  </section>;
}

export function SignalOverview({items=[]}) {
 const labels={good:'On track',watch:'Watch',risk:'Off track',pending:'Details needed'};
 const counts=Object.keys(labels).map(status=>({status,count:items.filter(item=>item.status===status || (status==='pending' && !labels[item.status])).length}));
 if(!items.length)return null;
 return <section className="signal-overview" aria-label="KPI signal summary"><h3>At a glance</h3><div className="signal-distribution" role="img" aria-label={counts.map(c=>c.count+' '+labels[c.status]).join(', ')}>{counts.filter(c=>c.count).map(c=><span key={c.status} className={c.status} style={{flex:c.count}}/>)}</div><div className="signal-counts">{counts.map(c=><span key={c.status}><strong>{c.count}</strong>{labels[c.status]}</span>)}</div></section>;
}
