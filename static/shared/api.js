// Shared bridge helpers for all three Decision Ledger views.
// Every call goes through the backend resolver (src/index.js) via invoke().
import { invoke, view } from '@forge/bridge';

// The product context of the current view: for Jira it carries
// extension.issue / extension.project, for Confluence extension.content.
export async function getContext() {
  return view.getContext();
}

export const listDecisions = (args) => invoke('listDecisions', args);
export const getDecision = (id, projectKey) => invoke('getDecision', { id, projectKey });
export const createDecision = (decision) => invoke('createDecision', { decision });
export const updateDecision = (id, patch, projectKey) =>
  invoke('updateDecision', { id, patch, projectKey });
export const deleteDecision = (id, projectKey) => invoke('deleteDecision', { id, projectKey });
export const searchDecisions = (args) => invoke('searchDecisions', args);
export const listStaleDecisions = (args) => invoke('listStaleDecisions', args);
export const getMacroConfig = (contentId) => invoke('getMacroConfig', { contentId });
export const setMacroConfig = (contentId, projectKey) =>
  invoke('setMacroConfig', { contentId, projectKey });

// "2026-11-20T10:00:00.000Z" -> "20 Nov 2026"
export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
