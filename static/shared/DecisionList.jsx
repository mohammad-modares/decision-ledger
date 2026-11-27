// DecisionList — the shared table of decisions.
// Props: decisions (array), onEdit, onDelete, onMarkRevisited (callbacks),
// showProject (bool — show the project column, used by the macro view).
import React from 'react';
import { formatDate } from './api.js';

const STATUS_LABELS = { active: 'Active', stale: 'Needs review', revisited: 'Revisited' };

export default function DecisionList({ decisions, onEdit, onDelete, onMarkRevisited, showProject }) {
  if (!decisions || decisions.length === 0) {
    return <p className="dl-empty">No decisions recorded yet.</p>;
  }
  return (
    <table className="dl-table">
      <thead>
        <tr>
          <th>Decision</th>
          {showProject && <th>Project</th>}
          <th>Decided by</th>
          <th>Date</th>
          <th>Status</th>
          <th>Linked issues</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {decisions.map((d) => (
          <tr key={d.id} className={d.status === 'stale' ? 'dl-row-stale' : ''}>
            <td>
              <div className="dl-title">{d.title}</div>
              {d.context && <div className="dl-context">{d.context}</div>}
              {d.optionsConsidered && (
                <div className="dl-options">Options considered: {d.optionsConsidered}</div>
              )}
            </td>
            {showProject && <td>{d.projectKey}</td>}
            <td>{d.decidedBy}</td>
            <td>{formatDate(d.decidedAt)}</td>
            <td>
              <span className={`dl-badge dl-badge-${d.status}`}>{STATUS_LABELS[d.status] || d.status}</span>
            </td>
            <td>{(d.linkedIssues || []).join(', ') || '—'}</td>
            <td className="dl-actions">
              {d.status === 'stale' && onMarkRevisited && (
                <button className="dl-btn dl-btn-small" onClick={() => onMarkRevisited(d)}>
                  Mark revisited
                </button>
              )}
              {onEdit && (
                <button className="dl-btn dl-btn-small" onClick={() => onEdit(d)}>
                  Edit
                </button>
              )}
              {onDelete && (
                <button className="dl-btn dl-btn-small dl-btn-danger" onClick={() => onDelete(d)}>
                  Delete
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
