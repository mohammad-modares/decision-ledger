// Decision Ledger — Jira project page (Custom UI).
// The full ledger for one project: every decision, search, and a
// "needs review" section for decisions older than 90 days whose linked
// work is still open.
import React, { useEffect, useState } from 'react';
import {
  getContext, listDecisions, createDecision, updateDecision, deleteDecision,
  searchDecisions, listStaleDecisions,
} from '../../shared/api.js';
import DecisionList from '../../shared/DecisionList.jsx';
import DecisionForm from '../../shared/DecisionForm.jsx';

export default function App() {
  const [projectKey, setProjectKey] = useState('');
  const [decisions, setDecisions] = useState([]);
  const [stale, setStale] = useState([]);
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
      setStale(await listStaleDecisions({ projectKey: pk }));
    } catch (e) {
      setError(`Could not load decisions: ${e.message}`);
    }
  }

  useEffect(() => {
    getContext()
      .then((ctx) => {
        const ext = (ctx && ctx.extension) || {};
        const pk = (ext.project && ext.project.key) || ext.projectKey || '';
        setProjectKey(pk);
        return load(pk, '');
      })
      .catch((e) => setError(`Could not read the project context: ${e.message}`))
      .finally(() => setLoading(false));
  }, []);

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

  return (
    <div className="dl-app">
      <h2>Decision Ledger — {projectKey}</h2>
      <p className="dl-sub">
        Every decision in this project, with the reasoning behind it. Decisions older than
        90 days with linked work still open are flagged for review.
      </p>
      {error && <p className="dl-error">{error}</p>}

      {stale.length > 0 && (
        <div className="dl-section">
          <h3>Needs review ({stale.length})</h3>
          <p className="dl-sub">
            These decisions are over 90 days old and their linked issues are still open.
            Revisit them — or mark them revisited.
          </p>
          <DecisionList decisions={stale} onMarkRevisited={handleMarkRevisited} />
        </div>
      )}

      <h3>All decisions</h3>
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
        showProject={false}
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
