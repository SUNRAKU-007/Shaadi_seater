import React from 'react';
import {
  VIOLATION_LABELS,
  formatMode,
  formatScorePercent,
  formatTimestamp,
} from '../seatingUtils.js';

export default function SeatingSummary({ arrangement }) {
  const assignments = arrangement.assignments || {};
  const seatedCount = Object.keys(assignments).length;
  const unseatedCount = Array.isArray(arrangement.unseated) ? arrangement.unseated.length : 0;
  const violations = Array.isArray(arrangement.violations) ? arrangement.violations : [];
  const scorePct = formatScorePercent(arrangement.score);

  const countsByType = {};
  for (const v of violations) {
    const t = v.type || 'other';
    countsByType[t] = (countsByType[t] || 0) + 1;
  }
  const violationTypes = Object.keys(countsByType);

  return (
    <section className="summary-grid" aria-label="Seating arrangement summary">
      <div className="summary-card">
        <div className="summary-label">Version</div>
        <div className="summary-value">v{arrangement.version ?? '—'}</div>
        <div className="summary-sub">
          {formatMode(arrangement.mode)} &middot; {formatTimestamp(arrangement.created_at)}
        </div>
      </div>

      <div className="summary-card">
        <div className="summary-label">Guest Satisfaction</div>
        <div className="summary-value">{scorePct}%</div>
        <div className="summary-sub">{scorePct}% of guests fully satisfied</div>
      </div>

      <div className="summary-card">
        <div className="summary-label">Seated / Unseated</div>
        <div className="summary-value">
          {seatedCount} / {unseatedCount}
        </div>
        <div className="summary-sub">
          {seatedCount} seated, {unseatedCount} unseated
        </div>
      </div>

      <div className="summary-card">
        <div className="summary-label">Violations ({violations.length})</div>
        {violationTypes.length === 0 ? (
          <div className="summary-sub" style={{ color: 'var(--success-text)', fontWeight: 600 }}>
            None — all constraints satisfied
          </div>
        ) : (
          <div className="chips" style={{ marginTop: '4px' }}>
            {violationTypes.map((type) => (
              <span key={type} className={`vbadge vbadge-${type}`}>
                {VIOLATION_LABELS[type] || type}: {countsByType[type]}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
