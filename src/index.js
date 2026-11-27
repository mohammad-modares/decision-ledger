// Decision Ledger — backend: resolver + scheduled stale-review trigger.
// Data model: decisions live in a Jira project property (`decision-ledger`),
// one JSON array per project, read/written through the Jira REST API as the
// app. That single store is shared by the Jira panel, the Confluence macro,
// the project page, the Rovo action and the scheduled trigger.
//
// WHY NOT FORGE STORAGE: Forge Storage (KVS) is scoped PER INSTALLATION.
// The Jira install and the Confluence install of this app on one site each
// have their own store — a decision recorded in the Jira panel was invisible
// to the Confluence macro (found live on the demo site, 27 Nov 2026).
// Macro *configuration* (which project a macro shows) stays in KVS: it is
// Confluence-only by nature and never needs to cross products.
//
// A decision records WHAT was decided, WHY (options considered), WHO and
// WHEN, and which Jira issues / Confluence pages it is linked to.

const Resolver = require('@forge/resolver').default;
const api = require('@forge/api');
// @forge/api requires product-REST URLs wrapped in the `route` template tag
// (plain strings are rejected at runtime with "You must create your route
// using the 'route' export from '@forge/api'"). Found live 27 Nov 2026:
// v3.0.0 broke every surface because all reads went through requestJira
// with plain strings.
const { route } = require('@forge/api');
// Key-value storage lives in @forge/kvs now (@forge/api 8.x no longer
// exports `storage`); kvs.get/set/delete match the classic storage API.
// Only the macro configuration uses it (see above).
const { kvs } = require('@forge/kvs');

// A decision is "stale" when it is older than this and linked work is open.
const STALE_AFTER_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// One Jira project property holds that project's whole ledger.
const PROPERTY_KEY = 'decision-ledger';
// Jira entity-property values cap out near 32 KB; refuse clearly before
// silently truncating. (A project would need ~40+ long decisions to hit it.)
const MAX_PROPERTY_CHARS = 30000;

const resolver = new Resolver();

// --- Jira project-property store -------------------------------------------

async function readProjectDecisions(projectKey) {
  const key = (projectKey || '').trim().toUpperCase();
  if (!key) return [];
  const res = await api.asApp().requestJira(route`/rest/api/3/project/${key}/properties/${PROPERTY_KEY}`);
  if (res.status === 404) return []; // no ledger yet for this project
  if (!res.ok) throw new Error(`Could not read decisions for ${key} (Jira ${res.status})`);
  const body = await res.json();
  return Array.isArray(body && body.value) ? body.value : [];
}

async function writeProjectDecisions(projectKey, decisions) {
  const key = (projectKey || '').trim().toUpperCase();
  const payload = JSON.stringify(decisions);
  if (payload.length > MAX_PROPERTY_CHARS) {
    throw new Error(
      `The ledger for project ${key} is full (Jira project properties hold ~32 KB). ` +
        `Delete or revisit old decisions before recording more.`,
    );
  }
  const res = await api.asApp().requestJira(route`/rest/api/3/project/${key}/properties/${PROPERTY_KEY}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
  });
  if (!res.ok) throw new Error(`Could not save decisions for ${key} (Jira ${res.status})`);
}

async function listProjectKeys() {
  const res = await api.asApp().requestJira(route`/rest/api/3/project/search?maxResults=100`);
  if (!res.ok) throw new Error(`Could not list Jira projects (Jira ${res.status})`);
  const body = await res.json();
  return (body.values || []).map((p) => p.key).filter(Boolean);
}

function sortNewest(decisions) {
  return [...decisions].sort((a, b) => new Date(b.decidedAt) - new Date(a.decidedAt));
}

// Every decision in one project, or across all projects when no key given.
async function listAllDecisions(projectKey) {
  if (projectKey) return sortNewest(await readProjectDecisions(projectKey));
  const keys = await listProjectKeys();
  const perProject = await Promise.all(keys.map((k) => readProjectDecisions(k).catch(() => [])));
  return sortNewest(perProject.flat());
}

// Which project holds a decision id (used when the caller does not pass a
// project key — e.g. the Rovo action). Scans project properties.
async function findDecisionProject(id) {
  const keys = await listProjectKeys();
  for (const key of keys) {
    const rows = await readProjectDecisions(key).catch(() => []);
    if (rows.some((d) => d.id === id)) return key;
  }
  return '';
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
  const projectKey = ((payload && payload.projectKey) || '').trim().toUpperCase() || '';
  const { issueKey } = payload || {};
  const all = await listAllDecisions(projectKey);
  return all.filter((d) => {
    if (projectKey && d.projectKey !== projectKey) return false;
    if (issueKey && !(d.linkedIssues || []).includes(issueKey)) return false;
    return true;
  });
});

// Fetch a single decision by id.
resolver.define('getDecision', async ({ payload }) => {
  const key = payload.projectKey || (await findDecisionProject(payload.id));
  if (!key) throw new Error(`Decision not found: ${payload.id}`);
  const rows = await readProjectDecisions(key);
  const record = rows.find((d) => d.id === payload.id);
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
    projectKey: input.projectKey.trim().toUpperCase(),
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
  const rows = await readProjectDecisions(record.projectKey);
  rows.push(record);
  await writeProjectDecisions(record.projectKey, rows);
  return record;
});

// Update a decision's editable fields. decidedAt / id cannot change.
resolver.define('updateDecision', async ({ payload }) => {
  const key = payload.projectKey || (await findDecisionProject(payload.id));
  if (!key) throw new Error(`Decision not found: ${payload.id}`);
  const rows = await readProjectDecisions(key);
  const record = rows.find((d) => d.id === payload.id);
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
  await writeProjectDecisions(key, rows);
  return record;
});

// Delete a decision from its project's ledger.
resolver.define('deleteDecision', async ({ payload }) => {
  const key = payload.projectKey || (await findDecisionProject(payload.id));
  if (!key) throw new Error(`Decision not found: ${payload.id}`);
  const rows = await readProjectDecisions(key);
  await writeProjectDecisions(
    key,
    rows.filter((d) => d.id !== payload.id),
  );
  return { deleted: payload.id };
});

// Full-text search over title + context, within one project.
resolver.define('searchDecisions', async ({ payload }) => {
  const query = ((payload && payload.query) || '').trim().toLowerCase();
  const projectKey = ((payload && payload.projectKey) || '').trim().toUpperCase() || '';
  const all = await listAllDecisions(projectKey);
  return all.filter((d) => {
    if (projectKey && d.projectKey !== projectKey) return false;
    if (!query) return true;
    const haystack = `${d.title} ${d.context} ${d.optionsConsidered}`.toLowerCase();
    return haystack.includes(query);
  });
});

// --- Confluence macro configuration --------------------------------------

// A macro instance lives on one Confluence page; it needs to know which
// Jira project its table shows. The project key is stored per page, keyed
// by the Confluence content id the macro is embedded in. This is
// Confluence-only state, so Forge Storage (per-installation) is the right
// place for it — unlike the decisions themselves.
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
  const projectKey = ((payload && payload.projectKey) || '').trim().toUpperCase() || '';
  const all = await listAllDecisions(projectKey);
  const aged = all.filter(
    (d) =>
      (!projectKey || d.projectKey === projectKey) &&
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
          .requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`);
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
// deletes or rewrites decision content. One project failing to read does
// not stop the others; without Jira access it skips quietly.
async function staleReview() {
  const cutoff = Date.now() - STALE_AFTER_DAYS * MS_PER_DAY;
  let keys;
  try {
    keys = await listProjectKeys();
  } catch (e) {
    console.log(`Decision Ledger stale review: no Jira access (${e.message}); skipping.`);
    return { flagged: 0, skipped: true };
  }
  let flagged = 0;
  for (const key of keys) {
    let rows;
    try {
      rows = await readProjectDecisions(key);
    } catch (e) {
      console.log(`Decision Ledger stale review: could not read ${key} (${e.message}); skipping.`);
      continue;
    }
    let changed = false;
    for (const d of rows) {
      if (d.status !== 'active') continue;
      if (new Date(d.decidedAt).getTime() >= cutoff) continue;
      d.status = 'stale';
      d.updatedAt = new Date().toISOString();
      flagged += 1;
      changed = true;
    }
    if (changed) {
      try {
        await writeProjectDecisions(key, rows);
      } catch (e) {
        console.log(`Decision Ledger stale review: could not save ${key} (${e.message}).`);
      }
    }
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
    const projectKey = ((payload && payload.projectKey) || '').trim().toUpperCase() || '';
    if (!query && !projectKey) {
      return { error: 'Give me a search query or a Jira project key to look in.' };
    }
    const all = await listAllDecisions(projectKey);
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
