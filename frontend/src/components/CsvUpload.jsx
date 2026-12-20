import React, { useRef, useState } from 'react';
import { uploadGuestsCsv } from '../api.js';
import ErrorBanner from './ErrorBanner.jsx';

const CSV_TEMPLATE = [
  'guest_id,name,household_id,needs_warm,needs_wheelchair_space,away_from_draught,age_group,rsvp_status',
  'g_asha,Asha Sharma,hh_sharma,true,false,true,senior,confirmed',
  ',Rohan Verma,hh_verma,false,false,false,adult,pending',
].join('\n');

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
      const data = await uploadGuestsCsv(eventId, selectedFile);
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
          CSV file (only <code>name</code> column is required):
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
