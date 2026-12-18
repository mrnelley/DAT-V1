import { workplanGroups, workplanOrder } from './workplanOrder.js';
import ChevronLeft from '@mui/icons-material/esm/ChevronLeft.js';
import ChevronRight from '@mui/icons-material/esm/ChevronRight.js';
import AdminEditor, { CreateButton } from './AdminEditor.jsx';
import { revealEvidence } from './KpiOwnership.jsx';
import { useEffect, useState } from 'react';
import { Dialog, DialogTitle, DialogContent, Drawer, IconButton } from '@mui/material';
import { useOperation, useResource, useUnsaved, useWorkspace, monthNow } from './hooks.js';
import { Action, Check, Field, Hero, Notice, ResourceState } from './ui.jsx';
import { scorecardMetrics } from '../features/scorecards/scorecardGroups.js';
import { KpiDetails } from './KpiScorecards.jsx';
import EltWorkspace from './EltWorkspace.jsx';
import { DashboardDeck } from './WeeklyDeck.jsx';
import EditOutlinedIcon from '@mui/icons-material/esm/EditOutlined.js';
import AddLinkIcon from '@mui/icons-material/esm/AddLink.js';
import PlaylistAddIcon from '@mui/icons-material/esm/PlaylistAdd.js';

function isSharePoint(url) {
  try {
    const link = new URL(url);
    return (
      link.protocol === 'https:' &&
      !link.username &&
      !link.password &&
      /(^|\.)sharepoint\.(com|us|de|cn|mil)$/i.test(link.hostname)
    );
  } catch {
    return false;
  }
}

function PlanShortcuts({ tactic, onEdit, onAdd }) {
  const plans = (tactic.projectLinks || []).filter((plan) => isSharePoint(plan.url));
  const caption = tactic.content.navigationCaption || tactic.title;
  if (!plans.length && !onAdd && !onEdit) return null;
  return (
    <span className="plan-shortcuts">
      {onEdit && (
        <IconButton
          size="small"
          aria-label={'Edit workplan for ' + caption}
          title="Edit workplan"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onEdit();
          }}
        >
          <EditOutlinedIcon />
        </IconButton>
      )}
      {plans.map((plan, i) => (
        <a
          key={i}
          className="plan-sharepoint"
          href={plan.url}
          target="_blank"
          rel="noopener noreferrer"
          title={plan.title}
          aria-label={`Open ${plan.title} in SharePoint (new tab)`}
          onClick={(event) => event.stopPropagation()}
        >
          <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
            <circle cx="17" cy="10" r="9" fill="#036c70" />
            <circle cx="23" cy="17" r="8" fill="#1a9ba1" />
            <circle cx="17" cy="24" r="7" fill="#37c6d0" />
            <rect x="1" y="8" width="17" height="17" rx="2" fill="#03787c" />
            <path
              d="M13 12.6c-1.6-1-6.4-1.3-6.4 1.4 0 2.8 6.3 1.8 6.3 4.8 0 2.6-4.5 2.6-6.6 1.2"
              fill="none"
              stroke="white"
              strokeWidth="2"
            />
          </svg>
          {plans.length > 1 && <small>{i + 1}</small>}
        </a>
      ))}
      {onAdd && (
        <IconButton
          size="small"
          aria-label={'Link SharePoint project plan for ' + caption}
          title="Link SharePoint project plan"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onAdd();
          }}
        >
          <AddLinkIcon />
        </IconButton>
      )}
    </span>
  );
}

export default function Workplans() {
  const { store, access, canNavigate = () => true } = useWorkspace();
  const [year, setYear] = useState(() => {
      const year = Number(new URLSearchParams(window.location.hash.split('?')[1]).get('year'));
      return year >= 2026 && year <= 2100 ? year : Number(monthNow().slice(0, 4));
    }),
    [department, setDepartment] = useState(''),
    [search, setSearch] = useState(''),
    [editing, setEditing] = useState(null),
    [linkEditor, setLinkEditor] = useState(false),
    [selected, setSelected] = useState(''),
    [adding, setAdding] = useState(''),
    [creating, setCreating] = useState(false);
  const [routeRevision, setRouteRevision] = useState(0),
    [workspaceRevision, setWorkspaceRevision] = useState(0);
  useEffect(() => {
    const changed = () => {
      if (window.location.hash.split('?')[0] !== '#workplans') return;
      setSelected('');
      setSearch('');
      setDepartment('');
      const requestedYear = Number(new URLSearchParams(window.location.hash.split('?')[1]).get('year'));
      if (requestedYear >= 2026 && requestedYear <= 2100) setYear(requestedYear);
      setRouteRevision((value) => value + 1);
    };
    window.addEventListener('compass-route-changed', changed);
    return () => window.removeEventListener('compass-route-changed', changed);
  }, []);
  const month = year === Number(monthNow().slice(0, 4)) ? monthNow() : year + '-12',
    op = useOperation();
  const resource = useResource(async () => {
    const [plans, scorecards] = await Promise.all([store.workplans(year), store.scorecards(month)]);
    return { ...scorecards, ...plans };
  }, [store, year, month]);
  useEffect(() => {
    const target = new URLSearchParams(window.location.hash.split('?')[1]).get('workplan');
    if (!target || !resource.data) return;
    const row = [...document.querySelectorAll('[data-tactic]')].find((el) => el.dataset.tactic === target);
    if (row) {
      row.open = true;
      revealEvidence(row);
    }
  }, [resource.data, routeRevision]);
  const save = async (payload) => {
    await store.saveWorkplan(payload);
    if (!(await resource.reload()))
      throw new Error('Saved, but the workplan could not reload. Refresh before editing again.');
  };
  const add = (workspaceId, metricId) =>
    op.run(
      async () => {
        await store.saveOltWorkspace({ action: 'addMetric', workspaceId, metricId });
        setAdding('');
        setWorkspaceRevision((v) => v + 1);
        window.dispatchEvent(new Event('compass-action-updated'));
        if (!(await resource.reload())) throw Error('KPI added. Refresh to see your workspace.');
      },
      'KPI added to your workspace.',
      { focus: false },
    );
  const changeYear = (step) => {
    const next = year + step;
    if (next < 2026 || next > 2100 || !canNavigate()) return;
    setYear(next);
    setSelected('');
  };
  const plans = (
    <>
      <Hero
        title="Workplans"
        aside={
          <div
            className="workplan-year"
            role="group"
            aria-label="Plan year"
            onKeyDown={(event) => {
              if (
                event.altKey ||
                event.ctrlKey ||
                event.metaKey ||
                !['ArrowLeft', 'ArrowRight'].includes(event.key)
              )
                return;
              event.preventDefault();
              changeYear(event.key === 'ArrowLeft' ? -1 : 1);
            }}
          >
            <IconButton
              aria-label="Previous plan year"
              disabled={year <= 2026}
              onClick={() => changeYear(-1)}
            >
              <ChevronLeft />
            </IconButton>
            <strong aria-live="polite" aria-atomic="true">
              {year}
            </strong>
            <IconButton aria-label="Next plan year" disabled={year >= 2100} onClick={() => changeYear(1)}>
              <ChevronRight />
            </IconButton>
          </div>
        }
      />

      <ResourceState resource={resource}>
        {(data) => {
          const metrics = scorecardMetrics(data, month),
            metric = metrics.find((m) => m.id === selected),
            readOnly = store.workspaceSession?.()?.allowWrites === false;
          const query = search.toLowerCase();
          const shown = data.tactics.filter((tactic) => {
            if (department && tactic.department !== department) return false;
            const fields = [
              tactic.title,
              tactic.objectiveTitle,
              tactic.content.ownerText,
              tactic.content.collaboratorText,
              ...tactic.kpis.map((kpi) => kpi.sourceLabel),
              ...(tactic.projectLinks || []).map((link) => link.title),
            ];
            return fields.join(' ').toLowerCase().includes(query);
          });
          const { compare } = workplanOrder(data, access);
          const groups = workplanGroups(shown, compare);
          const kpiLink = (id) => {
            const kpi = metrics.find((m) => m.id === id);
            return (
              <span className="workplan-kpi-link" key={id}>
                {!readOnly && store.saveOltWorkspace && kpi && (
                  <IconButton
                    size="small"
                    title="Add to workspace"
                    aria-label={'Add ' + kpi.name + ' to workspace'}
                    onClick={() => setAdding(id)}
                  >
                    <PlaylistAddIcon />
                  </IconButton>
                )}
                <Action
                  onClick={() => {
                    if (canNavigate()) setSelected(id);
                  }}
                >
                  {kpi?.name || 'View KPI'}
                </Action>
              </span>
            );
          };
          return (
            <>
              <Notice error={op.failed}>{op.message}</Notice>
              <header className="elt-workspaces-heading">
                <h3>Department workplans</h3>
                {data.canCreate && !readOnly && (
                  <CreateButton
                    label="Create workplan"
                    onClick={() => {
                      if (canNavigate()) setCreating(true);
                    }}
                  />
                )}
              </header>
              <div className="workplan-filters">
                <Field label="Department" value={department} onChange={(e) => setDepartment(e.target.value)}>
                  <option value="">All departments</option>
                  {[...new Set(data.tactics.map((t) => t.department))].sort().map((d) => (
                    <option key={d}>{d}</option>
                  ))}
                </Field>
                <Field
                  type="search"
                  label="Find an objective, tactic, owner or KPI"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <p>
                {shown.length} tactics · {year}
              </p>
              {groups.map(({ key, rows }) => {
                const [first] = rows;
                return (
                  <section key={key} className="workplan-objective">
                    <p className="eyebrow">{first.department}</p>
                    <h3>{first.objectiveTitle || 'Workplan priorities'}</h3>
                    {first.objectiveContent?.sourceDescriptions?.map((d, i) => (
                      <p key={i}>{d}</p>
                    ))}
                    {rows.map((t) => (
                      <details key={t.id} className="workplan-tactic" data-tactic={t.id}>
                        <summary>
                          <span className="workplan-caption">{t.content.navigationCaption || t.title}</span>
                          <PlanShortcuts
                            tactic={t}
                            onEdit={
                              t.canEdit && !readOnly
                                ? () => {
                                    if (canNavigate()) {
                                      setLinkEditor(false);
                                      setEditing(t);
                                    }
                                  }
                                : undefined
                            }
                            onAdd={
                              t.canEdit && !readOnly && (t.projectLinks || []).length < 30
                                ? () => {
                                    if (canNavigate()) {
                                      setLinkEditor('sharepoint');
                                      setEditing(t);
                                    }
                                  }
                                : undefined
                            }
                          />
                          <span className="workplan-state">{t.status || 'Status not supplied'}</span>
                        </summary>
                        <div className="workplan-tactic-body">
                          <p className="preserve-lines">{t.title}</p>
                          <p>
                            <strong>Owner:</strong>{' '}
                            {t.ownerIds?.length
                              ? t.ownerIds
                                  .map(
                                    (id) => data.people?.find((p) => p.id === id)?.name || 'Assigned owner',
                                  )
                                  .join(', ')
                              : t.content.ownerText || 'Not supplied'}
                            {t.content.collaboratorText && (
                              <>
                                <br />
                                <strong>Collaborators:</strong> {t.content.collaboratorText}
                              </>
                            )}
                          </p>
                          <p>
                            <strong>Start:</strong> {t.content.startText || 'Not supplied'} ·{' '}
                            <strong>End:</strong> {t.content.endText || 'Not supplied'}
                          </p>
                          {t.content.projectPlanDueDateText && (
                            <p>
                              <strong>Project plan due:</strong> {t.content.projectPlanDueDateText}
                            </p>
                          )}
                          {t.kpis.length ? (
                            <div className="workplan-kpis">
                              {t.kpis.map((k) => (
                                <section key={k.id}>
                                  <strong>{k.sourceLabel}</strong>
                                  <p>Annual goal: {k.annualGoalText || 'Not supplied'}</p>
                                  <div className="workspace-actions">{k.existingMetricIds.map(kpiLink)}</div>
                                  {(t.kpiOwners || [])
                                    .filter((o) => k.existingMetricIds.includes(o.metricId))
                                    .map((o) => (
                                      <p key={o.metricId + o.userId}>
                                        Authorized KPI reporter:{' '}
                                        {data.people?.find((p) => p.id === o.userId)?.name ||
                                          'Assigned owner'}
                                      </p>
                                    ))}
                                </section>
                              ))}
                            </div>
                          ) : (
                            <p>
                              <strong>Annual goal:</strong> {t.content.annualGoalText || 'Not supplied'}
                            </p>
                          )}
                          <div className="workplan-milestones">
                            {Object.entries(t.content.milestones || {}).map(([q, text]) => (
                              <section key={q}>
                                <h4>
                                  {q}
                                  {t.completedMilestones.includes(q) ? ' · Complete' : ''}
                                </h4>
                                <p className="preserve-lines">{text || 'No milestone supplied.'}</p>
                              </section>
                            ))}
                          </div>
                          {!!t.projectLinks?.length && (
                            <section>
                              <h4>Project plans · {year}</h4>
                              <ul>
                                {t.projectLinks.map((p, i) => (
                                  <li key={i}>
                                    <a
                                      href={/^https:\/\//.test(p.url) ? p.url : undefined}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      {p.title}
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            </section>
                          )}
                          {t.content.riskExplanation && (
                            <p className="preserve-lines">
                              <strong>Source standing / risk:</strong> {t.content.riskExplanation}
                            </p>
                          )}
                          {t.note && (
                            <p className="preserve-lines">
                              <strong>Progress note:</strong> {t.note}
                            </p>
                          )}
                        </div>
                      </details>
                    ))}
                  </section>
                );
              })}
              {!shown.length && (
                <Notice>
                  No workplan tactics for {year}. Choose another plan year to view its workplans.
                </Notice>
              )}
              <Drawer
                anchor="right"
                open={!!metric}
                onClose={() => {
                  if (canNavigate()) setSelected('');
                }}
                PaperProps={{
                  className: 'scorecard-drawer react-workspace',
                  sx: { width: { xs: '100%', sm: 660 }, maxWidth: '100%' },
                }}
              >
                <div className="drawer-body">
                  <IconButton
                    aria-label="Close KPI details"
                    onClick={() => {
                      if (canNavigate()) setSelected('');
                    }}
                  >
                    ×
                  </IconButton>
                  {metric && (
                    <>
                      <h2>{metric.name}</h2>
                      <KpiDetails
                        key={metric.id + month}
                        metric={metric}
                        observations={data.observations || []}
                        month={month}
                        showOwnership
                        workContributions={data.workContributions || []}
                        relationships={data.relationships || []}
                        allMetrics={metrics}
                        reload={resource.reload}
                      />
                    </>
                  )}
                </div>
              </Drawer>
              {creating && (
                <AdminEditor title={'New workplan · ' + year} close={() => setCreating(false)}>
                  <NewWorkplan
                    year={year}
                    departments={data.departments || []}
                    metrics={metrics.filter((m) => m.planned)}
                    saved={async () => {
                      if (!(await resource.reload()))
                        throw Error('Saved, but workplans could not refresh. Try again.');
                      setCreating(false);
                    }}
                  />
                </AdminEditor>
              )}
              {editing && linkEditor === 'sharepoint' && (
                <SharePointEditor tactic={editing} save={save} close={() => setEditing(null)} />
              )}
              {editing && linkEditor !== 'sharepoint' && (
                <WorkplanEditor
                  key={editing.id}
                  tactic={editing}
                  people={data.people || []}
                  metrics={metrics}
                  save={save}
                  close={() => setEditing(null)}
                />
              )}
              <Dialog
                open={!!adding}
                onClose={() => setAdding('')}
                PaperProps={{ className: 'react-workspace workspace-dialog' }}
                fullWidth
                maxWidth="sm"
              >
                <DialogTitle>Add KPI to my workspace</DialogTitle>
                <DialogContent>
                  {(data.personalWorkspaces || []).map((w) => (
                    <Action key={w.id} disabled={op.busy} onClick={() => add(w.id, adding)}>
                      {w.title}
                    </Action>
                  ))}
                  {!data.personalWorkspaces?.length && (
                    <Notice>Open My Workspaces to create a workspace, then return to add this KPI.</Notice>
                  )}
                  <Notice error={op.failed}>{op.message}</Notice>
                  <Action onClick={() => setAdding('')}>Cancel</Action>
                </DialogContent>
              </Dialog>
            </>
          );
        }}
      </ResourceState>
    </>
  );
  if (!store.oltWorkspace) return plans;
  return (
    <DashboardDeck
      key={routeRevision}
      label="Workplans"
      titles={[year + ' Workplans', 'My Workspaces']}
      first={plans}
      second={
        <EltWorkspace
          key={month + '-' + workspaceRevision}
          kind="olt"
          embedded
          sharedWorkspaces={resource.data?.sharedWorkspaces}
          reportMonth={month}
          onWorkspaceSaved={resource.reload}
        />
      }
    />
  );
}
function SharePointEditor({ tactic, save, close }) {
  const initial = (tactic.content.navigationCaption || tactic.title).slice(0, 250);
  const [title, setTitle] = useState(initial),
    [url, setUrl] = useState('');
  const op = useOperation(),
    canLeave = useUnsaved(!!url || title !== initial, op.busy);
  const dismiss = () => {
    if (canLeave()) close();
  };
  return (
    <Dialog
      open
      onClose={dismiss}
      fullWidth
      maxWidth="sm"
      PaperProps={{ className: 'react-workspace workspace-dialog' }}
      aria-labelledby="sharepoint-title"
    >
      <DialogTitle id="sharepoint-title">Link SharePoint project plan</DialogTitle>
      <DialogContent>
        <form
          className="workspace-form"
          onSubmit={(e) => {
            e.preventDefault();
            op.run(
              async () => {
                if (!title.trim() || !isSharePoint(url.trim()))
                  throw Error('Enter a title and a secure SharePoint sharing link.');
                await save({
                  id: tactic.id,
                  expectedRevision: tactic.revision,
                  status: tactic.status || 'Not Started',
                  note: tactic.note || '',
                  completedMilestones: tactic.completedMilestones,
                  projectLinks: [...(tactic.projectLinks || []), { title: title.trim(), url: url.trim() }],
                });
                close();
              },
              'Project plan linked.',
              { focus: false },
            );
          }}
        >
          <p>
            {tactic.department} · {initial}
          </p>
          <Field
            label="Project plan title"
            required
            value={title}
            disabled={op.busy}
            inputProps={{ maxLength: 250 }}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Field
            label="SharePoint link"
            required
            autoFocus
            type="url"
            value={url}
            disabled={op.busy}
            inputProps={{ maxLength: 2000 }}
            onChange={(e) => setUrl(e.target.value)}
          />
          <p>Use Copy link in SharePoint. People opening the document still need access there.</p>
          <Notice error={op.failed}>{op.message}</Notice>
          <div className="workspace-actions">
            <Action primary type="submit" disabled={op.busy}>
              Link project plan
            </Action>
            <Action disabled={op.busy} onClick={dismiss}>
              Cancel
            </Action>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function WorkplanEditor({ tactic, people, metrics, save, close }) {
  const [form, setForm] = useState(() => ({
      title: tactic.title,
      status: tactic.status?.toLowerCase() === 'on track' ? 'On track' : tactic.status || 'Not Started',
      note: tactic.note,
      milestones: tactic.content.milestones || {},
      completedMilestones: tactic.completedMilestones,
      projectLinks: tactic.projectLinks || [],
      ownerIds: tactic.ownerIds || [],
      kpiOwners: tactic.kpiOwners || [],
    })),
    [dirty, setDirty] = useState(false),
    op = useOperation();
  const canLeave = useUnsaved(dirty, op.busy),
    dismiss = () => {
      if (canLeave()) close();
    },
    change = (key, value) => {
      setForm((f) => ({ ...f, [key]: value }));
      setDirty(true);
    };
  const updateLink = (i, key, value) =>
    change(
      'projectLinks',
      form.projectLinks.map((p, n) => (n === i ? { ...p, [key]: value } : p)),
    );
  return (
    <Dialog
      open
      onClose={dismiss}
      fullWidth
      maxWidth="md"
      PaperProps={{ className: 'react-workspace workspace-dialog' }}
      aria-labelledby="workplan-progress-title"
    >
      <DialogTitle id="workplan-progress-title">Edit workplan</DialogTitle>
      <DialogContent>
        <form
          className="workspace-form"
          onSubmit={(e) => {
            e.preventDefault();
            op.run(
              async () => {
                const { ownerIds, kpiOwners, title, ...details } = form;
                await save({
                  id: tactic.id,
                  expectedRevision: tactic.revision,
                  ...details,
                  ...(title !== tactic.title ? { title } : {}),
                  ...(tactic.canAssignOwners ? { ownerIds, kpiOwners } : {}),
                });
                setDirty(false);
                close();
              },
              'Workplan saved.',
              { focus: false },
            );
          }}
        >
          <fieldset className="workspace-fieldset workspace-form" disabled={op.busy}>
            <Field
              label="Tactic"
              multiline
              required
              value={form.title}
              onChange={(e) => change('title', e.target.value)}
            />
            <Field label="Status" value={form.status} onChange={(e) => change('status', e.target.value)}>
              {['Not Started', 'On track', 'At risk', 'Behind', 'Complete'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Field>
            <Field
              multiline
              label="Progress note"
              value={form.note}
              inputProps={{ maxLength: 6000 }}
              onChange={(e) => change('note', e.target.value)}
            />
            <fieldset>
              <legend>Quarterly milestones</legend>
              {['Q1', 'Q2', 'Q3', 'Q4'].map((q) => (
                <div key={q}>
                  <Field
                    label={q + ' milestone'}
                    multiline
                    value={form.milestones[q] || ''}
                    onChange={(e) => change('milestones', { ...form.milestones, [q]: e.target.value })}
                  />
                  <Check
                    label={q + ' complete'}
                    checked={form.completedMilestones.includes(q)}
                    onChange={(yes) =>
                      change(
                        'completedMilestones',
                        yes
                          ? [...form.completedMilestones, q]
                          : form.completedMilestones.filter((c) => c !== q),
                      )
                    }
                  />
                </div>
              ))}
            </fieldset>
            <fieldset>
              <legend>Linked project plans</legend>
              <p>
                Paste a SharePoint sharing link to show a shortcut on this priority. Document access is
                managed in SharePoint.
              </p>
              {form.projectLinks.map((p, i) => (
                <div key={i} className="workspace-form">
                  <Field
                    label="Project plan title"
                    inputProps={{ maxLength: 250 }}
                    required
                    value={p.title}
                    onChange={(e) => updateLink(i, 'title', e.target.value)}
                  />
                  <Field
                    label="Project plan link"
                    type="url"
                    required
                    value={p.url}
                    inputProps={{ pattern: 'https://.*', maxLength: 2000 }}
                    onChange={(e) => updateLink(i, 'url', e.target.value)}
                  />
                  <Action
                    onClick={() =>
                      change(
                        'projectLinks',
                        form.projectLinks.filter((_, n) => n !== i),
                      )
                    }
                  >
                    Remove project link
                  </Action>
                </div>
              ))}
              <Action
                disabled={form.projectLinks.length >= 30}
                onClick={() => change('projectLinks', [...form.projectLinks, { title: '', url: '' }])}
              >
                Link project plan
              </Action>
            </fieldset>
            {tactic.canAssignOwners && (
              <fieldset>
                <legend>Workplan owners</legend>
                {people.map((p) => (
                  <Check
                    key={p.id}
                    label={p.name}
                    checked={form.ownerIds.includes(p.id)}
                    onChange={(yes) =>
                      change(
                        'ownerIds',
                        yes ? [...form.ownerIds, p.id] : form.ownerIds.filter((id) => id !== p.id),
                      )
                    }
                  />
                ))}
              </fieldset>
            )}
            <fieldset>
              <legend>KPI update authorizations</legend>
              <p>
                Department heads authorize current KPI updates here. Workplan ownership alone does not
                authorize updates. Goals and historical corrections stay with department heads.
              </p>
              {!tactic.canAssignOwners && <p>Ask the department head to change these authorizations.</p>}
              {!(tactic.metricIds || []).length && <p>No KPIs are linked to this workplan.</p>}
              {(tactic.metricIds || []).map((id) => {
                const canAuthorize =
                    tactic.canAssignOwners &&
                    (
                      tactic.authorizableMetricIds ||
                      (tactic.metricIds || []).filter((key) =>
                        metrics.find((m) => m.id === key)?.ownerDepartments?.includes(tactic.department),
                      )
                    ).includes(id),
                  assigned = form.kpiOwners.filter((o) => o.metricId === id);
                return (
                  <section className="kpi-authorization" key={id}>
                    <h4>{metrics.find((m) => m.id === id)?.name || id}</h4>
                    {canAuthorize ? (
                      <>
                        <p>Allow current KPI updates:</p>
                        {people.map((p) => (
                          <Check
                            key={p.id}
                            name="kpiAuthorization"
                            value={id + ':' + p.id}
                            label={p.name}
                            checked={assigned.some((o) => o.userId === p.id)}
                            onChange={(yes) =>
                              change(
                                'kpiOwners',
                                yes
                                  ? [...form.kpiOwners, { metricId: id, userId: p.id }]
                                  : form.kpiOwners.filter((o) => o.metricId !== id || o.userId !== p.id),
                              )
                            }
                          />
                        ))}
                      </>
                    ) : (
                      <p>
                        {assigned.length
                          ? assigned
                              .map((o) => people.find((p) => p.id === o.userId)?.name || 'Assigned reporter')
                              .join(', ')
                          : 'No authorized reporters in this workplan.'}
                        {tactic.canAssignOwners &&
                          ' Authorization belongs to the department that owns this KPI.'}
                      </p>
                    )}
                  </section>
                );
              })}
            </fieldset>
            <div className="workspace-actions">
              <Action primary type="submit">
                Save workplan
              </Action>
              <Action onClick={dismiss}>Cancel</Action>
            </div>
          </fieldset>
          <Notice error={op.failed}>{op.message}</Notice>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewWorkplan({ year, departments, metrics, saved }) {
  const { store } = useWorkspace(),
    op = useOperation(),
    [id] = useState(() => crypto.randomUUID()),
    [department, setDepartment] = useState(''),
    [title, setTitle] = useState(''),
    [metricIds, setMetricIds] = useState([]),
    [projectLinks, setProjectLinks] = useState([]),
    [committed, setCommitted] = useState(false);
  useUnsaved(!committed && (!!title || !!department || !!metricIds.length || !!projectLinks.length), op.busy);
  return (
    <form
      className="workspace-form"
      onSubmit={(e) => {
        e.preventDefault();
        op.run(
          async () => {
            if (!committed) {
              await store.createWorkplan({ id, year, department, title, metricIds, projectLinks });
              setCommitted(true);
            }
            await saved();
          },
          'Workplan created.',
          { focus: false },
        );
      }}
    >
      <fieldset className="workspace-fieldset workspace-form" disabled={op.busy || committed}>
        <Field label="Department" required value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">Choose a department</option>
          {departments.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </Field>
        <Field
          label="Workplan priority"
          required
          multiline
          inputProps={{ maxLength: 1200 }}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <fieldset>
          <legend>Linked KPIs (optional)</legend>
          {metrics.map((m) => (
            <Check
              key={m.id}
              label={m.name}
              checked={metricIds.includes(m.id)}
              onChange={(yes) =>
                setMetricIds((ids) => (yes ? [...ids, m.id] : ids.filter((id) => id !== m.id)))
              }
            />
          ))}
        </fieldset>
        <fieldset>
          <legend>External project plans</legend>
          <p>SharePoint links appear on the priority card.</p>
          {projectLinks.map((p, i) => (
            <div key={i}>
              <Field
                label="Project plan title"
                required
                inputProps={{ maxLength: 250 }}
                value={p.title}
                onChange={(e) =>
                  setProjectLinks((links) =>
                    links.map((v, n) => (n === i ? { ...v, title: e.target.value } : v)),
                  )
                }
              />
              <Field
                label="Project plan link"
                required
                type="url"
                inputProps={{ pattern: 'https://.*', maxLength: 2000 }}
                value={p.url}
                onChange={(e) =>
                  setProjectLinks((links) =>
                    links.map((v, n) => (n === i ? { ...v, url: e.target.value } : v)),
                  )
                }
              />
              <Action onClick={() => setProjectLinks((links) => links.filter((_, n) => n !== i))}>
                Remove project link
              </Action>
            </div>
          ))}
          <Action
            disabled={projectLinks.length >= 30}
            onClick={() => setProjectLinks((links) => [...links, { title: '', url: '' }])}
          >
            Link project plan
          </Action>
        </fieldset>
        <p>You will own this workplan. KPI reporting requires department-head authorization.</p>
        <Action primary type="submit">
          Create workplan
        </Action>
      </fieldset>
      <Notice error={op.failed}>{op.message}</Notice>
      {committed && (
        <Action onClick={() => op.run(saved, 'Workplans refreshed.', { focus: false })}>Try again</Action>
      )}
    </form>
  );
}
