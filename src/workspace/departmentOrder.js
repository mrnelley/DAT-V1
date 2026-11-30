const normalize = value => (value || '').trim().toLocaleLowerCase();
export function departmentOrder(person) {
  const assigned = (person?.departments || []).filter(d => normalize(d));
  const preferred = new Set((assigned.length ? assigned : [person?.department]).map(normalize).filter(Boolean));
  const isPreferred = department => preferred.has(normalize(department));
  return { isPreferred, compare: (a, b) => Number(isPreferred(b)) - Number(isPreferred(a)) || (a || '').localeCompare(b || '') };
}
