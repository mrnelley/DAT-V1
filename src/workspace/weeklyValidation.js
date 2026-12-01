import {supportTypeFor, supportChoices} from './weeklySupport.js';
export function weeklySubmissionProblem(draft, requireKpis = true, tactics = []) {
  if (!['enterprise', 'capacity'].includes(draft.capacity)) return 'Choose whether you can prioritize an enterprise initiative this week.';
  if (draft.capacity === 'enterprise' && !draft.entries.some(e => e.objectiveId)) return 'Add an enterprise priority, or choose the option for department work this week.';
  for (const [index, entry] of draft.entries.entries()) {
    const prefix = `Priority ${index + 1}: `;
    if (!entry.title?.trim()) return prefix + 'enter a weekly priority.';
    if (!entry.desiredResult?.trim()) return prefix + 'describe the result you want to achieve.';
    if (!entry.due) return prefix + 'choose a due date.';
    const supportType=supportTypeFor(entry);
    if (!supportChoices.some(([value])=>value===supportType)) return prefix + 'choose what this priority supports.';
    if (['enterprise','both'].includes(supportType) && !entry.objectiveId) return prefix + 'choose an enterprise priority.';
    if (['department','both'].includes(supportType) && !entry.departmentPriorityId) return prefix + 'choose a department workplan priority.';
    if (!['enterprise','both'].includes(supportType) && entry.objectiveId) return prefix + 'remove the enterprise link or change what this priority supports.';
    if (!['department','both'].includes(supportType) && entry.departmentPriorityId) return prefix + 'remove the workplan link or change what this priority supports.';
    if (requireKpis && supportType !== 'neither' && !entry.kpiIds?.length && !(!entry.objectiveId && tactics.some(t=>t.id===entry.departmentPriorityId && Array.isArray(t.metricIds) && t.metricIds.length===0))) return prefix + 'select at least one KPI affected by this work.';
    if (entry.tasks?.some(task => !task.title?.trim() || !task.owner || !task.due)) return prefix + 'complete each action item’s title, responsible position and due date, or remove the unused action item.';
  }
  return '';
}
