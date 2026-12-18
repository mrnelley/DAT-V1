const normalize = (name) => (name || '').trim().toLowerCase();

// Secondary KPI affiliations are not a user's home department.
export function departmentOrder(person = {}) {
  const primary = normalize(person.primaryDepartment || person.department);
  const headed = new Set((person.headDepartments || []).map(normalize).filter(Boolean));

  function rank(department) {
    const name = normalize(department);
    if (primary && name === primary) return 0;
    if (headed.has(name)) return 1;
    return 2;
  }

  return {
    isPreferred: (department) => rank(department) < 2,
    compare: (a, b) => rank(a) - rank(b) || (a || '').localeCompare(b || ''),
  };
}
