export default function MetricLabel({ label, info }: { label: string; info: string }) {
  return <span className="metric-label">{label}<details className="metric-help metric-help-inline"><summary aria-label={`Información: ${label}`} title={`Información: ${label}`}>ⓘ</summary><div><b>{label}</b><p>{info}</p></div></details></span>;
}
