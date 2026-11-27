// DecisionForm — create / edit form for one decision.
// Props: initial (decision object or null), projectKey, defaultLinkedIssue,
// onSubmit (receives the decision fields), onCancel.
import React, { useState } from 'react';

export default function DecisionForm({ initial, projectKey, defaultLinkedIssue, onSubmit, onCancel }) {
  const [title, setTitle] = useState((initial && initial.title) || '');
  const [context, setContext] = useState((initial && initial.context) || '');
  const [optionsConsidered, setOptionsConsidered] = useState((initial && initial.optionsConsidered) || '');
  const [decidedBy, setDecidedBy] = useState((initial && initial.decidedBy) || '');
  const [decidedAt, setDecidedAt] = useState(
    initial && initial.decidedAt ? initial.decidedAt.slice(0, 10) : new Date().toISOString().slice(0, 10),
  );
  const [linkedIssues, setLinkedIssues] = useState(
    initial ? (initial.linkedIssues || []).join(', ') : defaultLinkedIssue || '',
  );
  const [linkedPages, setLinkedPages] = useState(
    initial ? (initial.linkedPages || []).join(', ') : '',
  );
  const [error, setError] = useState('');

  function splitList(text) {
    return text
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (!title.trim()) {
      setError('A title is required — what was decided?');
      return;
    }
    onSubmit({
      title: title.trim(),
      context: context.trim(),
      optionsConsidered: optionsConsidered.trim(),
      decidedBy: decidedBy.trim(),
      decidedAt: decidedAt ? new Date(decidedAt).toISOString() : undefined,
      linkedIssues: splitList(linkedIssues),
      linkedPages: splitList(linkedPages),
      projectKey,
    });
  }

  return (
    <form className="dl-form" onSubmit={handleSubmit}>
      <label>
        What was decided? *
        <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Migrate the billing service to the new provider" />
      </label>
      <label>
        Why — context and reasoning
        <textarea value={context} onChange={(e) => setContext(e.target.value)} rows={3} placeholder="The background, the problem, and why this was the right call." />
      </label>
      <label>
        Options considered
        <textarea value={optionsConsidered} onChange={(e) => setOptionsConsidered(e.target.value)} rows={2} placeholder="What else was on the table, and why it was not chosen." />
      </label>
      <div className="dl-form-row">
        <label>
          Decided by
          <input type="text" value={decidedBy} onChange={(e) => setDecidedBy(e.target.value)} placeholder="Name" />
        </label>
        <label>
          Date
          <input type="date" value={decidedAt} onChange={(e) => setDecidedAt(e.target.value)} />
        </label>
      </div>
      <div className="dl-form-row">
        <label>
          Linked Jira issues (comma-separated keys)
          <input type="text" value={linkedIssues} onChange={(e) => setLinkedIssues(e.target.value)} placeholder="e.g. PROJ-123, PROJ-124" />
        </label>
        <label>
          Linked Confluence pages (comma-separated)
          <input type="text" value={linkedPages} onChange={(e) => setLinkedPages(e.target.value)} placeholder="e.g. Architecture notes" />
        </label>
      </div>
      {error && <p className="dl-error">{error}</p>}
      <div className="dl-form-actions">
        <button type="submit" className="dl-btn dl-btn-primary">
          {initial ? 'Save changes' : 'Record decision'}
        </button>
        <button type="button" className="dl-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
