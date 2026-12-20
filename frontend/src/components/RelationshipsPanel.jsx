import React, { useMemo, useState } from 'react';
import { RELATION_TAGS, SIDES } from '../data/mockWeddingData.js';
import { RULE_TYPES } from '../utils/seatingSolver.js';
import RuleBuilder from './RuleBuilder.jsx';

export default function RelationshipsPanel({
  tables,
  guests,
  evaluation,
  onUpdateGuest,
  onAddRule,
  onUpdateRule,
  onDeleteRule,
  onAutoArrange,
  onOpenOverview,
}) {
  const [activeSide, setActiveSide] = useState('all');
  const [relationFilter, setRelationFilter] = useState('all');
  const [search, setSearch] = useState('');

  const { kpis, ruleResults, tableMetrics } = evaluation;
  const guestMap = useMemo(() => new Map(guests.map((g) => [g.id, g])), [guests]);
  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);

  const sideCounts = useMemo(
    () => ({
      all: guests.length,
      bride: guests.filter((g) => g.side === 'bride').length,
      groom: guests.filter((g) => g.side === 'groom').length,
      mutual: guests.filter((g) => g.side === 'mutual').length,
    }),
    [guests]
  );

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return guests
      .filter((g) => {
        if (activeSide !== 'all' && g.side !== activeSide) return false;
        if (relationFilter !== 'all' && g.relation !== relationFilter) return false;
        if (
          q &&
          !(
            g.name.toLowerCase().includes(q) ||
            (g.relation || '').toLowerCase().includes(q) ||
            (g.household || '').toLowerCase().includes(q)
          )
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (Boolean(b.mustSitWarmVip) !== Boolean(a.mustSitWarmVip)) {
          return b.mustSitWarmVip ? 1 : -1;
        }
        return (b.warmthPriority || 0) - (a.warmthPriority || 0);
      });
  }, [guests, activeSide, relationFilter, search]);

  const vipPriorityCount = guests.filter((g) => g.mustSitWarmVip).length;

  return (
    <div className="relationships-panel">
      {/* Top Action Header */}
      <div className="section-header">
        <div>
          <h2 className="section-title">Relationships, VIP Warmth &amp; Seating Rules</h2>
          <p className="muted" style={{ margin: '2px 0 0' }}>
            {vipPriorityCount} guests prioritized for the Warm Family VIP Table &middot;{' '}
            {kpis.rulesSatisfiedCount} of {kpis.totalRules} rules satisfied
          </p>
        </div>

        <div className="form-actions">
          <button type="button" className="btn" onClick={onOpenOverview}>
            View Floor Plan
          </button>
          <button type="button" className="btn btn-primary" onClick={onAutoArrange}>
            ✦ Auto-Arrange Seats
          </button>
        </div>
      </div>

      {/* Table Warmth / Comfort Score Overview */}
      <section className="card" aria-labelledby="warmth-overview-heading">
        <div className="card-header">
          <h3 id="warmth-overview-heading" className="card-title">
            Table Warmth &amp; Comfort Scores
          </h3>
          <span className="helper-text">
            Based on shared family ties, parents together at VIP table, and rule harmony
          </span>
        </div>

        <div className="warmth-grid">
          {tables.map((t) => {
            const m = tableMetrics.get(t.id);
            const score = m?.warmthScore ?? 0;
            const tone = score >= 85 ? 'high' : score >= 65 ? 'mid' : 'low';
            return (
              <div key={t.id} className={`warmth-card${t.isVip ? ' is-vip-table' : ''}`}>
                <div className="warmth-card-top">
                  <div className="warmth-card-title">
                    <strong>{t.name}</strong>
                    {t.isVip && <span className="vip-pill">★ VIP</span>}
                  </div>
                  <span className={`warmth-pill warmth-${tone}`}>♥ {score}%</span>
                </div>
                <div className="warmth-bar-track" aria-hidden="true">
                  <div className={`warmth-bar-fill fill-${tone}`} style={{ width: `${score}%` }} />
                </div>
                <div className="warmth-card-meta">
                  <span className="category-pill">{m?.category || t.category}</span>
                  <span className="occupancy-pill">
                    {m?.occupancy ?? 0} / {t.capacity} seated
                  </span>
                </div>
                {m?.conflictCount > 0 && (
                  <div className="warmth-card-conflict">
                    ⚠ {m.conflictCount} conflict{m.conflictCount === 1 ? '' : 's'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Rule Builder */}
      <RuleBuilder guests={guests} onAddRule={onAddRule} />

      {/* Active Rules List */}
      <section className="card" aria-labelledby="active-rules-heading">
        <div className="card-header">
          <h3 id="active-rules-heading" className="card-title">
            Active Seating Rules ({ruleResults.length})
          </h3>
          <span className="helper-text">
            Live validation updates automatically as you move guests or auto-arrange
          </span>
        </div>

        {ruleResults.length === 0 ? (
          <div className="empty-state">
            <p>No rules added yet. Use the form above to add seating constraints.</p>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Rule Type</th>
                  <th>Guests</th>
                  <th>Note</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {ruleResults.map(({ rule, status, message }) => (
                  <tr key={rule.id}>
                    <td>
                      <select
                        aria-label="Rule type"
                        className="select select-compact"
                        value={rule.type}
                        onChange={(e) => onUpdateRule(rule.id, { type: e.target.value })}
                      >
                        {Object.entries(RULE_TYPES).map(([key, cfg]) => (
                          <option key={key} value={key}>
                            {cfg.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <div className="chips">
                        {(rule.guestIds || []).map((gid) => {
                          const g = guestMap.get(gid);
                          return (
                            <span key={gid} className={`side-tag side-${g?.side || 'mutual'}`}>
                              {g?.name || gid}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td>{rule.note || <span className="muted">—</span>}</td>
                    <td>
                      <span className={`rule-status-badge status-${status}`}>
                        {status === 'satisfied'
                          ? '✓ Satisfied'
                          : status === 'violated'
                            ? '⚠ Violated'
                            : '• Pending'}
                      </span>
                      {message && <div className="helper-text">{message}</div>}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onDeleteRule(rule.id)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Side & Relation Hierarchy + Warm Family Table Priority */}
      <section className="card" aria-labelledby="family-hierarchy-heading">
        <div className="card-header">
          <div>
            <h3 id="family-hierarchy-heading" className="card-title">
              Side &amp; Relation Hierarchy ({filteredGuests.length} guests)
            </h3>
            <span className="helper-text">
              Toggle &ldquo;Warm Family VIP&rdquo; to keep Bride &amp; Groom parents and key
              relatives together at the stage-front VIP table
            </span>
          </div>
        </div>

        <div className="hierarchy-filters">
          <div className="segmented" role="group" aria-label="Filter by side">
            <button
              type="button"
              className={`seg-btn${activeSide === 'all' ? ' active' : ''}`}
              onClick={() => setActiveSide('all')}
            >
              All ({sideCounts.all})
            </button>
            <button
              type="button"
              className={`seg-btn${activeSide === 'bride' ? ' active' : ''}`}
              onClick={() => setActiveSide('bride')}
            >
              Bride&apos;s Side ({sideCounts.bride})
            </button>
            <button
              type="button"
              className={`seg-btn${activeSide === 'groom' ? ' active' : ''}`}
              onClick={() => setActiveSide('groom')}
            >
              Groom&apos;s Side ({sideCounts.groom})
            </button>
            <button
              type="button"
              className={`seg-btn${activeSide === 'mutual' ? ' active' : ''}`}
              onClick={() => setActiveSide('mutual')}
            >
              Mutual ({sideCounts.mutual})
            </button>
          </div>

          <select
            className="select"
            style={{ maxWidth: '190px' }}
            aria-label="Filter by relation tag"
            value={relationFilter}
            onChange={(e) => setRelationFilter(e.target.value)}
          >
            <option value="all">All Relations</option>
            {RELATION_TAGS.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>

          <input
            type="search"
            className="input"
            style={{ maxWidth: '240px' }}
            placeholder="Search guest or household..."
            aria-label="Search guests in hierarchy"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Guest</th>
                <th>Side</th>
                <th>Relation Tag</th>
                <th>Current Table</th>
                <th>Warm Family VIP</th>
                <th>Priority</th>
              </tr>
            </thead>
            <tbody>
              {filteredGuests.map((g) => {
                const tbl = g.tableId ? tableMap.get(g.tableId) : null;
                return (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.name}</strong>
                      <div className="helper-text">{g.household}</div>
                    </td>
                    <td>
                      <select
                        aria-label={`Side for ${g.name}`}
                        className="select select-compact"
                        value={g.side}
                        onChange={(e) => onUpdateGuest(g.id, { side: e.target.value })}
                      >
                        {Object.entries(SIDES).map(([key, info]) => (
                          <option key={key} value={key}>
                            {info.short}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <select
                        aria-label={`Relation tag for ${g.name}`}
                        className="select select-compact"
                        value={g.relation}
                        onChange={(e) => onUpdateGuest(g.id, { relation: e.target.value })}
                      >
                        {RELATION_TAGS.map((tag) => (
                          <option key={tag} value={tag}>
                            {tag}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {tbl ? (
                        <span className={tbl.isVip ? 'vip-pill' : 'category-pill'}>
                          {tbl.name}
                        </span>
                      ) : (
                        <span className="muted">Unassigned</span>
                      )}
                    </td>
                    <td>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={Boolean(g.mustSitWarmVip)}
                          onChange={(e) =>
                            onUpdateGuest(g.id, {
                              mustSitWarmVip: e.target.checked,
                              isVip: e.target.checked ? true : g.isVip,
                            })
                          }
                        />
                        Must Sit Together
                      </label>
                    </td>
                    <td>
                      <select
                        aria-label={`Warmth priority for ${g.name}`}
                        className="select select-compact"
                        value={g.warmthPriority || 3}
                        onChange={(e) =>
                          onUpdateGuest(g.id, { warmthPriority: Number(e.target.value) })
                        }
                      >
                        <option value={5}>5 · Highest</option>
                        <option value={4}>4 · High</option>
                        <option value={3}>3 · Normal</option>
                        <option value={2}>2 · Standard</option>
                        <option value={1}>1 · Flexible</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
