// One KPI identity across reporting years and owning departments.
// Different populations, counts versus rates, and applications versus awards remain distinct.
export const kpiAliases = {
  'hr-employee-satisfaction': 'human-resources-1',
  'human-resources-2': 'hr-retention-12-month',
  'property-management-4': 'resident-services-1',
  'strategic-metric-17': 'resident-services-1',
  'property-management-17': 'resident-services-9',
  'finance-9': 'property-management-13',
  'property-management-11': 'pm-troubled-properties',
  'human-resources-11': 'hr-leadership-development-rate',
  'annual-rs-utilization-rate': 'resident-services-4',
  'annual-service-partner-connection-rate': 'resident-services-7',
  'strategic-metric-12': 'community-relations-13',
  'strategic-metric-13': 'cr-active-coalitions',
  'strategic-metric-4': 'red-housing-models-vetted',
  'strategic-metric-15': 'resident-advocacy-participants',
  'strategic-metric-7': 'human-resources-3',
};
export const canonicalKpiId = id => kpiAliases[id] || id;
