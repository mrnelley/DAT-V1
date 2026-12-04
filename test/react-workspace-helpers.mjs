import { buildSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
const code = buildSync({ stdin: { resolveDir: process.cwd(), contents: `
import React from 'react'; import {createRoot} from 'react-dom/client'; import {flushSync} from 'react-dom';
import {ThemeProvider} from '@mui/material'; import theme from './src/theme/index.js';
import Agenda from './src/workspace/Agenda.jsx';import Quarterly from './src/workspace/Quarterly.jsx';import KpiUpdates from './src/workspace/KpiUpdates.jsx';import KpiChart from './src/workspace/KpiChart.jsx';import MustGetDones from './src/workspace/MustGetDones.jsx';import Workplans from './src/workspace/Workplans.jsx';import NeedsAttention from './src/workspace/NeedsAttention.jsx';import ReportingControls from './src/workspace/ReportingControls.jsx';import EltWorkspace from './src/workspace/EltWorkspace.jsx'; import App from './src/workspace/WorkspaceApp.jsx'; import Weekly from './src/workspace/Weekly.jsx';
import MetricEntry from './src/workspace/MetricEntry.jsx'; import Profile from './src/workspace/Profile.jsx';
import KpiPlanning from './src/workspace/KpiPlanning.jsx'; import PropertyHierarchy from './src/workspace/PropertyHierarchy.jsx'; import KpiScorecards from './src/workspace/KpiScorecards.jsx'; import Admin from './src/workspace/Admin.jsx'; import {Positions,MetricGovernance} from './src/workspace/Positions.jsx';
import {Archive} from './src/workspace/Records.jsx'; import {WorkspaceContext} from './src/workspace/hooks.js';
const components={Agenda,Quarterly,KpiUpdates,KpiChart,MustGetDones,Workplans,NeedsAttention,ReportingControls,EltWorkspace,App,Weekly,MetricEntry,Profile,Admin,Positions,MetricGovernance,Archive,KpiPlanning,PropertyHierarchy,KpiScorecards};
window.mountTest=(name,store,props={})=>{const root=createRoot(document.getElementById('root')); const guards=new Set();
const context={store,access:props.access||{},refreshIdentity:async()=>{},navigate:()=>{},registerGuard:g=>{guards.add(g);return()=>guards.delete(g);},canNavigate:()=>[...guards].every(g=>g())};
flushSync(()=>root.render(React.createElement(ThemeProvider,{theme},React.createElement(WorkspaceContext.Provider,{value:context},React.createElement(components[name],{store,...props})))));
return()=>flushSync(()=>root.unmount());}; window.flushTest=flushSync;
` }, bundle: true, write: false, format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' }).outputFiles[0].text;
export const tick = () => new Promise(resolve => setTimeout(resolve, 15));
export async function until(check, message = 'Expected application state') { for (let i = 0; i < 180; i++) { if (check()) return; await tick(); } assert.fail(message); }
export async function mount(name, store, props = {}, hash = '') {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'https://compass.example/' + hash, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window; w.structuredClone = structuredClone; w.confirm = () => true;
  w.scrollCalls = [];
  w.HTMLElement.prototype.scrollIntoView = function(options) { w.scrollCalls.push({id:this.id,role:this.getAttribute('role'),options}); };
  w.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} });
  w.eval(code); const unmount = w.mountTest(name, store, props); await tick(); await tick();
  return { dom, w, d: w.document, close() { unmount(); w.close(); } };
}
export function change(w, element, value) {
  assert.ok(element, 'Missing form field');
  const prototype = element.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : element.tagName === 'TEXTAREA' ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, String(value));
  w.flushTest(() => { element.dispatchEvent(new w.Event('input', { bubbles: true })); element.dispatchEvent(new w.Event('change', { bubbles: true })); });
}
export function click(w, element) { assert.ok(element, 'Missing control'); w.flushTest(() => element.click()); }
export function submit(w, form) { assert.ok(form, 'Missing form'); w.flushTest(() => form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }))); }
export const button = (d, text) => [...d.querySelectorAll('button')].find(b => b.textContent.trim() === text);
export const basicStore = (overrides = {}) => ({ session: async () => ({ user: { id: 'user', email: 'user@example.invalid' } }), access: async () => ({ positionTitle: 'Manager', metrics: true, weekly: true, admin: true }), scorecards: async () => ({ metrics: [], objectives: [], targets: [], contributions: [], week: '2026-09-14' }), targets: async () => [], members: async () => ({ members: [], positions: [], departments: ['Finance'] }), adminWorkspace: async () => ({ teams: [], properties: [], features: [], audit: [] }), ...overrides });
export const weeklyFixture = () => ({ week: '2026-09-14', positionId: 'finance', positionTitle: 'Director, Finance', boundaries: { deadline_at: '2026-09-18T21:00:00Z', grace_at: '2026-09-21T13:00:00Z' }, positions: [{ id: 'finance', title: 'Director, Finance', department: 'Finance', canEdit: true, points: 100 }], objectives: [{ id: 'enterprise', title: 'Advance College Ave', period: '2026-Q3' }], departmentalObjectives: [{ id: 'cr', title: 'Retain corporate sponsors', department: 'Community Relations', active: true }, { id: 'fin', title: 'Improve cash position', department: 'Finance', active: true }], records: [], events: [] });
export const rosterFixture = () => ({ members: [{ userId: 'admin', email: 'admin@example.invalid', positionTitle: 'Manager', roles: ['admin'], departments: ['Finance'], positions: ['finance'], primaryPositionId: 'finance', active: true, confirmed: true }], departments: ['Finance', 'Property Management'], positions: [{ id: 'finance', title: 'Director of Finance' }] });

export function reportMonth(h,month) {
 const selector=h.d.querySelector('#report-month');if(selector){change(h.w,selector,month);return;}
 const dates=h.d.querySelectorAll('.report-date-range input');
 change(h.w,dates[0],month.slice(0,4)+'-01-01');
 change(h.w,dates[1],new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).toISOString().slice(0,10));
}
