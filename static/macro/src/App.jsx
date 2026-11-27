// Decision Ledger — Confluence macro (Custom UI).
// Embeds a live table of a Jira project's decisions in a Confluence page.
// The macro instance stores which project it shows (per page, via the
// backend); the first time it is added, it asks for the project key.
import React, { useEffect, useState } from 'react';
import {
  getContext, listDecisions, createDecision, updateDecision, deleteDecision,
  getMacroConfig, setMacroConfig, searchDecisions,
} from '../../shared/api.js';
import DecisionList from '../../shared/DecisionList.jsx';
import DecisionForm from '../../shared/DecisionForm.jsx';

export default function App() {
  const [contentId, setContentId] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [decisions, setDecisions] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);

  async function load(pk, q) {
    try {
      const rows = q
        ? await searchDecisions({ projectKey: pk, query: q })
        : await listDecisions({ projectKey: pk });
      setDecisions(rows);
    } catch (e) {
      setError(`Could not load decisions: ${e.message}`);
    }
  }

  useEffect(() => {
    getContext()
      .then(async (ctx) => {
        const ext = (ctx && ctx.extension) || {};
        const cid = (ext.content && ext.content.id) || ext.contentId || '';
        if (!cid) throw new Error('No Confluence page context — please re-insert the macro.');
        setContentId(cid);
        const config = await getMacroConfig(cid);
        if (config && config.projectKey) {
          setProjectKey(config.projectKey);
          await load(config.projectKey, '');
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  async function handleSetup(e) {
    e.preventDefault();
    const key = setupKey.trim().toUpperCase();
    if (!key) return;
    try {
      await setMacroConfig(contentId, key);
      setProjectKey(key);
      await load(key, '');
    } catch (err) {
      setError(`Could not save the project: ${err.message}`);
    }
  }

  async function handleSubmit(fields) {
    try {
      if (editing) {
        await updateDecision(editing.id, fields, projectKey);
      } else {
        await createDecision(fields);
      }
      setShowForm(false);
      setEditing(null);
      await load(projectKey, query);
    } catch (e) {
      setError(`Could not save the decision: ${e.message}`);
    }
  }

  async function handleDelete(d) {
    if (!window.confirm(`Delete the decision "${d.title}"?`)) return;
    try {
      await deleteDecision(d.id, projectKey);
      await load(projectKey, query);
    } catch (e) {
      setError(`Could not delete the decision: ${e.message}`);
    }
  }

  async function handleMarkRevisited(d) {
    try {
      await updateDecision(d.id, { status: 'revisited' }, projectKey);
      await load(projectKey, query);
    } catch (e) {
      setError(`Could not update the decision: ${e.message}`);
    }
  }

  if (loading) return <div className="dl-loading">Loading decisions…</div>;
  if (error) return <div className="dl-app"><p className="dl-error">{error}</p></div>;

  // First run on this page: ask which Jira project this macro shows.
  if (!projectKey) {
    return (
      <div className="dl-app">
        <h2>Decision Ledger</h2>
        <p className="dl-sub">Which Jira project should this table show decisions for?</p>
        <form className="dl-form" onSubmit={handleSetup}>
          <label>
            Jira project key
            <input
              type="text"
              value={setupKey}
              onChange={(e) => setSetupKey(e.target.value)}
              placeholder="e.g. PROJ"
            />
          </label>
          <div className="dl-form-actions">
            <button type="submit" className="dl-btn dl-btn-primary">Show decisions</button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="dl-app">
      <h2>Decision Ledger — {projectKey}</h2>
      <p className="dl-sub">Live decisions from {projectKey}, recorded in Jira.</p>
      <div className="dl-toolbar">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') load(projectKey, query); }}
          placeholder="Search decisions…"
        />
        <button className="dl-btn" onClick={() => load(projectKey, query)}>Search</button>
        <button className="dl-btn" onClick={() => { setQuery(''); load(projectKey, ''); }}>Clear</button>
      </div>
      <DecisionList
        decisions={decisions}
        onEdit={(d) => { setEditing(d); setShowForm(true); }}
        onDelete={handleDelete}
        onMarkRevisited={handleMarkRevisited}
      />
      {!showForm && (
        <button className="dl-btn dl-btn-primary" onClick={() => { setEditing(null); setShowForm(true); }}>
          Record a decision
        </button>
      )}
      {showForm && (
        <DecisionForm
          initial={editing}
          projectKey={projectKey}
          onSubmit={handleSubmit}
          onCancel={() => { setShowForm(false); setEditing(null); }}
        />
      )}
    </div>
  );
}
