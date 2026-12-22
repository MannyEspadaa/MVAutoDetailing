export function FormMessages({ ok, message, error }: { ok?: boolean; message?: string; error?: string }) {
  return (
    <>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {ok && message && (
        <div className="form-ok" role="status">
          {message}
        </div>
      )}
    </>
  );
}
