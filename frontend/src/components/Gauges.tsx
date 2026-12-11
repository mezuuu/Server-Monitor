import { useId } from "react";
import { useAnimatedValue } from "../hooks/useAnimatedValue";

interface RingGaugeProps {
  title: string;
  value: number;
  pct: number;
  decimals?: number;
  unit: string;
  subText: string;
  ready: boolean;
  colorVar: string;
}

export function RingGauge({
  title,
  value,
  pct,
  decimals = 0,
  unit,
  subText,
  ready,
  colorVar,
}: RingGaugeProps) {
  const animVal = useAnimatedValue(value, ready);
  const animPct = useAnimatedValue(Math.min(100, Math.max(0, pct)), ready);

  const r = 42;
  const cx = 56;
  const cy = 56;
  const circumference = 2 * Math.PI * r;
  const clamped = Math.min(100, Math.max(0, animPct));
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <article className="nd-card nd-gauge-card">
      <div className="nd-card-head">
        <h3 className="nd-card-title">{title}</h3>
      </div>
      <div className="nd-ring-wrap">
        <svg viewBox="0 0 112 112" className="nd-ring-svg" aria-hidden="true">
          <circle cx={cx} cy={cy} r={r} className="nd-track" strokeWidth="7" fill="none" />
          <circle cx={cx} cy={cy} r={33} className="nd-inner-guide" strokeWidth="1" fill="none" />
          <circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={`var(${colorVar})`}
            strokeWidth="7"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${cx} ${cy})`}
          />
        </svg>
        <div className="nd-ring-center">
          <span className="nd-ring-value">{ready ? animVal.toFixed(decimals) : "--"}</span>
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
  decimals?: number;
  unit: string;
  subText: string;
  ready: boolean;
  colorVar: string;
}

export function SemiGauge({
  title,
  value,
  max,
  decimals = 1,
  unit,
  subText,
  ready,
  colorVar,
}: SemiGaugeProps) {
  const safeMax = max > 0 ? max : 100;
  const animVal = useAnimatedValue(value, ready, 1050, 650);
  const ratio = Math.min(1, Math.max(0, animVal / safeMax));

  // 220-degree speedometer sweep (160deg to 380deg) with numeric bay cleanly beneath the hub
  const cx = 110;
  const cy = 94;
  const r = 72;
  const startAngle = 160;
  const sweep = 220;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const pt = (deg: number, radius = r) => ({
    x: cx + radius * Math.cos(toRad(deg)),
    y: cy + radius * Math.sin(toRad(deg)),
  });

  const arcPath = (fromDeg: number, toDeg: number) => {
    const start = pt(fromDeg);
    const end = pt(toDeg);
    const largeArc = toDeg - fromDeg > 180 ? 1 : 0;
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  };

  const endValDeg = startAngle + sweep * Math.max(0.004, ratio);
  const needleDeg = startAngle + sweep * ratio;

  // Tapered needle polygon (tip -> left shoulder -> tail -> right shoulder)
  const tip = pt(needleDeg, 56);
  const left = pt(needleDeg - 90, 3.2);
  const right = pt(needleDeg + 90, 3.2);
  const tail = pt(needleDeg + 180, 10);
  const needlePoints = `${tip.x.toFixed(1)},${tip.y.toFixed(1)} ${left.x.toFixed(1)},${left.y.toFixed(1)} ${tail.x.toFixed(1)},${tail.y.toFixed(1)} ${right.x.toFixed(1)},${right.y.toFixed(1)}`;

  // 11 subtle outer instrument ticks (0%..100%)
  const ticks = Array.from({ length: 11 }, (_, idx) => {
    const deg = startAngle + (sweep * idx) / 10;
    const isMajor = idx % 5 === 0 || idx === 2 || idx === 8;
    const p1 = pt(deg, r + 9);
    const p2 = pt(deg, r + (isMajor ? 15 : 12));
    return { idx, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, isMajor };
  });

  return (
    <article className="nd-card nd-semi-card">
      <div className="nd-card-head">
        <h3 className="nd-card-title">{title}</h3>
      </div>
      <div className="nd-semi-wrap">
        <svg viewBox="0 0 220 132" className="nd-semi-svg" aria-hidden="true">
          {ticks.map((t) => (
            <line
              key={t.idx}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              className={t.isMajor ? "nd-tick-major" : "nd-tick"}
              strokeWidth={t.isMajor ? "1.6" : "1"}
            />
          ))}
          <path
            d={arcPath(startAngle, startAngle + sweep)}
            className="nd-track"
            strokeWidth="15"
            fill="none"
            strokeLinecap="round"
          />
          <path
            d={arcPath(startAngle, endValDeg)}
            stroke={`var(${colorVar})`}
            strokeWidth="15"
            fill="none"
            strokeLinecap="round"
          />
          <polygon points={needlePoints} className="nd-needle" />
          <circle cx={cx} cy={cy} r="6" className="nd-needle-hub" />
          <circle cx={cx} cy={cy} r="2.4" className="nd-needle-pin" />
        </svg>

        <div className="nd-semi-readout">
          <span className="nd-semi-scale-val">0</span>
          <div className="nd-semi-num">
            <span className="nd-semi-value">{ready ? animVal.toFixed(decimals) : "--"}</span>
            <span className="nd-semi-unit">{unit}</span>
          </div>
          <span className="nd-semi-scale-val">{safeMax}</span>
        </div>
      </div>
      <p className="nd-card-foot">{subText}</p>
    </article>
  );
}

interface WaveSparkCardProps {
  title: string;
  value: number;
  decimals?: number;
  unit: string;
  points: number[];
  ready: boolean;
  colorVar: string;
}

function buildSmoothPath(coords: { x: number; y: number }[]): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export function WaveSparkCard({
  title,
  value,
  decimals = 1,
  unit,
  points,
  ready,
  colorVar,
}: WaveSparkCardProps) {
  const gradId = useId();
  const animVal = useAnimatedValue(value, ready, 850, 580);

  const w = 220;
  const h = 76;
  const padTop = 8;
  const padBot = 6;

  const series = points.length >= 2 ? points : [points[0] ?? 0, points[0] ?? 0];
  const minVal = Math.min(...series);
  const maxVal = Math.max(...series);
  const span = maxVal - minVal || 1;

  const coords = series.map((v, idx) => {
    const x = (idx / (series.length - 1)) * (w - 6) + 3;
    const norm = (v - minVal) / span;
    const y = h - padBot - norm * (h - padTop - padBot);
    return { x, y };
  });

  const linePath = buildSmoothPath(coords);
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${h} L ${coords[0].x.toFixed(1)} ${h} Z`;

  return (
    <article className="nd-card nd-wave-card">
      <div className="nd-wave-header">
        <h3 className="nd-card-title nd-title-left">{title}</h3>
        <div className="nd-wave-metric">
          <span className="nd-wave-value">{ready ? animVal.toFixed(decimals) : "--"}</span>
          <span className="nd-wave-unit">{unit}</span>
        </div>
      </div>
      <div className="nd-wave-wrap">
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="nd-wave-svg" aria-hidden="true">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={`var(${colorVar})`} stopOpacity="0.26" />
              <stop offset="100%" stopColor={`var(${colorVar})`} stopOpacity="0.01" />
            </linearGradient>
          </defs>
          <path d={areaPath} fill={`url(#${gradId})`} />
          <path d={linePath} fill="none" stroke={`var(${colorVar})`} strokeWidth="2" strokeLinejoin="round" />
          <circle cx={last.x} cy={last.y} r="3" fill={`var(${colorVar})`} />
        </svg>
      </div>
    </article>
  );
}

interface TopBarRow {
  label: string;
  value: number;
  displayValue: string;
  colorVar: string;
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
      <div className="nd-bars-top">
        <h3 className="nd-card-title nd-title-left">{title}</h3>
        <span className="nd-bars-unit">{valueHeader}</span>
      </div>
      {rows.length === 0 ? (
        <div className="nd-empty-mini">{emptyText}</div>
      ) : (
        <div className="nd-bars-list">
          {rows.map((row) => {
            const widthPct = Math.max(4, Math.min(100, (row.value / maxVal) * 100));
            return (
              <div key={row.label} className="nd-meter-item">
                <div className="nd-meter-meta">
                  <span className="nd-meter-name mono">{row.label}</span>
                  <span className="nd-meter-val mono">{row.displayValue}</span>
                </div>
                <div className="nd-meter-track">
                  <div
                    className="nd-meter-fill"
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: `var(${row.colorVar})`,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </article>
  );
}
