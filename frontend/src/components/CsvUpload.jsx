import React, { useRef, useState } from 'react';
import { uploadGuestsCsv } from '../api.js';
import { bulkSaveGuestMeta } from '../utils/liveOverlayStore.js';
import ErrorBanner from './ErrorBanner.jsx';

const CSV_TEMPLATE = [
  'guest_id,name,household_id,needs_warm,needs_wheelchair_space,away_from_draught,age_group,rsvp_status,side,relation,is_vip',
  'g_asha,Asha Sharma,hh_sharma,true,false,true,senior,confirmed,bride,Parents,true',
  ',Rohan Verma,hh_verma,false,false,false,adult,pending,groom,Cousins,false',
].join('\n');

const OVERLAY_COLUMNS = new Set(['side', 'relation', 'is_vip']);

function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function normalizeSide(raw) {
  const v = (raw || '').trim().toLowerCase();
  if (v === 'bride' || v.includes('bride')) return 'bride';
  if (v === 'groom' || v.includes('groom')) return 'groom';
  if (v === 'mutual' || v === 'both') return 'mutual';
  return '';
}

function parseBool(raw) {
  const v = (raw || '').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

async function prepareCsvForUpload(file) {
  const text = await file.text();
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) {
    return { uploadFile: file, metaById: {}, metaByName: {} };
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const lowerHeaders = headers.map((h) => h.toLowerCase());
  const hasOverlayCols = lowerHeaders.some((h) => OVERLAY_COLUMNS.has(h));
  if (!hasOverlayCols) {
    return { uploadFile: file, metaById: {}, metaByName: {} };
  }

  const keepIndices = [];
  const colIdx = {};
  lowerHeaders.forEach((h, idx) => {
    colIdx[h] = idx;
    if (!OVERLAY_COLUMNS.has(h)) keepIndices.push(idx);
  });

  const metaById = {};
  const metaByName = {};
  const cleanedLines = [keepIndices.map((i) => escapeCsvCell(headers[i])).join(',')];

  for (let r = 1; r < lines.length; r += 1) {
    const row = parseCsvLine(lines[r]);
    cleanedLines.push(keepIndices.map((i) => escapeCsvCell(row[i] ?? '')).join(','));

    const side = colIdx.side !== undefined ? normalizeSide(row[colIdx.side]) : '';
    const relation = colIdx.relation !== undefined ? (row[colIdx.relation] || '').trim() : '';
    const isVip = colIdx.is_vip !== undefined ? parseBool(row[colIdx.is_vip]) : false;

    if (side || relation || isVip) {
      const meta = {};
      if (side) meta.side = side;
      if (relation) meta.relation = relation;
      if (isVip) {
        meta.isVip = true;
        meta.mustSitWarmVip = true;
        meta.warmthPriority = 5;
      }
      const gid = colIdx.guest_id !== undefined ? (row[colIdx.guest_id] || '').trim() : '';
      const name = colIdx.name !== undefined ? (row[colIdx.name] || '').trim().toLowerCase() : '';
      if (gid) metaById[gid] = meta;
      if (name) metaByName[name] = meta;
    }
  }

  const cleanedBlob = new Blob([cleanedLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const uploadFile = new File([cleanedBlob], file.name || 'guests.csv', { type: 'text/csv' });
  return { uploadFile, metaById, metaByName };
}

export default function CsvUpload({ eventId, onUploaded }) {
  const fileInputRef = useRef(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [rowErrors, setRowErrors] = useState([]);
  const [result, setResult] = useState(null);

  function handleDownloadTemplate() {
    const blob = new Blob([CSV_TEMPLATE], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'guests-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function handleUpload(e) {
    e.preventDefault();
    if (!selectedFile) {
      setError('Please choose a CSV file to upload.');
      return;
    }

    setUploading(true);
    setError('');
    setRowErrors([]);
    setResult(null);

    try {
      const { uploadFile, metaById, metaByName } = await prepareCsvForUpload(selectedFile);
      const data = await uploadGuestsCsv(eventId, uploadFile);

      // Persist optional side/relation/is_vip columns in local overlay for uploaded guests
      if (Array.isArray(data?.guests) && data.guests.length > 0) {
        const entries = {};
        for (const g of data.guests) {
          const match =
            metaById[g.guest_id] || metaByName[(g.name || '').trim().toLowerCase()];
          if (match) {
            entries[g.guest_id] = match;
          }
        }
        if (Object.keys(entries).length > 0) {
          bulkSaveGuestMeta(eventId, entries);
        }
      }

      setResult(data);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      if (onUploaded) {
        onUploaded();
      }
    } catch (err) {
      if (err.status === 422 && err.code === 'CSV_VALIDATION_FAILED') {
        setError(err.message || 'CSV validation failed. Fix the highlighted rows and try again.');
        setRowErrors(Array.isArray(err.details?.row_errors) ? err.details.row_errors : []);
      } else {
        setError(err.message || 'Failed to upload CSV.');
      }
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="card" aria-labelledby="csv-upload-heading">
      <div className="card-header">
        <h3 id="csv-upload-heading" className="card-title">
          Import Guests from CSV
        </h3>
        <button type="button" className="btn btn-sm" onClick={handleDownloadTemplate}>
          Download CSV template
        </button>
      </div>

      <ErrorBanner message={error} onDismiss={() => { setError(''); setRowErrors([]); }} />

      {result && (
        <div className="banner banner-success" role="status">
          <div>
            <strong>
              Uploaded {result.uploaded_count ?? 0} guest{result.uploaded_count === 1 ? '' : 's'}.
            </strong>{' '}
            {result.message || ''}
            {Array.isArray(result.warnings) && result.warnings.length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: '18px' }}>
                {result.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            )}
          </div>
          <button
            type="button"
            className="banner-close"
            onClick={() => setResult(null)}
            aria-label="Dismiss upload summary"
          >
            &times;
          </button>
        </div>
      )}

      <form onSubmit={handleUpload} className="form-actions">
        <label htmlFor="guest-csv-file" className="helper-text">
          CSV file (only <code>name</code> is required; optional <code>side</code>,{' '}
          <code>relation</code>, <code>is_vip</code> supported):
        </label>
        <input
          ref={fileInputRef}
          id="guest-csv-file"
          type="file"
          accept=".csv,text/csv"
          onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
        />
        <button type="submit" className="btn btn-primary btn-sm" disabled={uploading || !selectedFile}>
          {uploading ? 'Uploading...' : 'Upload CSV'}
        </button>
      </form>

      {rowErrors.length > 0 && (
        <div className="table-wrap" style={{ marginTop: '12px' }}>
          <table className="data-table" aria-label="CSV validation errors">
            <thead>
              <tr>
                <th>Row</th>
                <th>Field</th>
                <th>Error</th>
              </tr>
            </thead>
            <tbody>
              {rowErrors.map((errItem, idx) => (
                <tr key={idx}>
                  <td>{errItem.row}</td>
                  <td className="mono">{errItem.field || '—'}</td>
                  <td>{errItem.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
