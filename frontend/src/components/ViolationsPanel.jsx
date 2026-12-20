import React from 'react';
import { VIOLATION_LABELS, describeViolationSummary } from '../seatingUtils.js';

export default function ViolationsPanel({ violations, guestMap, tableMap }) {
  const list = Array.isArray(violations) ? violations : [];

  const grouped = new Map();
  for (const v of list) {
    const type = v.type || 'other';
    if (!grouped.has(type)) {
      grouped.set(type, []);
    }
    grouped.get(type).push(v);
  }

  return (
    <section className="card" aria-labelledby="violations-heading">
      <h3 id="violations-heading" className="card-title" style={{ marginBottom: '10px' }}>
        Violations ({list.length})
      </h3>

      {list.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          No violations in the current arrangement.
        </p>
      ) : (
        Array.from(grouped.entries()).map(([type, items]) => (
          <div key={type} className="violation-group">
            <div className="violation-group-header">
              <span className={`vbadge vbadge-${type}`}>
                {VIOLATION_LABELS[type] || type} ({items.length})
              </span>
            </div>
            <ul className="violation-list">
              {items.map((item, idx) => (
                <li key={idx}>
                  {describeViolationSummary(item, guestMap, tableMap)}
                  {item.reason ? <span className="muted"> — {item.reason}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
