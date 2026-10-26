/**
 * The whole screen when the database cannot be opened. Every other screen
 * reads stored data, so none is shown: an empty Home would read as "your
 * invoices are gone" when they are not.
 */
export function StorageError({ details }: { details: string }) {
  return (
    <main className="storage-error">
      <h1>Inevoice could not open your data</h1>
      <p>
        Nothing was deleted. Close any other Inevoice tabs and try again. If this keeps
        happening, copy the details below into a bug report.
      </p>
      <pre className="storage-error-details">{details}</pre>
      <button
        type="button"
        className="btn-primary"
        autoFocus
        onClick={() => window.location.reload()}
      >
        Try again
      </button>
    </main>
  );
}
