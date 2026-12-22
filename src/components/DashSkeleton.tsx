/** Dashboard motion (TC-084 step 2): placeholders shown while a dashboard page's data loads. */
export function DashSkeleton() {
  return (
    <div className="skeleton-page" data-testid="skeleton" role="status" aria-label="Loading">
      <div className="skeleton skeleton-title" />
      <div className="skeleton skeleton-line" />
      <div className="skeleton skeleton-line short" />
      <div className="skeleton-rows">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="skeleton skeleton-row" />
        ))}
      </div>
    </div>
  );
}
