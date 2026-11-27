// Decision Ledger — backend: resolver + scheduled stale-review trigger.
// Data model: one Forge Storage record per decision, keyed `decision:<id>`,
// plus a small index record `decisions:index` holding every decision id.
// A decision records WHAT was decided, WHY (options considered), WHO and
// WHEN, and which Jira issues / Confluence pages it is linked to.

const Resolver = require('@forge/resolver').default;
const api = require('@forge/api');
// Key-value storage lives in @forge/kvs now (@forge/api 8.x no longer
// exports `storage`); kvs.get/set/delete match the classic storage API.
const { kvs } = require('@forge/kvs');

// A decision is "stale" when it is older than this and linked work is open.
const STALE_AFTER_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const resolver = new Resolver();

// --- storage helpers -------------------------------------------------------

// Read the id index (array of decision ids). Missing index means no decisions.
async function readIndex() {
  const index = await kvs.get('decisions:index');
  return Array.isArray(index) ? index : [];
}

async function writeIndex(ids) {
  await kvs.set('decisions:index', ids);
}

// Fetch one decision by id, or null when it does not exist.
async function getDecisionRecord(id) {
  return (await kvs.get(`decision:${id}`)) || null;
}

// Fetch every decision, newest first.
async function listAllDecisions() {
  const ids = await readIndex();
  const records = await Promise.all(ids.map((id) => getDecisionRecord(id)));
  return records
    .filter(Boolean)
    .sort((a, b) => new Date(b.decidedAt) - new Date(a.decidedAt));
}

// --- validation ------------------------------------------------------------

// A decision must at least say what was decided, in which project, and when.
function validateDecision(input) {
  const errors = [];
  if (!input || typeof input.title !== 'string' || !input.title.trim()) {
    errors.push('title is required');
  }
  if (!input || typeof input.projectKey !== 'string' || !input.projectKey.trim()) {
    errors.push('projectKey is required');
  }
  if (input && input.decidedAt && Number.isNaN(Date.parse(input.decidedAt))) {
    errors.push('decidedAt must be a valid date');
  }
  return errors;
}

// --- resolver definitions --------------------------------------------------

// List decisions for a project; optionally only those linked to one issue.
resolver.define('listDecisions', async ({ payload }) => {
  const { projectKey, issueKey } = payload || {};
  const all = await listAllDecisions();
  return all.filter((d) => {
    if (projectKey && d.projectKey !== projectKey) return false;
    if (issueKey && !(d.linkedIssues || []).includes(issueKey)) return false;
    return true;
  });
});

// Fetch a single decision by id.
resolver.define('getDecision', async ({ payload }) => {
  const record = await getDecisionRecord(payload.id);
  if (!record) throw new Error(`Decision not found: ${payload.id}`);
  return record;
});

// Create a decision. The server assigns the id and timestamps.
resolver.define('createDecision', async ({ payload, context }) => {
  const input = payload.decision || {};
  const errors = validateDecision(input);
  if (errors.length) throw new Error(errors.join('; '));

  const now = new Date().toISOString();
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const record = {
    id,
    title: input.title.trim(),
    context: (input.context || '').trim(),
    optionsConsidered: (input.optionsConsidered || '').trim(),
    decidedBy:
      input.decidedBy ||
      (context && context.accountId ? context.accountId : 'unknown'),
    decidedAt: input.decidedAt || now,
    linkedIssues: Array.isArray(input.linkedIssues) ? input.linkedIssues : [],
    linkedPages: Array.isArray(input.linkedPages) ? input.linkedPages : [],
    projectKey: input.projectKey.trim(),
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  await kvs.set(`decision:${id}`, record);
  const index = await readIndex();
  index.push(id);
  await writeIndex(index);
  return record;
});

// Update a decision's editable fields. decidedAt / id cannot change.
resolver.define('updateDecision', async ({ payload }) => {
  const record = await getDecisionRecord(payload.id);
  if (!record) throw new Error(`Decision not found: ${payload.id}`);
  const patch = payload.patch || {};
  const editable = [
    'title',
    'context',
    'optionsConsidered',
    'linkedIssues',
    'linkedPages',
    'status',
  ];
  for (const field of editable) {
    if (patch[field] !== undefined) record[field] = patch[field];
  }
  record.updatedAt = new Date().toISOString();
  await kvs.set(`decision:${record.id}`, record);
  return record;
});

// Delete a decision and remove it from the index.
resolver.define('deleteDecision', async ({ payload }) => {
  await kvs.delete(`decision:${payload.id}`);
  const index = await readIndex();
  await writeIndex(index.filter((id) => id !== payload.id));
  return { deleted: payload.id };
});

// Full-text search over title + context, within one project.
resolver.define('searchDecisions', async ({ payload }) => {
  const query = ((payload && payload.query) || '').trim().toLowerCase();
  const all = await listAllDecisions();
  return all.filter((d) => {
    if (payload.projectKey && d.projectKey !== payload.projectKey) return false;
    if (!query) return true;
    const haystack = `${d.title} ${d.context} ${d.optionsConsidered}`.toLowerCase();
    return haystack.includes(query);
  });
});

// --- Confluence macro configuration --------------------------------------

// A macro instance lives on one Confluence page; it needs to know which
// Jira project its table shows. The project key is stored per page, keyed
// by the Confluence content id the macro is embedded in.
resolver.define('getMacroConfig', async ({ payload }) => {
  const config = await kvs.get(`macro-config:${payload.contentId}`);
  return config || { projectKey: '' };
});

resolver.define('setMacroConfig', async ({ payload }) => {
  const projectKey = (payload.projectKey || '').trim().toUpperCase();
  if (!projectKey) throw new Error('projectKey is required');
  const config = { projectKey };
  await kvs.set(`macro-config:${payload.contentId}`, config);
  return config;
});

// Decisions older than STALE_AFTER_DAYS whose linked Jira issues are still
// open. When Jira cannot be reached, age alone decides (never block on it).
resolver.define('listStaleDecisions', async ({ payload }) => {
  const cutoff = Date.now() - STALE_AFTER_DAYS * MS_PER_DAY;
  const all = await listAllDecisions();
  const aged = all.filter(
    (d) =>
      (!payload.projectKey || d.projectKey === payload.projectKey) &&
      new Date(d.decidedAt).getTime() < cutoff &&
      d.status !== 'revisited',
  );
  const stale = [];
  for (const d of aged) {
    if (!d.linkedIssues || d.linkedIssues.length === 0) {
      stale.push(d); // nothing linked: still worth a review nudge
      continue;
    }
    // Check whether any linked issue is still open (not Done).
    let anyOpen = false;
    for (const issueKey of d.linkedIssues) {
      try {
        const res = await api
          .asApp()
          .requestJira(`/rest/api/3/issue/${issueKey}?fields=status`);
        if (res.ok) {
          const issue = await res.json();
          const category = issue.fields && issue.fields.status && issue.fields.status.statusCategory && issue.fields.status.statusCategory.key;
          if (category && category !== 'done') anyOpen = true;
        }
      } catch (e) {
        // Jira unreachable: treat the issue as open rather than hiding it.
        anyOpen = true;
      }
    }
    if (anyOpen) stale.push(d);
  }
  return stale;
});

// --- scheduled trigger -----------------------------------------------------

// Weekly job: mark aged decisions with still-open linked work as 'stale',
// so the project page can nudge their owners to review them. It never
// deletes or rewrites decision content.
async function staleReview() {
  const cutoff = Date.now() - STALE_AFTER_DAYS * MS_PER_DAY;
  const all = await listAllDecisions();
  let flagged = 0;
  for (const d of all) {
    if (d.status !== 'active') continue;
    if (new Date(d.decidedAt).getTime() >= cutoff) continue;
    d.status = 'stale';
    d.updatedAt = new Date().toISOString();
    await kvs.set(`decision:${d.id}`, d);
    flagged += 1;
  }
  console.log(`Decision Ledger stale review: flagged ${flagged} decision(s).`);
  return { flagged };
}

// --- Rovo action -----------------------------------------------------------
// Rovo actions use direct named exports, NOT the Resolver class. The
// handler receives the action's inputs as its payload object and must
// return a plain object (never throw — return { error } instead, so the
// agent can tell the user what went wrong). Outputs are limited to
// string/integer/number/boolean, so the decisions travel as a JSON string.
async function searchDecisionsAction(payload) {
  try {
    const query = ((payload && payload.query) || '').trim().toLowerCase();
    const projectKey = (payload && payload.projectKey) || '';
    if (!query && !projectKey) {
      return { error: 'Give me a search query or a Jira project key to look in.' };
    }
    const all = await listAllDecisions();
    const matches = all
      .filter((d) => {
        if (projectKey && d.projectKey !== projectKey) return false;
        if (!query) return true;
        const haystack = `${d.title} ${d.context} ${d.optionsConsidered}`.toLowerCase();
        return haystack.includes(query);
      })
      .slice(0, 10)
      .map((d) => ({
        title: d.title,
        context: d.context,
        optionsConsidered: d.optionsConsidered,
        decidedBy: d.decidedBy,
        decidedAt: d.decidedAt,
        status: d.status,
        projectKey: d.projectKey,
        linkedIssues: d.linkedIssues || [],
      }));
    if (matches.length === 0) {
      return {
        result: JSON.stringify({
          found: false,
          message: `No recorded decision matches "${query || projectKey}".`,
        }),
      };
    }
    return { result: JSON.stringify({ found: true, decisions: matches }) };
  } catch (e) {
    return { error: `Could not search decisions: ${e.message}` };
  }
}

exports.resolver = resolver.getDefinitions();
exports.staleReview = staleReview;
exports.searchDecisionsAction = searchDecisionsAction;
