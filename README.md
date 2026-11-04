# Compass

Private application. Internal use only.

## Active application

`index.html` loads `src/main.jsx`, which mounts the React application in
`src/workspace/WorkspaceApp.jsx`. Material UI and React are bundled by Vite;
there are no runtime UI CDN requests. Screen bundles load when opened.

All active screens are React components in `src/workspace/`: scorecards and
supporting records, weekly accountability, metric entry, Learn, profile and
working dashboard, and every Admin section. Components receive the existing
Supabase client through `WorkspaceContext`. Authentication, database RPCs,
server-side permissions, revision checks, and scoring remain in their existing
service/model modules. The older prototype in `src/App.jsx` is not an entry
point and is not included in the production build.

`src/theme/options.js` supplies the shared MUI theme. The interface uses the
application tokens and local fonts in `public/compass/brand.css`, plus approved
assets from `src/theme/brandAssets.js`. Keep the proprietary brand guide outside
this repository.

## Development and verification

- `npm run dev` starts the Vite development server.
- `npm run check` runs lint, React UI and domain tests, authentication lifecycle
  checks, and the production build.
- `npm run test:weekly-hosted`, `npm run test:scorecards`, and `npm run test:admin`
  exercise the active React screens with isolated service fixtures.
- `test/react-workspace-helpers.mjs` mounts the real components and dispatches
  normal browser events. No production test login or fixture route is exposed.

Navigation guards prevent discarding unsaved forms and block navigation during
writes. Request generations discard responses from a superseded screen, week,
or identity. Weekly refresh preserves unsaved edits and their original revision.
A successful weekly save followed by a failed refresh blocks further writes
until a fresh revision is loaded. Auth token refresh does not remount an editor.

## Release

Deploy the Vite `dist/` output through the existing hosting pipeline. No database
migration, data reset, authentication setting, or user invitation is required.
The retirement worker in `public/sw.js` removes only the old
`hdc-compass-shell-*` caches and unregisters itself; the application updates an
existing registration to prevent the old cache-first shell from persisting.

Before production rollout, smoke-test Microsoft sign-in, a restricted position,
weekly draft and submission, metric correction, and view-as/return-to-Admin in
an authorized test account. Production deployment is a separate action.
