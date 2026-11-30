// Approved 2027 reporting roster. Targets are planning values, never observations.
// The ten existing domains remain unchanged. Shared KPIs have one result history.
export const annual2027Objectives = {
  housing: ['Advance affordable housing production and preservation', '1.1.3', 'strategic-metric-2'],
  models: ['Explore and vet new housing models', '1.3.2', 'strategic-metric-4'],
  capital: ['Grow capital for housing development', '1.2.1', 'strategic-metric-3'],
  resident: ['Improve resident experience and housing stability', '2.1.1', 'strategic-metric-18'],
  satisfaction: ['Improve resident satisfaction', '2.3.2', 'strategic-metric-17'],
  services: ['Increase access to resident services', '2.1.2', 'strategic-metric-18'],
  homeownership: ['Support pathways to homeownership', '2.1.3', 'strategic-metric-18'],
  people: ['Strengthen employee experience and retention', '4.1.1', 'strategic-metric-5'],
  advocacy: ['Increase employee advocacy', '4.1.2', 'strategic-metric-6'],
  leadership: ['Expand leadership development', '4.2.1', 'strategic-metric-7'],
  liquidity: ['Strengthen financial and portfolio performance', '5.1.2', 'strategic-metric-10'],
  revenue: ['Grow sustainable revenue', '5.3.2', 'strategic-metric-9'],
  fundraising: ['Grow contributed revenue and donor relationships', '5.2.2', 'strategic-metric-11'],
  brand: ['Strengthen visibility and community awareness', '5.2.1', 'strategic-metric-12'],
  residentAdvocacy: ['Support resident and stakeholder advocacy', '3.2.2', 'strategic-metric-15'],
  policy: ['Expand policy engagement', '3.2.1', 'strategic-metric-14'],
  coalitions: ['Participate in coalitions and alliances', '3.1.1', 'strategic-metric-13'],
  operations: ['Improve operational efficiency', '4.3.1', 'strategic-metric-8'],
  technology: ['Adopt and use technology effectively', '4.3.2', 'strategic-metric-8'],
  security: ['Strengthen cybersecurity', '4.3.3', 'strategic-metric-8'],
};

import { canonicalKpiId } from './kpiIdentity.js';
const roster = [];
const target = (value, operator = 'gte') => value == null ? null : { value, operator };
function add(department, scope, id, name, domain, objective, unit, value, options = {}) {
  id = canonicalKpiId(id);
  const existing = roster.find(metric => metric.id === id);
  if (existing) {
    existing.ownerDepartments.push(department);
    existing.departmentScopes[department] = scope;
    if (scope === 'enterprise') existing.scope = 'enterprise';
    return;
  }
  roster.push({ id, name, domain, objective, unit, scope, relatedDepartment: department,
    ownerDepartments: [department], departmentScopes: { [department]: scope },
    definition: `Reported ${name.toLowerCase()}.`,
    reportingMode: 'snapshot', aggregation: 'latest', formula: 'reported',
    visualization: ['count','units','people','plans'].includes(unit) ? 'bar' : 'line',
    sourceNote: 'Enter the current reported figure. Add context when useful. Updates retain their date and author.',
    inputLabels: { value: unit === 'USD' ? 'Reported amount (USD)' : unit === 'percent' ? 'Reported percentage' : `Reported ${unit === 'count' ? 'count' : unit}` },
    target: target(value, options.operator), goalStatus: value == null ? 'tracking' : 'set',
    ...options,
  });
}
const RED = 'Real Estate Development', PM = 'Property Management', HR = 'Human Resources';
const RS = 'Resident Services', CR = 'Community Relations', FIN = 'Finance', OPS = 'Operations';
const enterprise = (department, ...args) => add(department, 'enterprise', ...args);
const departmental = (department, ...args) => add(department, 'department', ...args);

enterprise(RED, 'real-estate-development-2', 'Units under site control', 'Pipeline', 'housing', 'units', 149);
enterprise(RED, 'red-lihtc-awards', 'LIHTC projects awarded', 'Pipeline', 'housing', 'count', 4, { replacesMetricId: 'real-estate-development-3' });
enterprise(RED, 'real-estate-development-4', 'Units in the pipeline', 'Pipeline', 'housing', 'units', 312);
enterprise(RED, 'real-estate-development-6', 'Rehab units with certificate of occupancy', 'Pipeline', 'housing', 'units', 63);
enterprise(RED, 'real-estate-development-8', 'Developer fee', 'Revenue', 'revenue', 'USD', 1600000);
departmental(RED, 'real-estate-development-5', 'New units created with certificate of occupancy', 'Pipeline', 'housing', 'units', 0);
departmental(RED, 'real-estate-development-7', 'Units closed', 'Pipeline', 'housing', 'units', 23);
departmental(RED, 'real-estate-development-9', 'Average deferred developer fee for closed projects', 'Financial Health', 'liquidity', 'percent', 25, { operator: 'lt' });
departmental(RED, 'red-loan-reduction-funds', 'Funds secured to reduce loan', 'Financial Health', 'capital', 'USD', 125000, { definition: 'Reported funds secured toward reducing the Finanta loan.' });
departmental(RED, 'red-construction-complete', 'Construction complete', 'Pipeline', 'housing', 'percent', 80);
departmental(RED, 'red-housing-models-vetted', 'New housing models explored and vetted', 'Pipeline', 'models', 'count', 3);

enterprise(PM, 'property-management-1', 'Unresolved noncompliance', 'Portfolio Performance', 'liquidity', 'count', 0, { operator: 'lte' });
enterprise(PM, 'pm-rent-collection-family', 'Rent collection — family properties', 'Portfolio Performance', 'liquidity', 'percent', 95, { replacesMetricId: 'property-management-2' });
enterprise(PM, 'pm-rent-collection-senior', 'Rent collection — senior properties', 'Portfolio Performance', 'liquidity', 'percent', 98, { replacesMetricId: 'property-management-2' });
enterprise(PM, 'property-management-3', 'Vacancy rate', 'Portfolio Performance', 'liquidity', 'percent', 2, { operator: 'lte' });
enterprise(PM, 'resident-services-1', 'Resident satisfaction', 'Resident Impact', 'satisfaction', 'percent', 90, { definition: 'Reported resident satisfaction percentage from survey results.' });
enterprise(PM, 'property-management-5', 'Property Management fee', 'Revenue', 'revenue', 'USD', 2509940);
enterprise(PM, 'rs-positive-move-out-rate', 'Positive move-out rate', 'Resident Impact', 'resident', 'percent', 80);
enterprise(PM, 'resident-services-3', 'Housing stability rate', 'Resident Impact', 'resident', 'percent', 99);
enterprise(PM, 'finance-7', 'Vacancy loss', 'Portfolio Performance', 'liquidity', 'USD', 568580, { operator: 'lte' });
departmental(PM, 'property-management-7', 'Nonrenewals', 'Portfolio Performance', 'liquidity', 'count', null, { goalStatus: 'unset', goalNote: 'Target not set. Record the reported count.' });
departmental(PM, 'property-management-8', 'Average NPSIRE score', 'Portfolio Performance', 'liquidity', 'score', 95);
departmental(PM, 'property-management-9', 'Unresolved resident complaints', 'Resident Impact', 'satisfaction', 'count', 0, { operator: 'lte' });
departmental(PM, 'property-management-10', 'Average curb appeal rating', 'Portfolio Performance', 'satisfaction', 'score', 2.75, { goalNote: 'Rating scale: 0–3. Goal: 2.75 out of 3.' });
departmental(PM, 'pm-troubled-properties', 'Troubled properties remaining', 'Portfolio Performance', 'liquidity', 'count', 9, { operator: 'lte', goalNote: 'Planning goal: reduce troubled properties by 3, from 12 to 9. Report the current count.' });
departmental(PM, 'property-management-12', 'Average turnover time — FT', 'Portfolio Performance', 'liquidity', 'days', 8, { operator: 'lte', definition: 'Reported average turnover time in days for FT properties.', goalNote: 'FT target: 8 days. Lower is better.', inputLabels: { value: 'FT average turnover time (days)' } });
departmental(PM, 'pm-turnover-pt', 'Average turnover time — PT', 'Portfolio Performance', 'liquidity', 'days', 14, { operator: 'lte', definition: 'Reported average turnover time in days for PT properties.', goalNote: 'PT target: 14 days. Lower is better.', inputLabels: { value: 'PT average turnover time (days)' } });
departmental(PM, 'property-management-13', 'Average controllable cost', 'Financial Health', 'liquidity', 'USD', 5412, { operator: 'lte', goalStatus: 'provisional', goalNote: 'Provisional planning value. Update from the 2026 budget when available.' });
departmental(PM, 'property-management-14', 'Capital projects on track', 'Portfolio Performance', 'liquidity', 'percent', null, { goalStatus: 'unset', goalNote: 'Target TBD. Report the percentage of capital projects on track.' });
departmental(PM, 'property-management-15', 'Average re-rental time', 'Portfolio Performance', 'liquidity', 'days', 30, { operator: 'lt' });
departmental(PM, 'property-management-16', 'Google Review rating', 'Brand Visibility', 'brand', 'score', 4.5);
departmental(PM, 'finance-11', 'Economic occupancy rate', 'Portfolio Performance', 'liquidity', 'percent', 98, { sourceNote: 'Enter the reported economic occupancy percentage from your source.' });

enterprise(HR, 'human-resources-1', 'Employee satisfaction', 'Talent Management', 'people', 'percent', 90);
enterprise(HR, 'hr-retention-12-month', 'Employee retention', 'Talent Management', 'people', 'percent', 75, { definition: 'Reported employee retention percentage across the organization.' });
enterprise(HR, 'hr-leadership-development-rate', 'Leadership development plans', 'Talent Management', 'leadership', 'percent', 50, { operator: 'gt' });
enterprise(HR, 'human-resources-4', 'Open positions', 'Talent Management', 'people', 'count', 5, { operator: 'lt' });
enterprise(HR, 'human-resources-12', 'Employee net promoter score', 'Talent Management', 'advocacy', 'score', 55);
departmental(HR, 'human-resources-5', 'Actively recruiting', 'Talent Management', 'people', 'count', null);
departmental(HR, 'human-resources-6', 'Waiting to start', 'Talent Management', 'people', 'count', null);
departmental(HR, 'hr-training-satisfaction', 'Training satisfaction', 'Talent Management', 'people', 'percent', 90);
departmental(HR, 'hr-voluntary-exits', 'Voluntary exits', 'Talent Management', 'people', 'count', null, { goalNote: 'Tracking only. Add the top departure reasons in the optional note.' });
departmental(HR, 'hr-involuntary-exits', 'Involuntary exits', 'Talent Management', 'people', 'count', null, { goalNote: 'Tracking only. Add the top departure reasons in the optional note.' });
departmental(HR, 'human-resources-9', 'Total employees', 'Talent Management', 'people', 'count', 152, { goalNote: 'Supplied planning figure. This is not the current headcount. Enter the actual reported count.' });
departmental(HR, 'human-resources-10', 'Time to fill open positions', 'Talent Management', 'people', 'days', 40, { operator: 'lt' });
departmental(HR, 'hr-development-plan-count', 'Leadership development plans reported', 'Talent Management', 'leadership', 'count', 75, { goalNote: 'Supplied planning reference: 75/152. Report plans directly. Compass does not infer or validate current headcount from this reference.' });
departmental(HR, 'human-resources-13', 'Employees receiving an incentive', 'Talent Management', 'people', 'percent', null, { goalStatus: 'unset' });

enterprise(RS, 'resident-services-1');
export const experienceComponents = [
  { key: 'stability', label: 'Housing stability (%)', weight: 10 },
  { key: 'tenure', label: 'Long-term residency (%)', weight: 10, help: 'Seniors residing on HDC property for more than 7 years; families for more than 5 years. Enter the reported percentage.' },
  { key: 'positiveMoves', label: 'Positive move-outs (%)', weight: 30 },
  { key: 'satisfaction', label: 'Resident satisfaction (%)', weight: 50 },
];
enterprise(RS, 'resident-services-2', 'Resident experience score', 'Resident Impact', 'resident', 'percent', 90, {
  formula: 'weighted_blend', components: experienceComponents,
  definition: 'Housing stability (10%), long-term residency (10%), positive move-outs (30%), and resident satisfaction (50%).',
  sourceNote: 'Enter the four reported percentages. Long-term residency means more than 7 years for seniors and more than 5 years for families. Use the reported combined percentage when reporting across property types.',
});
enterprise(RS, 'resident-services-3');
enterprise(RS, 'resident-services-13', 'Positive move-outs to homeownership', 'Resident Impact', 'homeownership', 'count', 10);
enterprise(RS, 'rs-engagement-senior', 'Household engagement — senior properties', 'Resident Impact', 'services', 'percent', 70, { definition: 'Reported household participation percentage at senior properties.' });
enterprise(RS, 'rs-engagement-family', 'Household engagement — family properties', 'Resident Impact', 'services', 'percent', 40, { definition: 'Reported household participation percentage at family properties.' });
enterprise(RS, 'resident-services-7', 'Service delivery connection rate', 'Resident Impact', 'services', 'percent', 75, { sourceNote: 'Enter the reported service delivery connection percentage.' });
enterprise(RS, 'human-resources-1');
departmental(RS, 'resident-services-4', 'Resident Services utilization rate', 'Resident Impact', 'services', 'percent', 60);
departmental(RS, 'resident-services-5', 'Evictions prevented', 'Resident Impact', 'resident', 'count', 50);
departmental(RS, 'resident-services-9', 'Resident survey response rate', 'Resident Impact', 'satisfaction', 'percent', 30);
departmental(RS, 'resident-services-10', 'Food distribution events', 'Resident Impact', 'services', 'count', null, { reportingMode: 'period', goalNote: 'Monthly tracking to understand impact.' });
departmental(RS, 'resident-services-11', 'Residents accessing food programs', 'Resident Impact', 'services', 'percent', null, { reportingMode: 'period', goalNote: 'Monthly tracking to understand impact.' });
departmental(RS, 'resident-services-12', 'Service delivery partners', 'Resident Impact', 'services', 'count', null, { reportingMode: 'period', goalNote: 'Monthly tracking to understand impact.' });
departmental(RS, 'rs-rac-engagement', 'Resident Advisory Council engagement', 'Resident Impact', 'services', 'percent', 60);
departmental(RS, 'rs-resident-ambassadors', 'Resident Ambassadors', 'Resident Impact', 'services', 'percent', 60);
departmental(RS, 'resident-services-8', 'Benefits leveraged for residents', 'Resident Impact', 'services', 'USD', 700000);
departmental(RS, 'resident-advocacy-participants', 'Residents and stakeholders engaged in advocacy', 'Advocacy', 'residentAdvocacy', 'people', 10);
departmental(RS, 'rs-larkspur-homeowners', 'Larkspur residents who became homeowners', 'Resident Impact', 'homeownership', 'count', 16);
departmental(RS, 'rs-positive-move-out-rate');

enterprise(CR, 'community-relations-1', 'Contributed revenue', 'Revenue', 'fundraising', 'USD', 1075000);
enterprise(CR, 'community-relations-12', 'Donor retention rate', 'Revenue', 'fundraising', 'percent', 70);
enterprise(CR, 'community-relations-8', 'Predevelopment capital raised', 'Financial Health', 'capital', 'USD', 2100000, { definition: 'Reported cumulative predevelopment capital. The fund does not restart each January.' });
enterprise(CR, 'community-relations-13', 'Brand visibility and reach', 'Brand Visibility', 'brand', 'percent', 78);
enterprise(CR, 'community-relations-14', 'LinkedIn followers', 'Brand Visibility', 'brand', 'count', 4000);
enterprise(CR, 'community-relations-17', 'Earned media coverage', 'Brand Visibility', 'brand', 'count', 44);
enterprise(CR, 'resident-advocacy-participants');
enterprise(CR, 'annual-policy-engagements', 'Engagements with policy decision-makers', 'Advocacy', 'policy', 'count', 25);
enterprise(CR, 'annual-testimonies-op-eds', 'Testimonies and op-eds delivered', 'Advocacy', 'policy', 'count', 4);
enterprise(CR, 'cr-active-coalitions', 'Coalitions and alliances with active involvement', 'Advocacy', 'coalitions', 'count', 6);
enterprise(CR, 'annual-resident-stories', 'Resident stories shared', 'Brand Visibility', 'brand', 'count', 32);
departmental(CR, 'community-relations-2', 'Contributed revenue — grants', 'Revenue', 'fundraising', 'USD', 525000);
departmental(CR, 'community-relations-3', 'Contributed revenue — NeighborWorks', 'Revenue', 'fundraising', 'USD', 250000);
departmental(CR, 'community-relations-4', 'Contributed revenue — individual giving and campaigns', 'Revenue', 'fundraising', 'USD', 75000);
departmental(CR, 'community-relations-5', 'Contributed revenue — corporate giving', 'Revenue', 'fundraising', 'USD', 225000);
departmental(CR, 'community-relations-7', 'Giving increase from renewing corporate sponsors', 'Revenue', 'fundraising', 'percent', 30, { allowAbove100: true });
departmental(CR, 'community-relations-9', 'Grant success rate', 'Revenue', 'fundraising', 'percent', 40);
departmental(CR, 'community-relations-10', 'Grant yield rate', 'Revenue', 'fundraising', 'percent', 70);
departmental(CR, 'cr-board-giving-rate', 'Board giving', 'Revenue', 'fundraising', 'percent', 100);
departmental(CR, 'cr-net-donor-revenue-retention', 'Net donor revenue retention', 'Revenue', 'fundraising', 'percent', null, { allowAbove100: true, goalStatus: 'baseline', goalNote: 'Establish the baseline this year. No performance target yet.' });
departmental(CR, 'cr-social-media-impressions', 'Social media impressions', 'Brand Visibility', 'brand', 'count', 77000);
departmental(CR, 'community-relations-18', 'Subject matter expertise', 'Brand Visibility', 'brand', 'count', 25);

enterprise(FIN, 'finance-1', 'Days cash on hand', 'Financial Health', 'liquidity', 'days', 110);
enterprise(FIN, 'finance-3', 'Accounts receivable balance', 'Financial Health', 'liquidity', 'USD', 1796563, {
  operator: 'lte', baseline: { value: 2024563, date: '2026-11-28', label: 'Reported opening balance', dateNote: 'Reported as current during the week of November 28, 2026.' },
  goalNote: 'Reduce the reported balance by $228,000, excluding NEPA. The workplan also labels this a 10% decrease. The dollar reduction is the configured goal.',
  sourceNote: 'Enter the current receivables balance for the reporting scope, excluding NEPA. Compass compares it with the supplied opening balance.',
});
enterprise(FIN, 'finance-4', 'Current ratio', 'Financial Health', 'liquidity', 'ratio', 1.5);
enterprise(FIN, 'finance-5', 'Excess cash to parent', 'Revenue', 'revenue', 'USD', 228295);
enterprise(FIN, 'finance-6', 'Deferred developer fee paid', 'Portfolio Performance', 'liquidity', 'USD', 110000);
enterprise(FIN, 'finance-7');
enterprise(FIN, 'property-management-5');
enterprise(FIN, 'finance-parent-noi', 'HDC net operating income', 'Financial Health', 'liquidity', 'USD', null, { goalStatus: 'unset', goalNote: 'Target TBD.' });
enterprise(FIN, 'property-management-13');
enterprise(FIN, 'finance-10', 'Properties meeting budgeted NOI', 'Portfolio Performance', 'liquidity', 'percent', 100);
enterprise(FIN, 'finance-financials-on-time', 'Monthly financials reported on time', 'Operational Efficiency', 'operations', 'percent', 100, { definition: 'Percentage of monthly financial reports delivered by the 10th of the following month.', goalNote: 'January financials are due February 10. Enter the reported on-time percentage.' });
enterprise(FIN, 'finance-13', 'Properties closed by the 15th', 'Operational Efficiency', 'operations', 'percent', 100, { sourceNote: 'Enter the reported percentage from Finance. Compass does not determine book closure or vendor-payment eligibility.' });
enterprise(FIN, 'finance-maintenance-expense-reduction', 'Reduction in average maintenance expenses', 'Financial Health', 'liquidity', 'percent', 5, { goalStatus: 'provisional', goalNote: 'Supplied goal: 5% reduction or $2,227 average per unit per year. Budget figures will be updated.' });
enterprise(FIN, 'finance-operating-expense-reduction', 'Reduction in total operating expenses', 'Financial Health', 'liquidity', 'percent', 5, { goalStatus: 'provisional', goalNote: 'Supplied goal: 5% reduction or $8,693 average per unit per year. Budget figures will be updated.' });
enterprise(FIN, 'pm-troubled-properties');
enterprise(FIN, 'finance-pm-profit-growth', 'Growth in Property Management profitability', 'Financial Health', 'revenue', 'percent', 3, { allowAbove100: true, goalNote: 'Reported increase toward the supplied 3% goal. An alternative dollar target has not been supplied.' });
enterprise(FIN, 'finance-2', 'Total diverse spend', 'Financial Health', 'liquidity', 'percent', null);
enterprise(FIN, 'finance-8', 'Invoices paid within 30 days', 'Operational Efficiency', 'operations', 'percent', 90);

enterprise(OPS, 'operations-1', 'Cybersecurity risk score', 'Operational Efficiency', 'security', 'score', 630, { operator: 'gte', goalNote: 'Target: 630. Higher is better.' });
enterprise(OPS, 'operations-2', 'Technologies adopted', 'Operational Efficiency', 'technology', 'count', 3);
enterprise(OPS, 'operations-3', 'Technology user engagement', 'Operational Efficiency', 'technology', 'percent', 100);
enterprise(OPS, 'ops-priorities-on-track', 'Priorities on track', 'Enterprise Priorities', 'operations', 'count', 6);
enterprise(OPS, 'ops-priorities-at-risk', 'Priorities at risk', 'Enterprise Priorities', 'operations', 'count', 0, { operator: 'lte' });
enterprise(OPS, 'ops-priorities-behind', 'Priorities behind', 'Enterprise Priorities', 'operations', 'count', 0, { operator: 'lte' });
enterprise(OPS, 'ops-milestones-completed', 'Milestones completed', 'Enterprise Priorities', 'operations', 'percent', 100);
departmental(OPS, 'operations-5', 'Project plans completed on time', 'Operational Efficiency', 'operations', 'percent', 100);
departmental(OPS, 'operations-6', 'Project plans submitted on time', 'Operational Efficiency', 'operations', 'percent', 100);
departmental(OPS, 'operations-7', 'Projects on track', 'Operational Efficiency', 'operations', 'percent', 100);
departmental(OPS, 'operations-4', 'SOP revisions', 'Operational Efficiency', 'operations', 'count', 300);

export const annual2027Metrics = roster;
export function configuration2027(metric, annualObjectiveId) {
  const configuration = { ...metric };
  delete configuration.id;
  delete configuration.objective;
  if (configuration.relatedDepartment === OPS) { configuration.relatedDepartment = ''; configuration.trackingArea = OPS; }
  return { ...configuration, year: 2027, startsOn: '2027-01-01', effectiveFrom: '2027-01-01', annualObjectiveId, allowAbove100: !!configuration.allowAbove100 };
}
