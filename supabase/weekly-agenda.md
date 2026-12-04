# Weekly meeting agenda

The Agenda tab is nested inside Weekly. It opens to the Monday of the current week in America/New_York; the weekly tracker retains its next-week planning default. Agenda navigation has a separate week selector.

The four-person rotation is anchored to December 7, 2026: Kim, Meg, Sam, Tammie, then repeat. Admin can override one week's facilitator; the next-week preview respects that week's override without shifting the rotation.

## Persistence and permissions

`20261204_weekly_agenda.sql` adds private, RLS-protected meeting agendas, meeting actions, and meeting ratings. Authenticated RPCs enforce weekly access. Notes, event/PTO tables and facilitator overrides are Admin-only, with revision checks and audit history. Past/future agendas are viewable and their notes can be prepared by Admin.

Agenda action creation/editing is restricted on the server to Admin and the current Eastern week. Submitted priority tasks are read directly from weekly reports with their latest action-progress overlay. Editing one updates its original report and records an audited revision; it preserves submission timestamps, points, other actions, and unrelated unpublished draft changes. A conflicting unpublished edit to that same task blocks the agenda save. New meeting actions are stored separately and shown alongside that week's submitted priority tasks. They do not create artificial weekly submissions.

Quarterly priorities reuse `Quarterly` and `MustGetDones` with a table presentation. Their original update APIs and permissions remain in force. Agenda rendering adds no duplicate quarterly records.

Each participant with weekly write access can submit one rating per current week. Resubmission replaces that rating. The UI exposes only aggregates and the current person's rating, refreshes every 15 seconds while visible, and shows average, response count and distribution. Anonymous/direct table writes and read-only delegated writes are denied.

## Release and validation

Backend applied to linked development project `vbkjyiurvcnwnjxqvajr` on December 4, 2026. Ship the matching Vite frontend through the existing dev branch deployment pipeline.

- Full application gate: `npm run check`.
- Focused UI/date tests: `node --test test/weekly-agenda.test.mjs`.
- Rollback database acceptance: `supabase db query --linked --file supabase/tests/weekly_agenda.sql`.
- Schema release: `supabase/releases/20261204_weekly_agenda.sql` (apply once).

Acceptance covers anchored rotation, week overrides, persistence/retry, stale edits, source task synchronization, unpublished-draft preservation/conflicts, no scoring/timestamp changes, current-week guards, vote uniqueness/range, authorization and delegated read-only access. Desktop/tablet/mobile visual checks use isolated sample data; no sample meeting content is seeded into the hosted app.
