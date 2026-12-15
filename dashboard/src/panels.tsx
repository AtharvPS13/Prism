export function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <section className="panel" style={style}>{children}</section>;
}

export function CardHeader({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="panel-heading">
      <div>
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
      {right}
    </div>
  );
}

export function Metric({ label, value, detail, color, progress }: {
  label: string; value: string | number; detail: string; color?: string; progress?: number;
}) {
  return (
    <div className="metric">
      <h2>{label}</h2>
      <p className="metric-value" style={{ color }}>{value}</p>
      <p className="metric-detail">{detail}</p>
      {progress !== undefined && (
        <div className="meter" aria-hidden="true">
          <span style={{ width: `${Math.min(1, Math.max(0, progress)) * 100}%`, background: color }} />
        </div>
      )}
    </div>
  );
}
