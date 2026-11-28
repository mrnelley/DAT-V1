// Schedule focus after React has rendered the refreshed form and enabled its fields.
export function focusContent(target, { firstField = false } = {}) {
  const schedule = window.requestAnimationFrame || (callback => window.setTimeout(callback, 0));
  schedule(() => {
    const root = typeof target === 'string' ? document.querySelector(target) : target;
    if (!root?.isConnected) return;
    // A nested KPI form must not jump to the top of the entire weekly workspace.
    let focus = firstField && root.querySelector('input:not([type="hidden"]):not([type="file"]):not(:disabled), select:not(:disabled), textarea:not(:disabled)');
    focus ||= root.querySelector('h1, h2, h3') || root;
    const details = focus.closest('details');
    if (details) details.open = true;
    if (!focus.matches('input,select,textarea,button,a,[tabindex]')) focus.setAttribute('tabindex', '-1');
    focus.focus({ preventScroll: true });
    root.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  });
}

export function formDestination(selector) {
  const form = (selector && document.querySelector(selector)) || document.activeElement?.closest('form');
  // Editors can close or remount after saving. Keep a stable section to return to.
  return { form, selector: selector || (form?.id ? `#${form.id}` : null), section: form?.closest('[id^="admin-panel-"]') };
}

export function focusSavedForm(destination) {
  const root = (destination.selector && document.querySelector(destination.selector)) || (destination.form?.isConnected ? destination.form : destination.section);
  if (root) focusContent(root, { firstField: root.matches('form') });
}
