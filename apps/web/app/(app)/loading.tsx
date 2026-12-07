export default function Loading() {
  return (
    <div className="page narrow" aria-busy="true" aria-live="polite">
      <div className="page-head">
        <div className="page-head-copy">
          <div className="skeleton skeleton-line" style={{ width: 72 }} />
          <div className="skeleton skeleton-line" style={{ width: 280, height: 26 }} />
        </div>
      </div>
      <div className="repo-grid" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div className="skeleton skeleton-card" key={i} />
        ))}
      </div>
      <p className="sr-only">正在加载…</p>
    </div>
  )
}
