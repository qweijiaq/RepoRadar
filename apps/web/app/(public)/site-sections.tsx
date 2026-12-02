import { ITERATIONS } from './site-content'

export function IterationTimeline() {
  return (
    <ol className="lp-timeline">
      {ITERATIONS.map((item) => (
        <li className={item.upcoming ? 'upcoming' : undefined} key={`${item.date}-${item.tag}`}>
          <span className="lp-timeline-marker" aria-hidden="true" />
          <div className="lp-timeline-meta">
            <span className="lp-timeline-date">{item.date}</span>
            <span className="lp-timeline-tag">{item.tag}</span>
            {item.upcoming ? <span className="lp-timeline-next">规划中</span> : null}
          </div>
          <div className="lp-timeline-body">
            <h3>{item.title}</h3>
            <p>{item.body}</p>
            <ul>
              {item.items.map((entry) => (
                <li key={entry}>{entry}</li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ol>
  )
}
