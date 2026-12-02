export default function Loading() {
  return (
    <div className="page narrow" aria-busy="true" aria-live="polite">
      <p className="eyebrow">加载中</p>
      <p className="muted">正在加载…</p>
    </div>
  )
}
