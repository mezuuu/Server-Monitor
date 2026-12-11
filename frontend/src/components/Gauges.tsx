interface RingGaugeProps {
  title: string;
  valueText: string;
  unit: string;
  subText: string;
  pct: number;
  color: string;
}

export function RingGauge({ title, valueText, unit, subText, pct, color }: RingGaugeProps) {
  const clamped = Math.min(100, Math.max(0, Number.isFinite(pct) ? pct : 0));
  const r = 42;
  const cx = 56;
  const cy = 56;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <article className="nd-card nd-gauge-card">
      <h3 className="nd-card-title">{title}</h3>
      <div className="nd-ring-wrap">
        <svg viewBox="0 0 112 112" className="nd-ring-svg" aria-hidden="true">
          <circle cx={cx} cy={cy} r={r} className="nd-track" strokeWidth="6" fill="none" />
          <circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={color}
            strokeWidth="6"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${cx} ${cy})`}
          />
        </svg>
        <div className="nd-ring-center">
          <span className="nd-ring-value">{valueText}</span>
          <span className="nd-ring-unit">{unit}</span>
        </div>
      </div>
      <p className="nd-card-foot">{subText}</p>
    </article>
  );
}

interface SemiGaugeProps {
  title: string;
  value: number;
  max: number;
  valueText: string;
  unit: string;
  subText: string;
  color: string;
}

export function SemiGauge({ title, value, max, valueText, unit, subText, color }: SemiGaugeProps) {
  const safeMax = max > 0 ? max : 100;
  const ratio = Math.min(1, Math.max(0, (Number.isFinite(value) ? value : 0) / safeMax));

  // 240-degree sweep from 150deg to 390deg (bottom-left to bottom-right)
  const cx = 90;
  const cy = 86;
  const r = 64;
  const startAngle = 150;
  const sweep = 240;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const pt = (deg: number) => ({
    x: cx + r * Math.cos(toRad(deg)),
    y: cy + r * Math.sin(toRad(deg)),
  });

  const arcPath = (fromDeg: number, toDeg: number) => {
    const start = pt(fromDeg);
    const end = pt(toDeg);
    const largeArc = toDeg - fromDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const endValDeg = startAngle + sweep * Math.max(0.005, ratio);
  const needleAngle = startAngle + sweep * ratio;
  const needleLen = 50;
  const tipX = cx + needleLen * Math.cos(toRad(needleAngle));
  const tipY = cy + needleLen * Math.sin(toRad(needleAngle));

  return (
    <article className="nd-card nd-semi-card">
      <h3 className="nd-card-title">{title}</h3>
      <div className="nd-semi-wrap">
        <svg viewBox="0 0 180 144" className="nd-semi-svg" aria-hidden="true">
          <path d={arcPath(startAngle, startAngle + sweep)} className="nd-track" strokeWidth="18" fill="none" strokeLinecap="butt" />
          <path d={arcPath(startAngle, endValDeg)} stroke={color} strokeWidth="18" fill="none" strokeLinecap="butt" />
          <line x1={cx} y1={cy} x2={tipX} y2={tipY} className="nd-needle" strokeWidth="3.5" strokeLinecap="round" />
          <circle cx={cx} cy={cy} r="5.5" className="nd-needle-hub" />
        </svg>
        <div className="nd-semi-overlay">
          <span className="nd-semi-value">{valueText}</span>
          <span className="nd-semi-unit">{unit}</span>
        </div>
        <div className="nd-semi-scale">
          <span>0</span>
          <span>{safeMax}</span>
        </div>
      </div>
      <p className="nd-card-foot">{subText}</p>
    </article>
  );
}

interface WaveSparkCardProps {
  title: string;
  valueText: string;
  unit: string;
  points: number[];
  color?: string;
}

export function WaveSparkCard({
  title,
  valueText,
  unit,
  points,
  color = "#3b82f6",
}: WaveSparkCardProps) {
  const w = 180;
  const h = 92;
  const padY = 8;

  const series = points.length >= 2 ? points : [points[0] ?? 0, points[0] ?? 0];
  const minVal = Math.min(...series);
  const maxVal = Math.max(...series);
  const span = maxVal - minVal || 1;

  const coords = series.map((v, idx) => {
    const x = (idx / (series.length - 1)) * w;
    const norm = (v - minVal) / span;
    const y = h - padY - norm * (h - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePoints = coords.join(" ");
  const areaPoints = `0,${h} ${linePoints} ${w},${h}`;

  return (
    <article className="nd-card nd-wave-card">
      <h3 className="nd-card-title">{title}</h3>
      <div className="nd-wave-wrap">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="nd-wave-svg" aria-hidden="true">
          <polygon points={areaPoints} fill={color} fillOpacity="0.14" />
          <polyline points={linePoints} fill="none" stroke={color} strokeWidth="1.75" />
        </svg>
        <div className="nd-wave-overlay">
          <span className="nd-wave-value">{valueText}</span>
          <span className="nd-wave-unit">{unit}</span>
        </div>
      </div>
    </article>
  );
}

interface TopBarRow {
  label: string;
  value: number;
  displayValue: string;
  color: string;
}

interface TopBarsCardProps {
  title: string;
  valueHeader: string;
  rows: TopBarRow[];
  emptyText: string;
}

export function TopBarsCard({ title, valueHeader, rows, emptyText }: TopBarsCardProps) {
  const maxVal = Math.max(...rows.map((r) => r.value), 1);

  return (
    <article className="nd-card nd-bars-card">
      <h3 className="nd-card-title">{title}</h3>
      {rows.length === 0 ? (
        <div className="nd-empty-mini">{emptyText}</div>
      ) : (
        <div className="nd-bars-table">
          <div className="nd-bars-head">
            <span>Dimension</span>
            <span>{valueHeader}</span>
          </div>
          {rows.map((row) => {
            const widthPct = Math.max(4, Math.min(100, (row.value / maxVal) * 100));
            return (
              <div key={row.label} className="nd-bar-row">
                <div className="nd-bar-track">
                  <div
                    className="nd-bar-fill"
                    style={{ width: `${widthPct}%`, backgroundColor: row.color }}
                  />
                  <span className="nd-bar-label">{row.label}</span>
                </div>
                <span className="nd-bar-val">{row.displayValue}</span>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
