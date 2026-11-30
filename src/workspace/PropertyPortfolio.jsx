import { useState } from 'react';
import { Field } from './ui.jsx';

export function propertyMapLinks(property) {
 const addresses=(property.location || '').split(/\n+/).map(s=>s.trim()).filter(Boolean);
 return (addresses.length?addresses:['']).map(address=>({address,url:'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent([property.name,address].filter(Boolean).join(', '))}));
}
export default function PropertyPortfolio({data}) {
 const [region,setRegion]=useState(''),[search,setSearch]=useState('');
 const properties=data.properties.filter(p=>p.active!==false);
 const filtered=properties.filter(p=>(!region || (region==='unassigned'?!p.region_id:p.region_id===region)) && [p.name,p.location,p.portfolio_group,p.portfolio_source?.sourceLabel,p.portfolio_source?.previousName].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase()));
 const order=['South Central PA - North','South Central PA - South','Northeast PA','Southeast PA','Delaware'];
 const groups=[...data.regions].sort((a,b)=>(order.includes(a.name)?order.indexOf(a.name):99)-(order.includes(b.name)?order.indexOf(b.name):99)||a.name.localeCompare(b.name));
 if(properties.some(p=>!p.region_id))groups.push({id:'unassigned',name:'Region not assigned'});
 return <section className="property-portfolio" aria-labelledby="portfolio-title"><h3 id="portfolio-title">Active property portfolio</h3><p>{properties.length} active properties · {data.regions.length} regions</p>
 <div className="workplan-filters"><Field label="Filter properties by region" value={region} onChange={e=>setRegion(e.target.value)}><option value="">All regions</option>{groups.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Field><Field label="Find a property or address" type="search" value={search} onChange={e=>setSearch(e.target.value)}/></div>
 {groups.map(r=>{const rows=filtered.filter(p=>(p.region_id || 'unassigned')===r.id);return rows.length>0 && <details className="portfolio-region" key={r.id} open={!!search || !!region}><summary>{r.name} <span>{rows.length} properties</span></summary><div className="portfolio-properties">{rows.map(p=><article key={p.id} data-portfolio-property={p.id}><h4>{p.name}</h4>{p.portfolio_group && p.portfolio_group!==p.name && <small>{p.portfolio_group}</small>}<p className="preserve-lines">{p.location || 'Address not recorded'}</p><div className="portfolio-map-links">{propertyMapLinks(p).map((link,i,all)=><a href={link.url} target="_blank" rel="noopener noreferrer" key={i} aria-label={'Open '+p.name+(all.length>1?' location '+(i+1):'')+' in Google Maps'}>{all.length>1?'Map location '+(i+1):'Open in Google Maps'}</a>)}</div></article>)}</div></details>})}
 {!filtered.length && <p>No matching properties.</p>}
 </section>;
}
