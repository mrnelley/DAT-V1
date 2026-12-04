import { addDays } from './hooks.js';
export const teamAgreements = [
 'Bring a positive and growth mindset',
 'Model our values and fundamentals every day',
 'Deliver on time with quality and care',
 'Treat each other with respect and dignity',
 'Build trust through action',
 'Align + Commit + Unite',
];
export function currentAgendaWeek(now = new Date()) {
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
 return mondayFor(`${parts.year}-${parts.month}-${parts.day}`);
}
export function mondayFor(date) {
 const day=new Date(date+'T12:00:00Z').getUTCDay();
 return addDays(date,-((day+6)%7));
}
export const agendaDate = date => new Intl.DateTimeFormat('en-US',{month:'long',day:'numeric',year:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
export const actionStatuses=[['open','Open'],['in_progress','In progress'],['complete','Complete'],['blocked','Stuck'],['cancelled','Cancelled']];
