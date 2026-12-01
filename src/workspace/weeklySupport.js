export const supportChoices = [['enterprise', 'Enterprise priority'], ['department', 'Workplan priority'], ['both', 'Both'], ['neither', 'Neither']];

export function supportTypeFor(entry) {
  if (Object.hasOwn(entry, 'supportType')) return entry.supportType;
  if (entry.objectiveId && entry.departmentPriorityId) return 'both';
  if (entry.objectiveId) return 'enterprise';
  if (entry.departmentPriorityId) return 'department';
  return ['enterprise', 'department'].includes(entry.commitmentType) ? entry.commitmentType : 'neither';
}
