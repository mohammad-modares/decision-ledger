// Decision Ledger — Jira issue panel (Custom UI).
// Shows the decisions linked to the current issue and lets the team
// record a new one without leaving the issue view.
import React, { useEffect, useState } from 'react';
import { getContext, listDecisions, createDecision, updateDecision, deleteDecision } from '../../shared/api.js';
import DecisionList from '../../shared/DecisionList.jsx';
import DecisionForm from '../../shared/DecisionForm.jsx';

export default function App() {
  const [issueKey, setIssueKey] = useState('');
  const [projectKey, setProjectKey] = useState('');
  const [decisions, setDecisions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);

  async function load(pk, ik) {
    try {
      const rows = await listDecisions({ projectKey: pk, issueKey: ik });
      setDecisions(rows);
    } catch (e) {
      setError(`Could not load decisions: ${e.message}`);
    }
  }

  useEffect(() => {
    getContext()
      .then((ctx) => {
        const ext = (ctx && ctx.extension) || {};
        const ik = (ext.issue && ext.issue.key) || ext.issueKey || '';
        const pk = (ext.project && ext.project.key) || ext.projectKey || '';
        setIssueKey(ik);
        setProjectKey(pk);
        return load(pk, ik);
      })
      .catch((e) => setError(`Could not read the issue context: ${e.message}`))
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
      await load(projectKey, issueKey);
    } catch (e) {
      setError(`Could not save the decision: ${e.message}`);
    }
  }

  async function handleDelete(d) {
    if (!window.confirm(`Delete the decision "${d.title}"?`)) return;
    try {
      await deleteDecision(d.id, projectKey);
      await load(projectKey, issueKey);
    } catch (e) {
      setError(`Could not delete the decision: ${e.message}`);
    }
  }

  async function handleMarkRevisited(d) {
    try {
      await updateDecision(d.id, { status: 'revisited' }, projectKey);
      await load(projectKey, issueKey);
    } catch (e) {
      setError(`Could not update the decision: ${e.message}`);
    }
  }

  if (loading) return <div className="dl-loading">Loading decisions…</div>;

  return (
    <div className="dl-app">
      <h2>Decision Ledger</h2>
      <p className="dl-sub">
        Decisions linked to {issueKey || 'this issue'} — the why behind the work.
      </p>
      {error && <p className="dl-error">{error}</p>}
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
          defaultLinkedIssue={issueKey}
          onSubmit={handleSubmit}
          onCancel={() => { setShowForm(false); setEditing(null); }}
        />
      )}
    </div>
  );
}
