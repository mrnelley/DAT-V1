import { departmentOrder } from './departmentOrder.js';

// Ordering only affects presentation. Permission checks stay with the server.
export function workplanOrder(plans, access = {}) {
  const { userId } = access;
  const departments = departmentOrder({
    ...access,
    headDepartments: plans.headDepartments ?? access.headDepartments,
  });
  const tactics = new Map();
  const connectedMetrics = new Set(access.managedMetricIds || []);
  for (const metric of plans.metrics || []) {
    if (userId && metric.reporters?.some((reporter) => reporter.userId === userId)) {
      connectedMetrics.add(metric.id);
    }
  }

  // Use the full year so filtering out the source of a reporting assignment
  // doesn't change the relevance of another project linked to the same KPI.
  for (const tactic of plans.tactics || []) {
    tactics.set(tactic.id, tactic);
    for (const reporter of tactic.kpiOwners || []) {
      if (userId && reporter.userId === userId) connectedMetrics.add(reporter.metricId);
    }
  }

  function relevance(row) {
    const tactic = tactics.get(row.id) || row;
    const ownerIds = tactic.ownerIds ?? tactic.owner_ids ?? [];
    if (userId && ownerIds.includes(userId)) return 0;
    const metricIds = tactic.metricIds ?? tactic.metric_ids ?? [];
    if (metricIds.some((id) => connectedMetrics.has(id))) return 1;
    return 2;
  }

  function compare(a, b) {
    const localA = departments.isPreferred(a.department);
    const localB = departments.isPreferred(b.department);
    if (localA !== localB) return localA ? -1 : 1;
    if (localA) {
      return departments.compare(a.department, b.department) || relevance(a) - relevance(b);
    }
    return relevance(a) - relevance(b) || departments.compare(a.department, b.department);
  }

  return { compare, tactics };
}

// Keep an objective intact, using its most relevant visible project for placement.
export function workplanGroups(rows, compare) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.department, row.objectiveId || null]);
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(row);
  }
  const result = [...groups.values()];
  for (const group of result) group.rows.sort(compare);
  return result.sort((a, b) => compare(a.rows[0], b.rows[0]));
}

export function weeklyWorkplanChoices(data, access, selectedId, initiativeId) {
  const plans = data.workplanContext || {};
  const { compare, tactics } = workplanOrder(plans, access);
  const initiatives = new Map();
  for (const tactic of tactics.values()) {
    if (!tactic.objectiveId) continue;
    const current = initiatives.get(tactic.objectiveId);
    if (!current || compare(tactic, current) < 0) initiatives.set(tactic.objectiveId, tactic);
  }

  const year = Number(data.week.slice(0, 4));
  const rows = (data.departmentalObjectives || []).filter((row) => {
    if (row.year != null && Number(row.year) !== year) return false;
    if (row.id === selectedId) return true;
    return row.active !== false && (!initiativeId || tactics.get(row.id)?.objectiveId === initiativeId);
  });
  rows.sort((a, b) => compare(a, b) || a.title.localeCompare(b.title));

  return {
    tactics,
    planned: tactics.get(selectedId),
    initiatives: [...initiatives.values()].sort(
      (a, b) => compare(a, b) || a.objectiveTitle.localeCompare(b.objectiveTitle),
    ),
    rows,
  };
}
