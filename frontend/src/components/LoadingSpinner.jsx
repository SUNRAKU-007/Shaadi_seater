import React from 'react';

export default function LoadingSpinner({ label = 'Loading...' }) {
  return (
    <div className="loading-bar" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
