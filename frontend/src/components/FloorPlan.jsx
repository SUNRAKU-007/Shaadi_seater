import React from 'react';
import TableCard from './TableCard.jsx';

export default function FloorPlan({ tables, assignments, guestMap, guestViolationMap }) {
  const guestsByTable = new Map();
  for (const [guestId, tableId] of Object.entries(assignments || {})) {
    if (!guestsByTable.has(tableId)) {
      guestsByTable.set(tableId, []);
    }
    guestsByTable.get(tableId).push(guestId);
  }

  const allTables = [...tables];
  const knownIds = new Set(tables.map((t) => t.table_id));
  for (const tableId of guestsByTable.keys()) {
    if (!knownIds.has(tableId)) {
      allTables.push({
        table_id: tableId,
        name: tableId,
        capacity: 0,
        is_warm: false,
        near_draught: false,
        wheelchair_slots: 0,
      });
    }
  }

  if (allTables.length === 0) {
    return (
      <section className="card">
        <div className="empty-state">
          <p>No tables found for this event.</p>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="floor-plan-heading">
      <h3 id="floor-plan-heading" className="card-title" style={{ marginBottom: '10px' }}>
        Floor Plan
      </h3>
      <div className="floor-plan-grid">
        {allTables.map((table) => (
          <TableCard
            key={table.table_id}
            table={table}
            guestIds={guestsByTable.get(table.table_id) || []}
            guestMap={guestMap}
            guestViolationMap={guestViolationMap}
          />
        ))}
      </div>
    </section>
  );
}
