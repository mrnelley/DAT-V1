import { useState } from 'react';
import { pillars, strategicMetrics, quarterlyObjectives } from '../features/planning/catalog.js';
import { strategyAliases, strategyObjectives } from '../features/planning/strategyObjectives.js';
import { dictionaryTerms } from '../data/learnDictionary.js';
import { Choices, Field, Hero, Panel } from './ui.jsx';
import { targetText } from './Scorecards.jsx';
export default function Learn() {
  const [section, setSection] = useState('catalog'), [query, setQuery] = useState('');
  return <><Hero title="Learn">Planning language and the work it connects.</Hero><Choices label="Learn" value={section} onChange={setSection} attribute="learn" items={[["catalog", "Planning catalog"], ["dictionary", "Dictionary"]]} />{section === 'catalog' ? <>{pillars.map(p => <Panel key={p.id}><h3>{p.title}</h3>{p.strategies.map(s => <details key={s.id}><summary>{strategyAliases[s.id] || s.title}</summary>{strategyObjectives.filter(o => o.strategyId === s.id).map(o => <p key={o.id}>{o.title}</p>)}</details>)}<details><summary>2030 measures</summary>{strategicMetrics.filter(m => m.pillarId === p.id).map(m => <p key={m.id}>{m.name} · {targetText(m.target)}</p>)}</details></Panel>)}<Panel><h3>Quarterly priorities · Q3 2026</h3>{quarterlyObjectives.map(o => <p key={o.id}>{o.title}</p>)}</Panel></> : <><Field id="dictionary-search" label="Find a term" type="search" value={query} onChange={e => setQuery(e.target.value)} /><div id="terms">{dictionaryTerms.filter(t => `${t.term} ${t.translation} ${t.shortDefinition}`.toLowerCase().includes(query.toLowerCase())).map(t => <Panel key={t.term}><h3>{t.term}</h3><p>{t.translation || t.shortDefinition}</p></Panel>)}</div></>}</>;
}
