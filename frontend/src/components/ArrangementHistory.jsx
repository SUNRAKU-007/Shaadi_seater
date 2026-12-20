import React from 'react';
import { formatMode, formatScorePercent, formatTimestamp } from '../seatingUtils.js';

export default function ArrangementHistory({ history }) {
  const items = Array.isArray(history) ? history : [];

  return (
    <section className="card" aria-labelledby="history-heading">
      <div className="card-header">
        <h3 id="history-heading" className="card-title">
          Arrangement History ({items.length})
        </h3>
        <span className="helper-text">Summary of past runs</span>
      </div>

      {items.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No optimization history yet.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Version</th>
                <th>Created</th>
                <th>Mode</th>
                <th>Satisfaction</th>
                <th>Seated</th>
                <th>Unseated</th>
                <th>Violations</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.version}>
                  <td>
                    <strong>v{item.version}</strong>
                  </td>
                  <td>{formatTimestamp(item.created_at)}</td>
                  <td>{formatMode(item.mode)}</td>
                  <td>{formatScorePercent(item.score)}%</td>
                  <td>{item.seated_count ?? '—'}</td>
                  <td>{item.unseated_count ?? '—'}</td>
                  <td>{item.violation_count ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
