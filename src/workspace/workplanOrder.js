// Personal ordering is independent of department-wide edit and KPI reporting rights.
export function ownedWorkplanIds(tactics, userId) {
  return new Set(tactics.filter(t => userId && t.ownerIds?.includes(userId)).map(t => t.id));
}

export function workplanGroups(tactics, userId) {
  const owned = ownedWorkplanIds(tactics, userId);
  const groups = new Map();
  for (const tactic of tactics) {
    const mine = owned.has(tactic.id);
    const key = JSON.stringify([mine, tactic.department, tactic.objectiveId || null]);
    if (!groups.has(key)) groups.set(key, { key, mine, rows: [] });
    groups.get(key).rows.push(tactic);
  }
  return [...groups.values()].sort((a, b) => Number(b.mine) - Number(a.mine));
}
