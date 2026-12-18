import { weeklyWorkplanChoices } from './workplanOrder.js';
import SubmissionScoreboard from './SubmissionScoreboard.jsx';
import WeeklyDeck from './WeeklyDeck.jsx';
import Agenda from './Agenda.jsx';
import PlaylistAddOutlinedIcon from '@mui/icons-material/esm/PlaylistAddOutlined.js';
import AdminEditor, { CreateButton } from './AdminEditor.jsx';
import WeeklyPriorityList from './WeeklyPriorityList.jsx';
import { supportChoices, supportTypeFor } from './weeklySupport.js';
import { focusContent } from './focus.js';
import { weeklySubmissionProblem } from './weeklyValidation.js';
import MetricEntry from './MetricEntry.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  ListSubheader,
  MenuItem,
  Radio,
  RadioGroup,
} from '@mui/material';
import { addDays, instant, useOperation, useUnsaved, useWorkspace } from './hooks.js';
import { Action, Check, Field, Notice, Panel, Status } from './ui.jsx';
const fresh = () => ({ capacity: '', note: '', entries: [] });
const typeOf = (entry) => (entry.objectiveId ? 'enterprise' : 'department');
const actionLabel = (status) => (status === 'blocked' ? 'Stuck' : status.replaceAll('_', ' '));
const maxPriorities = 12;
const draftFor = (record) => {
  const draft = structuredClone(record?.draft || fresh());
  draft.entries.forEach((e) => {
    e.supportType = supportTypeFor(e);
    e.commitmentType = typeOf(e);
    e.tasks ||= [];
  });
  return draft;
};
export default function Weekly() {
  return <WeeklyDeck priorities={<WeeklyTracker />} agenda={<Agenda />} />;
}
function WeeklyTracker() {
  const { store, canNavigate, access } = useWorkspace(),
    operation = useOperation({ target: '#weekly-form' });
  const [state, setState] = useState({
    data: null,
    selected: '',
    draft: fresh(),
    revision: 0,
    dirty: false,
    loading: true,
    error: '',
    refreshed: '',
    correction: '',
    blocked: false,
    adding: false,
    formOpen: false,
  });
  const latest = useRef(state),
    generation = useRef(0);
  const update = useCallback((change) => {
    const next = { ...latest.current, ...(typeof change === 'function' ? change(latest.current) : change) };
    latest.current = next;
    setState(next);
  }, []);
  const [progressPriority, setProgressPriority] = useState(null),
    [priorityModal, setPriorityModal] = useState(false);
  const [copyWeek, setCopyWeek] = useState('');
  const [sorting, setSorting] = useState(false),
    [orderFeedback, setOrderFeedback] = useState(false);
  const theme = state.data?.quarterlyTheme;
  const [view, setView] = useState('rollup'),
    [search, setSearch] = useState(''),
    [department, setDepartment] = useState('');
  const localCanLeave = useUnsaved(state.dirty, operation.busy || sorting);
  const canLeave = () => (canNavigate ? canNavigate() : localCanLeave());
  const load = useCallback(
    async (week, preserve = false, newEntry = false) => {
      const id = ++generation.current;
      update({ loading: true, error: '' });
      try {
        const response = await store.weekly(week);
        const data = {
          ...response,
          people: response.people || response.positions,
          userId: response.userId || response.positionId,
          actionPositions: response.actionPositions || response.positions,
          records: response.records.map((r) => ({ ...r, userId: r.userId || r.positionId })),
          events: response.events.map((e) => ({ ...e, userId: e.userId || e.positionId })),
        };
        if (id !== generation.current) return false;
        const old = latest.current;
        const selected =
          old.data?.userId === data.userId && data.people.some((p) => p.id === old.selected)
            ? old.selected
            : data.people.find((p) => p.id === data.userId)?.id ||
              data.people.find((p) => p.title === data.positionTitle)?.id ||
              data.people.find((p) => p.canEdit)?.id ||
              data.people[0]?.id ||
              '';
        const record = data.records.find((r) => r.userId === selected);
        const retain =
          preserve &&
          old.dirty &&
          old.data?.week === data.week &&
          old.selected === selected &&
          old.data?.userId === data.userId;
        update({
          data,
          selected,
          ...(retain
            ? {}
            : {
                draft:
                  newEntry ||
                  (!old.dirty && old.adding && old.data?.week === data.week && old.selected === selected)
                    ? fresh()
                    : draftFor(record),
                adding: newEntry || (old.adding && old.data?.week === data.week && old.selected === selected),
                revision: record?.revision || 0,
                dirty: false,
                correction: '',
              }),
          formOpen: retain
            ? old.formOpen
            : newEntry
              ? false
              : old.data?.week === data.week && old.selected === selected
                ? old.formOpen
                : !record?.submitted,
          refreshed: new Date().toISOString(),
          loading: false,
          blocked: false,
        });
        return true;
      } catch (error) {
        if (id === generation.current) update({ error: error.message, loading: false });
        return false;
      }
    },
    [store, update],
  );
  useEffect(() => {
    load();
    return () => {
      generation.current++;
    };
  }, [load]);
  useEffect(() => {
    const resume = () => {
      if (
        document.visibilityState !== 'hidden' &&
        !progressPriority &&
        !priorityModal &&
        !sorting &&
        !operation.busy
      )
        load(latest.current.data?.week, true);
    };
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    window.addEventListener('compass-action-updated', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      window.removeEventListener('compass-action-updated', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [load, progressPriority, priorityModal, sorting, operation.busy]);
  const { data, selected, draft } = state;
  const position = data?.people.find((p) => p.id === selected),
    record = data?.records.find((r) => r.userId === selected);
  const totalPriorities = draft.entries.length + (state.adding ? record?.submitted?.entries?.length || 0 : 0);
  const workspaceSession = store.workspaceSession?.();
  const readOnly = workspaceSession?.allowWrites === false;
  const canCorrect = !readOnly && (access?.admin || workspaceSession?.allowWrites === true);
  const correctionOnly = canCorrect && (!!workspaceSession || selected !== data?.userId);
  const editDraft = (change) => update((s) => ({ draft: change(s.draft), dirty: true }));
  const editEntry = (index, change) =>
    editDraft((d) => {
      const entries = d.entries.map((entry, i) =>
        i === index ? { ...entry, ...change, commitmentType: typeOf({ ...entry, ...change }) } : entry,
      );
      return {
        ...d,
        entries,
        ...(change.supportType
          ? {
              capacity: entries.some((e) => ['enterprise', 'both'].includes(supportTypeFor(e)))
                ? 'enterprise'
                : 'capacity',
            }
          : {}),
      };
    });
  const save = (finalizing, adminCorrection = correctionOnly) => {
    setOrderFeedback(false);
    if (!position?.canEdit || readOnly || state.blocked || state.loading || progressPriority) return;
    if (adminCorrection && finalizing && !state.correction.trim()) {
      operation.reject('Enter a reason for the admin correction.');
      return;
    }
    const document = structuredClone(draft);
    if (state.adding && record?.submitted) {
      document.entries = [...record.submitted.entries, ...document.entries];
      document.note = [record.submitted.note, document.note].filter(Boolean).join('\n');
      document.capacity = document.entries.some((e) => e.objectiveId) ? 'enterprise' : 'capacity';
    }
    if (document.entries.length)
      document.capacity = document.entries.some((e) => e.objectiveId) ? 'enterprise' : 'capacity';
    if (finalizing) {
      const problem = weeklySubmissionProblem(
        document,
        Array.isArray(data.kpis),
        data.workplanContext?.tactics || [],
      );
      if (problem) {
        operation.reject(problem);
        return;
      }
    }
    const payload = {
      userId: selected,
      week: data.week,
      expectedRevision: state.revision,
      draft: document,
      correctionReason: state.correction,
    };
    operation.run(
      async () => {
        if (adminCorrection && finalizing) await store.correctWeekly({ ...payload, action: 'save' });
        else await store.saveWeekly(payload, finalizing);
        update({ dirty: false, blocked: true, adding: finalizing });
        if (!(await load(data.week, false, finalizing)))
          throw new Error(
            'Saved to Compass, but the latest data could not be loaded. Refresh before editing again.',
          );
        if (finalizing)
          focusContent(document.entries.length ? '#my-submitted-priorities' : '#weekly-workspace');
      },
      finalizing
        ? adminCorrection
          ? 'Admin correction saved. No submission credit awarded.'
          : 'Submitted to Compass.'
        : 'Draft saved to Compass.',
      { focus: false, pending: finalizing ? 'Submitting priorities…' : 'Saving draft…' },
    );
  };
  const removeReport = () => {
    if (!canCorrect || operation.busy || state.loading || state.blocked || !record || !canLeave()) return;
    if (!state.correction.trim()) {
      operation.reject('Enter a reason for the admin correction.');
      return;
    }
    if (
      !window.confirm(
        `Delete weekly priorities for ${position.title}, week of ${data.week}? The audit history and existing points will be retained.`,
      )
    )
      return;
    operation.run(async () => {
      await store.correctWeekly({
        userId: selected,
        week: data.week,
        expectedRevision: record.revision,
        action: 'delete',
        correctionReason: state.correction,
      });
      update({ dirty: false, blocked: true, adding: false });
      if (!(await load(data.week)))
        throw new Error('Deleted, but refresh failed. Refresh before editing again.');
    }, 'Weekly priorities deleted. Existing points unchanged.');
  };
  const copyReport = () => {
    if (!canCorrect || !copyWeek || state.loading || state.blocked || !canLeave()) return;
    operation.run(async () => {
      const source = await store.weekly(copyWeek);
      if (source.week === data.week) throw new Error('Choose a different source week.');
      const sourceRecord = source.records.find((r) => (r.userId || r.positionId) === selected);
      if (!sourceRecord?.submitted) throw new Error('No submitted priorities for this person in that week.');
      const copied = draftFor({ draft: sourceRecord.submitted });
      copied.entries = copied.entries.map((e) => ({
        ...e,
        id: crypto.randomUUID(),
        tasks: (e.tasks || []).map((t) => ({ ...t, id: crypto.randomUUID() })),
      }));
      update({ draft: copied, dirty: true, adding: false, formOpen: true });
    }, 'Priorities loaded. Review dates, then save the admin correction.');
  };
  const reorder = async (entries, movedId) => {
    if (!position?.canEdit || readOnly || operation.busy || state.loading || state.formOpen) return;
    setOrderFeedback(true);
    const before = record.submitted.entries;
    update((s) => ({
      data: {
        ...s.data,
        records: s.data.records.map((r) =>
          r.userId === selected ? { ...r, submitted: { ...r.submitted, entries } } : r,
        ),
      },
    }));
    const saved = await operation.run(
      async () => {
        await store.saveWeekly(
          {
            userId: selected,
            week: data.week,
            expectedRevision: record.revision,
            action: 'reorder',
            priorityIds: entries.map((e) => e.id),
          },
          true,
        );
        update({ blocked: true });
        if (!(await load(data.week, true)))
          throw new Error('Order saved. Refresh to load the latest priorities.');
      },
      'Priority order saved.',
      { focus: false, pending: 'Saving order…' },
    );
    if (!saved && !latest.current.blocked)
      update((s) => ({
        data: {
          ...s.data,
          records: s.data.records.map((r) =>
            r.userId === selected ? { ...r, submitted: { ...r.submitted, entries: before } } : r,
          ),
        },
      }));
    window.setTimeout(
      () =>
        [...document.querySelectorAll('[data-priority-id]')]
          .find((node) => node.dataset.priorityId === movedId)
          ?.querySelector('.weekly-grip')
          ?.focus({ preventScroll: true }),
      0,
    );
  };
  const carry = () =>
    operation.run(async () => {
      const prior = await store.weekly(addDays(data.week, -7)),
        previous = prior.records.find((r) => (r.userId || r.positionId) === selected)?.submitted;
      if (!previous) throw new Error('No previous submission to bring forward.');
      const current = latest.current.draft,
        carried = new Set(
          [...current.entries, ...(state.adding ? record?.submitted?.entries || [] : [])].map(
            (e) => e.carriedFrom,
          ),
        ),
        additions = previous.entries.filter((e) => !carried.has(e.id));
      if (totalPriorities + additions.length > maxPriorities)
        throw new Error(
          `There are ${additions.length} priorities to bring forward. Remove enough current priorities to stay within the weekly limit of ${maxPriorities}.`,
        );
      editDraft((d) => ({
        ...d,
        entries: [
          ...d.entries,
          ...additions.map((e) => ({
            ...structuredClone(e),
            id: crypto.randomUUID(),
            carriedFrom: e.id,
            objectiveId: data.objectives.some((o) => o.id === e.objectiveId) ? e.objectiveId : '',
            supportType: supportTypeFor(e),
            commitmentType: data.objectives.some((o) => o.id === e.objectiveId) ? 'enterprise' : 'department',
            due: addDays(data.week, 4),
            tasks: (e.tasks || [])
              .filter((t) => !['complete', 'cancelled'].includes(t.status))
              .map((t) => ({ ...t, id: crypto.randomUUID(), carriedFrom: t.id, due: addDays(data.week, 4) })),
          })),
        ],
      }));
    }, 'Previous priorities brought forward.');
  if (!data)
    return (
      <>
        <Notice error={!!state.error}>{state.error || 'Loading everyone’s priorities…'}</Notice>
        {state.error && <Action onClick={() => load()}>Try again</Action>}
      </>
    );
  const editBlocked = operation.busy || state.loading || state.blocked || sorting;
  const openSubmitted = (entryId) => {
    if (!position?.canEdit || readOnly || editBlocked || state.formOpen || !record?.submitted || !canLeave())
      return;
    const draft = draftFor(record);
    const index = draft.entries.findIndex((entry) => entry.id === entryId);
    setOrderFeedback(false);
    update({ draft, adding: false, dirty: false, formOpen: true });
    focusContent(index < 0 ? '#weekly-form' : `#weekly-priority-${index}`, { firstField: true });
  };
  return (
    <div id="weekly-workspace">
      <div className="weekly-hero">
        <div>
          <h2>
            {view === 'rollup'
              ? 'Everyone’s priorities'
              : view === 'mine'
                ? theme?.title || 'My priorities'
                : 'Submission scoreboard'}
          </h2>
          {view === 'mine' && theme?.title && <p>{theme.quarterLabel}</p>}
          <span className="weekly-deadline">Commitments due {instant(data.boundaries.deadline_at)}</span>
        </div>
        <div className="weekly-hero-week">
          <span>Week of</span>
          <strong>{data.week}</strong>
          <span>through {addDays(data.week, 4)}</span>
        </div>
      </div>
      <div className="weekly-toolbar">
        <nav className="workspace-choices weekly-view-navigation" aria-label="Weekly views">
          {[
            ['mine', 'My priorities'],
            ['rollup', 'Everyone’s priorities'],
            ['review', 'Submission scoreboard'],
          ].map(([key, label]) => (
            <Action
              key={key}
              primary={key === 'mine'}
              className={key === 'mine' ? 'weekly-personal-action' : 'weekly-secondary-view'}
              data-view={key}
              aria-pressed={view === key}
              disabled={operation.busy}
              onClick={() => {
                setView(key);
                load(data.week, true);
                focusContent('#weekly-workspace');
              }}
            >
              {label}
            </Action>
          ))}
        </nav>
        <div className="weekly-freshness">
          <span role="status">
            {state.loading
              ? 'Refreshing…'
              : state.error
                ? 'Refresh failed · showing last loaded data'
                : 'Refreshed ' + instant(state.refreshed)}
          </span>
          <Action
            data-refresh
            disabled={state.loading || operation.busy}
            onClick={() => load(data.week, !state.blocked)}
          >
            Refresh
          </Action>
        </div>
      </div>
      <div className="weekly-controls">
        <div className="week-picker">
          <Action
            aria-label="Previous week"
            disabled={operation.busy}
            onClick={() => {
              if (canLeave()) load(addDays(data.week, -7));
            }}
          >
            ←
          </Action>
          <Field
            id="weekly-week"
            label="Week beginning"
            type="date"
            value={data.week}
            disabled={operation.busy}
            onChange={(e) => {
              if (e.target.value && canLeave()) load(e.target.value);
            }}
          />
          <Action
            aria-label="Next week"
            disabled={operation.busy}
            onClick={() => {
              if (canLeave()) load(addDays(data.week, 7));
            }}
          >
            →
          </Action>
        </div>
        {view === 'mine' && (
          <Field
            id="weekly-position"
            label="Reporting person"
            value={selected}
            disabled={operation.busy || state.loading}
            onChange={(e) => {
              if (canLeave()) {
                const r = data.records.find((r) => r.userId === e.target.value);
                update({
                  selected: e.target.value,
                  draft: draftFor(r),
                  adding: false,
                  formOpen: !r?.submitted,
                  revision: r?.revision || 0,
                  dirty: false,
                  correction: '',
                });
              }
            }}
          >
            {data.people
              .filter((p) => p.canEdit || p.id === selected)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
          </Field>
        )}
      </div>
      <Notice error>{state.error}</Notice>
      {!orderFeedback && <Notice error={operation.failed}>{operation.message}</Notice>}
      {view === 'rollup' ? (
        <Board
          data={data}
          search={search}
          setSearch={setSearch}
          department={department}
          setDepartment={setDepartment}
          onProgress={(person, entry) => setProgressPriority({ person, entry })}
          readOnly={readOnly}
        />
      ) : view === 'review' ? (
        <SubmissionScoreboard data={data} />
      ) : !position?.canEdit ? (
        <Notice>Select your name to edit, or use Everyone’s priorities to review submissions.</Notice>
      ) : (
        <>
          <div className="workspace-actions">
            {state.formOpen && record?.submitted && (
              <Action
                onClick={() => {
                  if (canLeave()) update({ formOpen: false, dirty: false });
                }}
              >
                Close editor
              </Action>
            )}
          </div>
          {canCorrect && (
            <Panel>
              <h3>Admin correction</h3>
              <p>
                Save priorities for {position.title} in the selected week without submission credit. Existing
                points stay unchanged.
              </p>
              <Field
                name="adminCorrectionReason"
                label="Correction reason"
                inputProps={{ maxLength: 1000 }}
                value={state.correction}
                disabled={operation.busy || state.loading || state.blocked}
                onChange={(e) => update({ correction: e.target.value })}
              />
              <div className="workspace-actions">
                <Field
                  label="Copy from week"
                  type="date"
                  value={copyWeek}
                  disabled={operation.busy}
                  onChange={(e) => setCopyWeek(e.target.value)}
                />
                <Action
                  disabled={operation.busy || state.loading || state.blocked || !copyWeek}
                  onClick={copyReport}
                >
                  Load priorities from week
                </Action>
                {record && (
                  <Action disabled={operation.busy || state.loading || state.blocked} onClick={removeReport}>
                    Delete weekly priorities
                  </Action>
                )}
              </div>
            </Panel>
          )}
          {state.formOpen && (
            <div className="weekly-layout">
              <Panel
                component="form"
                id="weekly-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  save(true);
                }}
              >
                {progressPriority && (
                  <Notice>Close the KPI progress dialog to edit or submit weekly priorities.</Notice>
                )}
                <fieldset
                  disabled={operation.busy || state.blocked || readOnly || !!progressPriority}
                  className="workspace-fieldset"
                >
                  <legend>Can you prioritize an enterprise initiative this week?</legend>
                  <RadioGroup
                    name="capacity"
                    value={draft.capacity}
                    onChange={(e) => editDraft((d) => ({ ...d, capacity: e.target.value }))}
                  >
                    <FormControlLabel
                      value="enterprise"
                      control={<Radio />}
                      label="Yes, I can make an enterprise commitment."
                    />
                    <FormControlLabel
                      value="capacity"
                      control={<Radio />}
                      label="I can’t prioritize an enterprise initiative this week."
                    />
                  </RadioGroup>
                  <Field
                    label="Context (optional)"
                    name="note"
                    multiline
                    inputProps={{ maxLength: 2000 }}
                    value={draft.note}
                    onChange={(e) => editDraft((d) => ({ ...d, note: e.target.value }))}
                  />
                  {draft.entries.map((entry, index) => (
                    <PriorityEditor
                      key={entry.id}
                      entry={entry}
                      index={index}
                      data={data}
                      disabled={operation.busy || state.blocked || readOnly}
                      onChange={(change) => editEntry(index, change)}
                      remove={() => {
                        if (
                          (!entry.title && !entry.desiredResult && !entry.tasks?.length) ||
                          window.confirm(`Remove priority ${index + 1} and its action items?`)
                        ) {
                          editDraft((d) => ({ ...d, entries: d.entries.filter((_, i) => i !== index) }));
                          focusContent('#weekly-form [data-add]');
                        }
                      }}
                    />
                  ))}
                  <Action
                    data-add
                    disabled={totalPriorities >= maxPriorities}
                    onClick={() => {
                      focusContent(`#weekly-priority-${draft.entries.length}`, { firstField: true });
                      editDraft((d) => ({
                        ...d,
                        entries: [
                          ...d.entries,
                          {
                            id: crypto.randomUUID(),
                            title: '',
                            desiredResult: '',
                            supportType: d.capacity === 'capacity' ? 'department' : 'enterprise',
                            commitmentType: d.capacity === 'capacity' ? 'department' : 'enterprise',
                            objectiveId: '',
                            departmentPriorityId: '',
                            projectReference: '',
                            due: addDays(data.week, 4),
                            status: 'good',
                            support: '',
                            kpiIds: [],
                            tasks: [],
                          },
                        ],
                      }));
                    }}
                  >
                    Add priority
                  </Action>
                  <p role="status">
                    {totalPriorities} of {maxPriorities} priorities
                    {totalPriorities >= maxPriorities ? ' · Weekly limit reached' : ''}
                  </p>
                  <Action data-carry onClick={carry}>
                    Bring forward last week
                  </Action>
                  {!canCorrect && (
                    <Field
                      name="correctionReason"
                      label="Correction note (optional)"
                      inputProps={{ maxLength: 1000 }}
                      value={state.correction}
                      onChange={(e) => update({ correction: e.target.value, dirty: true })}
                    />
                  )}
                  {canCorrect && record?.submitted && !record?.firstAt && (
                    <p>Admin-entered priorities · no submission credit.</p>
                  )}
                  <p>
                    {record?.firstAt
                      ? `Submitted ${instant(record.firstAt)}. ${record.revision !== record.submittedRevision ? 'Unpublished draft changes.' : ''}`
                      : 'Not yet submitted.'}
                  </p>
                  <div className="workspace-actions">
                    <Action
                      data-save-draft
                      disabled={state.loading || operation.busy}
                      onClick={() => save(false)}
                    >
                      Save draft
                    </Action>
                    <Action primary type="submit" disabled={state.loading}>
                      {operation.busy
                        ? 'Saving…'
                        : correctionOnly
                          ? 'Save admin correction'
                          : state.adding
                            ? 'Submit additional priorities'
                            : record?.firstAt
                              ? 'Update submission'
                              : 'Submit this week'}
                    </Action>
                    {canCorrect && !correctionOnly && (
                      <Action disabled={state.loading || operation.busy} onClick={() => save(true, true)}>
                        Save admin correction
                      </Action>
                    )}
                  </div>
                </fieldset>
                {readOnly && (
                  <Notice>Viewing only. Return to Admin and enable saving to test changes.</Notice>
                )}
              </Panel>
              <aside className="weekly-side">
                <Panel>
                  <p className="eyebrow">My submission points</p>
                  <div className="score-value">{position.points ?? '—'}</div>
                  <dl>
                    <dt>On-time enterprise priority</dt>
                    <dd>+5</dd>
                    <dt>On-time workplan or independent priority</dt>
                    <dd>+3</dd>
                    <dt>On-time opt-out without priorities</dt>
                    <dd>0</dd>
                    <dt>Submitted during grace</dt>
                    <dd>−3</dd>
                    <dt>Missed after grace</dt>
                    <dd>−10</dd>
                  </dl>
                  <p className="weekly-note">
                    Grace ends {instant(data.boundaries.grace_at)}. One award per week.
                  </p>
                </Panel>
              </aside>
            </div>
          )}
        </>
      )}
      {view === 'mine' && record?.submitted && (
        <section id="my-submitted-priorities" tabIndex={-1} className="weekly-kpi-progress">
          <header className="weekly-priorities-heading">
            <h3>Priorities</h3>
            <div className="weekly-priorities-tools">
              {orderFeedback && (
                <span
                  className={operation.failed ? 'weekly-order-feedback error' : 'weekly-order-feedback'}
                  role={operation.failed ? 'alert' : 'status'}
                >
                  {operation.message}
                </span>
              )}
              {position?.canEdit && !readOnly && !state.formOpen && (
                <Action disabled={editBlocked} onClick={() => openSubmitted()}>
                  Edit submitted priorities
                </Action>
              )}
              {position?.canEdit && !readOnly && (
                <CreateButton
                  label="Add priority"
                  disabled={
                    operation.busy ||
                    state.loading ||
                    state.blocked ||
                    state.formOpen ||
                    record.submitted.entries.length >= maxPriorities
                  }
                  onClick={() => {
                    if (canLeave()) setPriorityModal(true);
                  }}
                />
              )}
            </div>
          </header>
          <WeeklyPriorityList
            entries={record.submitted.entries}
            onEdit={openSubmitted}
            disabled={
              !position?.canEdit ||
              readOnly ||
              operation.busy ||
              state.loading ||
              state.blocked ||
              state.formOpen
            }
            onReorder={reorder}
            onSorting={setSorting}
            renderEntry={(entry) => (
              <>
                <p className="priority-result">{entry.desiredResult}</p>
                <PriorityAlignment entry={entry} data={data} />
                <div className="priority-meta">
                  <span>Due {entry.due}</span>
                  <span>
                    {(entry.tasks || []).filter((t) => t.status === 'complete').length} /{' '}
                    {(entry.tasks || []).length} action items complete
                  </span>
                </div>
                {entry.tasks?.length > 0 && (
                  <>
                    <details>
                      <summary>View action items</summary>
                      <ul>
                        {entry.tasks.map((task) => (
                          <li key={task.id}>
                            {task.title} · {actionLabel(task.status || 'open')}
                          </li>
                        ))}
                      </ul>
                    </details>
                    {store.attention && (
                      <Action
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('compass-open-actions', { detail: { title: entry.title } }),
                          )
                        }
                      >
                        Update action items
                      </Action>
                    )}
                  </>
                )}
                {entry.support && (
                  <p className="priority-support">
                    <strong>Support needed</strong> {entry.support}
                  </p>
                )}
                {entry.kpiIds?.length > 0 && position?.canEdit && !readOnly && (
                  <Action
                    onClick={() => {
                      if (canLeave()) setProgressPriority({ person: position, entry });
                    }}
                  >
                    Record KPI progress
                  </Action>
                )}
              </>
            )}
          />
        </section>
      )}
      {priorityModal && (
        <AdminEditor title="Add priority" close={() => setPriorityModal(false)}>
          <PriorityModalForm
            data={data}
            position={position}
            adminCorrection={correctionOnly}
            correctionReason={state.correction}
            onSaved={async () => {
              setPriorityModal(false);
              update({ blocked: true });
              await load(data.week, true);
              focusContent('#my-submitted-priorities');
            }}
          />
        </AdminEditor>
      )}
      <Dialog
        PaperProps={{ className: 'react-workspace workspace-dialog' }}
        open={!!progressPriority}
        onClose={() => {
          if (canLeave()) setProgressPriority(null);
        }}
        fullWidth
        maxWidth="sm"
        aria-labelledby="weekly-progress-title"
      >
        <DialogTitle id="weekly-progress-title">Record KPI progress</DialogTitle>
        <DialogContent>
          {progressPriority && (
            <>
              <p>{progressPriority.entry.title}</p>
              <MetricEntry
                key={progressPriority.person.id + data.week + progressPriority.entry.id}
                linkedPriority={{
                  weeklyUserId: progressPriority.person.id,
                  weeklyWeek: data.week,
                  priorityId: progressPriority.entry.id,
                }}
                reportingDepartment={progressPriority.person.department}
                allowedMetricIds={progressPriority.entry.kpiIds || []}
                onCancel={() => setProgressPriority(null)}
                onSaved={async () => {
                  setProgressPriority(null);
                  load(data.week, true);
                  return true;
                }}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
function PriorityEditor({ entry, index, data, disabled, onChange, remove }) {
  const [kpiSearch, setKpiSearch] = useState('');
  const chosenKpis = entry.kpiIds || [];
  const supportType = supportTypeFor(entry),
    enterprise = ['enterprise', 'both'].includes(supportType),
    departmentSupport = ['department', 'both'].includes(supportType);
  const previousLinks = useRef({
    objectiveId: entry.objectiveId || '',
    departmentPriorityId: entry.departmentPriorityId || '',
    milestoneQuarter: entry.milestoneQuarter || '',
  });
  const chooseSupport = (value) => {
    if (enterprise) previousLinks.current.objectiveId = entry.objectiveId || '';
    if (departmentSupport) {
      previousLinks.current.departmentPriorityId = entry.departmentPriorityId || '';
      previousLinks.current.milestoneQuarter = entry.milestoneQuarter || '';
    }
    onChange({
      supportType: value,
      objectiveId: ['enterprise', 'both'].includes(value) ? previousLinks.current.objectiveId : '',
      departmentPriorityId: ['department', 'both'].includes(value)
        ? previousLinks.current.departmentPriorityId
        : '',
      milestoneQuarter: ['department', 'both'].includes(value) ? previousLinks.current.milestoneQuarter : '',
    });
  };
  const kpis = data.kpis || [];
  const visibleKpis = kpis.filter(
    (kpi) =>
      chosenKpis.includes(kpi.id) ||
      (kpi.name + ' ' + kpi.scope).toLowerCase().includes(kpiSearch.trim().toLowerCase()),
  );
  const text = (key, label, multiline = false, type = 'text') => (
    <Field
      required={['title', 'desiredResult', 'due'].includes(key)}
      label={label}
      type={type}
      multiline={multiline}
      value={entry[key] || ''}
      inputProps={{ maxLength: multiline ? 2000 : 250, 'data-entry': index, 'data-field': key }}
      onChange={(e) => onChange({ [key]: e.target.value })}
    />
  );
  const [initiativeFilter, setInitiativeFilter] = useState('');
  const { access } = useWorkspace();
  const { planned, initiatives, rows, tactics } = useMemo(() => {
    const viewer = data.people.find((person) => person.id === data.userId);
    const identity = {
      ...access,
      userId: data.userId,
      department: viewer?.department ?? access?.department,
    };
    return weeklyWorkplanChoices(data, identity, entry.departmentPriorityId, initiativeFilter);
  }, [data, access, entry.departmentPriorityId, initiativeFilter]);
  const selectedObjective = [...data.objectives, ...(data.objectiveHistory || [])].find(
    (o) => o.id === entry.objectiveId,
  );
  return (
    <section id={`weekly-priority-${index}`} className="workspace-priority-editor">
      {remove && (
        <div className="entry-heading">
          <h3>Priority {index + 1}</h3>
          <Action data-remove={index} onClick={remove}>
            Remove priority
          </Action>
        </div>
      )}
      <div className="workspace-form">
        {text('title', 'Weekly priority')}
        <div className="weekly-action-heading">
          <h4>Action items</h4>
          <Action
            className="weekly-add-action"
            startIcon={<PlaylistAddOutlinedIcon />}
            data-add-task={index}
            onClick={() =>
              onChange({
                tasks: [
                  ...entry.tasks,
                  {
                    id: crypto.randomUUID(),
                    title: '',
                    owner:
                      data.actionPositions.find((p) => p.title === data.positionTitle)?.id ||
                      data.actionPositions[0]?.id ||
                      '',
                    due: addDays(data.week, 4),
                    status: 'open',
                  },
                ],
              })
            }
          >
            Add action item
          </Action>
        </div>
        {entry.tasks.map((task, taskIndex) => {
          const change = (key, value) =>
            onChange({ tasks: entry.tasks.map((t, i) => (i === taskIndex ? { ...t, [key]: value } : t)) });
          return (
            <Panel key={task.id} className="workspace-form">
              <Field
                label="Action item"
                value={task.title}
                inputProps={{
                  maxLength: 250,
                  'data-entry': index,
                  'data-task': taskIndex,
                  'data-field': 'title',
                }}
                onChange={(e) => change('title', e.target.value)}
              />
              <Field
                label="Responsible position"
                value={task.owner}
                onChange={(e) => change('owner', e.target.value)}
              >
                {data.actionPositions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </Field>
              <Field
                label="Due date"
                type="date"
                value={task.due}
                onChange={(e) => change('due', e.target.value)}
              />
              <Field label="Status" value={task.status} onChange={(e) => change('status', e.target.value)}>
                {['open', 'in_progress', 'complete', 'blocked', 'cancelled'].map((status) => (
                  <option key={status} value={status}>
                    {actionLabel(status)}
                  </option>
                ))}
              </Field>
              <Action
                data-remove-task={taskIndex}
                onClick={() => onChange({ tasks: entry.tasks.filter((_, i) => i !== taskIndex) })}
              >
                Remove action item
              </Action>
            </Panel>
          );
        })}
        {text('desiredResult', 'Desired result', true)}
        <Field
          label="Priority supports"
          value={supportType}
          inputProps={{ 'data-entry': index, 'data-field': 'supportType' }}
          onChange={(e) => chooseSupport(e.target.value)}
        >
          {supportChoices.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Field>
        {departmentSupport && initiatives.length > 0 && (
          <Field
            label="Filter by initiative"
            value={initiativeFilter}
            onChange={(e) => setInitiativeFilter(e.target.value)}
          >
            <option value="">All initiatives</option>
            {initiatives.map(({ objectiveId, department, objectiveTitle }) => (
              <option key={objectiveId} value={objectiveId}>
                {department} · {objectiveTitle}
              </option>
            ))}
          </Field>
        )}
        {enterprise && (
          <Field
            required
            label="Enterprise priority"
            value={entry.objectiveId || ''}
            inputProps={{ 'data-entry': index, 'data-field': 'objectiveId' }}
            onChange={(e) => onChange({ objectiveId: e.target.value })}
          >
            <option value="">No enterprise priority selected</option>
            {data.objectives.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
            {selectedObjective && !data.objectives.some((o) => o.id === selectedObjective.id) && (
              <option value={selectedObjective.id}>{selectedObjective.title} · Previous priority</option>
            )}
          </Field>
        )}
        {departmentSupport && (
          <Field
            required
            label={`${data.week.slice(0, 4)} department workplan priority`}
            value={entry.departmentPriorityId || ''}
            disabled={disabled}
            inputProps={{ 'data-entry': index, 'data-field': 'departmentPriorityId' }}
            onChange={(event) => {
              const departmentPriorityId = event.target.value;
              const tactic = tactics.get(departmentPriorityId);
              onChange({
                departmentPriorityId,
                milestoneQuarter: '',
                ...(tactic && {
                  kpiIds: [...new Set([...chosenKpis, ...(tactic.metricIds || [])])],
                  projectReference: tactic.content.projectContext || '',
                }),
              });
            }}
            SelectProps={{
              native: false,
              displayEmpty: true,
              sx: {
                '& .MuiSelect-select.MuiSelect-select': {
                  whiteSpace: 'normal',
                  overflowWrap: 'anywhere',
                  textOverflow: 'clip',
                },
              },
              MenuProps: {
                PaperProps: {
                  sx: {
                    maxWidth: { xs: 'calc(100% - 32px)', sm: 640 },
                    '& .MuiMenuItem-root': { whiteSpace: 'normal', overflowWrap: 'anywhere', py: 1 },
                    '& .MuiListSubheader-root': {
                      color: 'var(--hdc-indigo)',
                      fontFamily: 'var(--hdc-heading-font)',
                      fontWeight: 700,
                      whiteSpace: 'normal',
                      overflowWrap: 'anywhere',
                      lineHeight: 1.5,
                      py: 1,
                    },
                  },
                },
              },
            }}
          >
            <MenuItem value="">No department workplan priority selected</MenuItem>
            {rows.flatMap((row, index) => {
              const startDepartment = index === 0 || rows[index - 1].department !== row.department;
              const option = (
                <MenuItem key={row.id} value={row.id}>
                  {row.title}
                  {row.active === false ? ' (retired)' : ''}
                </MenuItem>
              );
              if (!startDepartment) return [option];
              return [
                <ListSubheader key={'department-' + row.id}>{row.department || 'Unassigned'}</ListSubheader>,
                option,
              ];
            })}
          </Field>
        )}
        {departmentSupport && planned && (
          <div className="weekly-workplan-context">
            <strong>{planned.objectiveTitle || 'Objective not supplied'}</strong>
            <p>{planned.title}</p>
            <p>
              Owner: {planned.content.ownerText || 'Not supplied'}
              {planned.content.collaboratorText ? ' · Support: ' + planned.content.collaboratorText : ''}
            </p>
            {planned.kpis.map((k) => (
              <p key={k.id}>
                {k.sourceLabel}: {k.annualGoalText}
              </p>
            ))}
            <Field
              label="Quarterly milestone (optional)"
              value={entry.milestoneQuarter || ''}
              onChange={(e) => onChange({ milestoneQuarter: e.target.value })}
            >
              <option value="">Choose a milestone</option>
              {Object.entries(planned.content.milestones)
                .filter(([, text]) => text.trim())
                .map(([q]) => (
                  <option key={q}>{q}</option>
                ))}
            </Field>
            {entry.milestoneQuarter && <p>{planned.content.milestones[entry.milestoneQuarter]}</p>}
            <details>
              <summary>Quarterly milestones</summary>
              {Object.entries(planned.content.milestones).map(([q, text]) => (
                <p key={q}>
                  <strong>{q}</strong>
                  <br />
                  {text || 'No milestone supplied.'}
                </p>
              ))}
            </details>
          </div>
        )}
        {text('projectReference', 'Project or workplan reference (optional)')}
        {text('due', 'Due date', false, 'date')}
        <Field label="Progress" value={entry.status} onChange={(e) => onChange({ status: e.target.value })}>
          {[
            ['good', 'On track'],
            ['watch', 'Watch'],
            ['risk', 'Off track'],
          ].map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Field>
        {text('support', 'Support or risk', true)}
        <fieldset>
          <legend>KPIs affected by this priority{supportType === 'neither' ? ' (optional)' : ''}</legend>
          {kpis.length > 10 && (
            <Field
              label="Find affected KPIs"
              type="search"
              value={kpiSearch}
              onChange={(event) => setKpiSearch(event.target.value)}
            />
          )}
          <div className={kpis.length > 10 ? 'weekly-kpi-options' : undefined}>
            {visibleKpis.map((kpi) => (
              <Check
                key={kpi.id}
                label={kpi.name + ' · ' + kpi.scope}
                checked={chosenKpis.includes(kpi.id)}
                onChange={(checked) =>
                  onChange({
                    kpiIds: checked ? [...chosenKpis, kpi.id] : chosenKpis.filter((id) => id !== kpi.id),
                  })
                }
              />
            ))}
          </div>
          {!kpis.length ? (
            <p>No KPIs planned for this year. Ask an administrator to connect KPIs to annual objectives.</p>
          ) : (
            !visibleKpis.length && <p>No KPIs match that search.</p>
          )}
        </fieldset>
      </div>
    </section>
  );
}
function Board({ data, search, setSearch, department, setDepartment, onProgress, readOnly }) {
  const docs = data.records.map((r) => r.submitted).filter(Boolean),
    entries = docs.flatMap((s) => s.entries || []),
    tasks = entries.flatMap((e) => e.tasks || []);
  const rows = data.people
    .filter((p) => !department || (p.department || 'No department assigned') === department)
    .map((p) => ({ p, r: data.records.find((r) => r.userId === p.id) }))
    .filter(({ p, r }) =>
      `${p.title} ${p.department || ''} ${JSON.stringify(r?.submitted || {})} ${(r?.submitted?.entries || []).flatMap((e) => (e.kpiIds || []).map((id) => data.kpis?.find((k) => k.id === id)?.name || '')).join(' ')}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    )
    .sort(
      (a, b) => Number(!!b.r?.submitted) - Number(!!a.r?.submitted) || a.p.title.localeCompare(b.p.title),
    );
  return (
    <section className="weekly-board" aria-label="Everyone’s priorities">
      <div className="board-summary">
        <div>
          <strong>{entries.length}</strong>
          <span>Priorities</span>
        </div>
        <div>
          <strong>
            {docs.length}
            <small> / {data.people.length}</small>
          </strong>
          <span>Submissions</span>
        </div>
        <div>
          <strong>
            {tasks.filter((t) => t.status === 'complete').length}
            <small> / {tasks.length}</small>
          </strong>
          <span>Actions completed</span>
        </div>
      </div>
      <div className="board-filterbar">
        <Field
          id="weekly-search"
          label="Find a priority, person or KPI"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Field
          id="weekly-department"
          label="Department"
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
        >
          <option value="">All departments</option>
          {[...new Set(data.people.map((p) => p.department || 'No department assigned'))].sort().map((d) => (
            <option key={d}>{d}</option>
          ))}
        </Field>
      </div>
      <div className="rollup-list" id="weekly-board-cards">
        {rows.map(({ p, r }) => {
          const submitted = r?.submitted,
            work = submitted?.entries || [];
          return (
            <article className="rollup-card" key={p.id}>
              <header className="rollup-head">
                <div className="rollup-owner">
                  {p.department && <p className="weekly-eyebrow">{p.department}</p>}
                  <h3>{p.title}</h3>
                </div>
                <span className={`submission-tag ${submitted ? 'submitted' : 'waiting'}`}>
                  {r?.exempt
                    ? 'Exempt'
                    : submitted
                      ? submitted.capacity === 'capacity' && !work.length
                        ? 'No enterprise capacity'
                        : 'Submitted'
                      : r?.expected
                        ? 'Not submitted'
                        : 'No priorities yet'}
                </span>
              </header>
              {submitted?.note && <p className="rollup-context">{submitted.note}</p>}
              {work.map((e, i) => (
                <section className="rollup-entry" key={e.id || i}>
                  <div className="priority-heading">
                    <span className="priority-number">{i + 1}</span>
                    <h4>{e.title || 'Untitled priority'}</h4>
                    <Status value={e.status} />
                  </div>
                  {e.desiredResult && <p className="priority-result">{e.desiredResult}</p>}
                  <PriorityAlignment entry={e} data={data} />
                  <div className="priority-meta">
                    <span>Due {e.due || 'Not set'}</span>
                    <span>
                      {(e.tasks || []).filter((t) => t.status === 'complete').length} /{' '}
                      {(e.tasks || []).length} action items complete
                    </span>
                  </div>
                  {e.projectReference && <p>Project or workplan: {e.projectReference}</p>}
                  {e.departmentPriorityId &&
                    data.workplanContext?.tactics?.find((t) => t.id === e.departmentPriorityId)
                      ?.objectiveTitle && (
                      <p>
                        Initiative:{' '}
                        {
                          data.workplanContext.tactics.find((t) => t.id === e.departmentPriorityId)
                            .objectiveTitle
                        }
                        {e.milestoneQuarter ? ' · ' + e.milestoneQuarter : ''}
                      </p>
                    )}
                  {!!e.tasks?.length && (
                    <details>
                      <summary>View action items</summary>
                      <ul>
                        {e.tasks.map((t, j) => (
                          <li key={t.id || j}>
                            <strong>{t.title}</strong>
                            <p>
                              {data.actionPositions.find((p) => p.id === t.owner)?.title || t.owner} · Due{' '}
                              {t.due} · {actionLabel(t.status)}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {p.canEdit && !readOnly && e.kpiIds?.length > 0 && (
                    <Action onClick={() => onProgress(p, e)}>Record KPI progress</Action>
                  )}
                  {e.support && (
                    <p className="priority-support">
                      <strong>Support needed</strong> {e.support}
                    </p>
                  )}
                </section>
              ))}
              {(r?.lastAt || r?.firstAt) && (
                <footer className="rollup-footer">
                  {r.lastAt ? 'Updated ' + instant(r.lastAt) : 'Submitted ' + instant(r.firstAt)}
                </footer>
              )}
            </article>
          );
        })}
        {!rows.length && <Notice>No matching priorities. Try another department or search term.</Notice>}
      </div>
    </section>
  );
}

function PriorityAlignment({ entry, data }) {
  const objective = [...data.objectives, ...(data.objectiveHistory || [])].find(
    (o) => o.id === entry.objectiveId,
  );
  const work = data.departmentalObjectives?.find((o) => o.id === entry.departmentPriorityId);
  return (
    <>
      {supportTypeFor(entry) === 'neither' && (
        <p className="priority-alignment">
          <span>Independent priority</span>
        </p>
      )}
      {entry.objectiveId && (
        <p className="priority-alignment">
          <span>Enterprise</span>
          {objective?.title || 'Enterprise priority'}
        </p>
      )}
      {entry.departmentPriorityId && (
        <p className="priority-alignment">
          <span>Department</span>
          {work ? `${work.department} · ${work.title}` : 'Department workplan priority'}
        </p>
      )}
    </>
  );
}

function PriorityModalForm({ data, position, onSaved, adminCorrection = false, correctionReason = '' }) {
  const { store } = useWorkspace(),
    operation = useOperation({ target: '#weekly-priority-modal' });
  const [reason, setReason] = useState(correctionReason);
  const [dirty, setDirty] = useState(false);
  const [entry, setEntry] = useState(() => ({
    id: crypto.randomUUID(),
    title: '',
    desiredResult: '',
    supportType: 'neither',
    commitmentType: 'department',
    objectiveId: '',
    departmentPriorityId: '',
    projectReference: '',
    due: addDays(data.week, 4),
    status: 'good',
    support: '',
    kpiIds: [],
    tasks: [],
  }));
  useUnsaved(dirty, operation.busy);
  const save = (event) => {
    event.preventDefault();
    const document = { capacity: entry.objectiveId ? 'enterprise' : 'capacity', note: '', entries: [entry] };
    const problem = weeklySubmissionProblem(
      document,
      Array.isArray(data.kpis),
      data.workplanContext?.tactics || [],
    );
    if (problem) {
      operation.reject(problem);
      return;
    }
    if (adminCorrection && !reason.trim()) {
      operation.reject('Enter a reason for the admin correction.');
      return;
    }
    operation.run(
      async () => {
        // Appending is safe against another editor: the server merges into the current
        // report under its row lock. Never send a stale copy of the existing priorities.
        const latest = await store.weekly(data.week),
          record = latest.records.find((r) => (r.userId || r.positionId) === position.id);
        if (adminCorrection) {
          if (!record?.submitted) throw new Error('The report changed. Close this dialog and refresh.');
          if (record.submittedRevision != null && record.revision !== record.submittedRevision)
            throw new Error(
              'This report has unpublished edits. Close this dialog and use Edit submitted priorities to review them.',
            );
          const corrected = { ...record.submitted, entries: [...record.submitted.entries, entry] };
          corrected.capacity = corrected.entries.some((e) => e.objectiveId) ? 'enterprise' : 'capacity';
          await store.correctWeekly({
            userId: position.id,
            week: data.week,
            expectedRevision: record.revision,
            action: 'save',
            draft: corrected,
            correctionReason: reason,
          });
        } else
          await store.saveWeekly(
            {
              userId: position.id,
              week: data.week,
              expectedRevision: record?.revision,
              action: 'append',
              entry,
            },
            true,
          );
        setDirty(false);
        await onSaved();
      },
      adminCorrection ? 'Admin correction saved. No submission credit awarded.' : 'Priority added.',
      { focus: false, pending: 'Adding priority…' },
    );
  };
  return (
    <form id="weekly-priority-modal" onSubmit={save}>
      <Notice error={operation.failed}>{operation.message}</Notice>
      <fieldset className="workspace-fieldset" disabled={operation.busy}>
        {adminCorrection && (
          <>
            <p>Admin correction · no submission credit.</p>
            <Field
              label="Correction reason"
              name="modalCorrectionReason"
              required
              inputProps={{ maxLength: 1000 }}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setDirty(true);
              }}
            />
          </>
        )}
        <PriorityEditor
          entry={entry}
          index={0}
          data={data}
          disabled={operation.busy}
          onChange={(change) => {
            setDirty(true);
            setEntry((e) => ({ ...e, ...change, commitmentType: typeOf({ ...e, ...change }) }));
          }}
        />
      </fieldset>
      <div className="weekly-modal-actions">
        <Action
          disabled={operation.busy}
          onClick={() => document.querySelector('[aria-label="Close editor"]')?.click()}
        >
          Cancel
        </Action>
        <Action primary type="submit" disabled={operation.busy}>
          {operation.busy ? 'Adding…' : 'Add priority'}
        </Action>
      </div>
    </form>
  );
}
