import { useEffect, useRef, useState } from 'react';

export interface ChartPoint {
  label: string;
  gpa: number | null;
  cgpa: number | null;
}

const H = 240;
const M = { top: 12, right: 16, bottom: 34, left: 34 };
const Y_MAX = 5;

/** Width of an element, updated as it resizes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setW(Math.max(240, Math.floor(el.clientWidth)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(2));

/**
 * Semester GPA and cumulative CGPA over the terms. Hand-drawn SVG (no chart library), y axis 0..5.
 * A term with no graded modules leaves a gap in the point but the line still joins its neighbours.
 */
export function LineChart({ points }: { points: ChartPoint[] }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);

  const innerW = width - M.left - M.right;
  const innerH = H - M.top - M.bottom;
  const x = (i: number) => M.left + (points.length <= 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => M.top + innerH - (v / Y_MAX) * innerH;

  const line = (key: 'gpa' | 'cgpa') =>
    points
      .map((p, i) => (p[key] === null ? null : `${x(i).toFixed(1)},${y(p[key] as number).toFixed(1)}`))
      .filter((s): s is string => s !== null)
      .join(' ');

  const summary = points.map((p) => `${p.label}: GPA ${fmt(p.gpa)}, CGPA ${fmt(p.cgpa)}`).join('; ');
  const tip = hover === null ? null : points[hover];

  return (
    <div ref={ref} className="chart">
      <div className="chart-legend">
        <span><i className="swatch swatch-gpa" /> Semester GPA</span>
        <span><i className="swatch swatch-cgpa" /> Cumulative CGPA</span>
      </div>
      <svg width={width} height={H} role="img" aria-label={`GPA and CGPA by term. ${summary}`} onMouseLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4, 5].map((v) => (
          <g key={v}>
            <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} className="chart-grid" />
            <text x={M.left - 6} y={y(v) + 4} textAnchor="end" className="chart-axis">{v}</text>
          </g>
        ))}
        {points.map((p, i) => (
          <text key={i} x={x(i)} y={H - 12} textAnchor="middle" className="chart-axis">{p.label}</text>
        ))}
        {line('gpa') && <polyline points={line('gpa')} className="chart-line chart-line-gpa" />}
        {line('cgpa') && <polyline points={line('cgpa')} className="chart-line chart-line-cgpa" />}
        {points.map((p, i) => (
          <g key={i}>
            {p.gpa !== null && <circle cx={x(i)} cy={y(p.gpa)} r={3.5} className="chart-dot chart-dot-gpa" />}
            {p.cgpa !== null && <circle cx={x(i)} cy={y(p.cgpa)} r={3.5} className="chart-dot chart-dot-cgpa" />}
          </g>
        ))}
        {points.map((p, i) => {
          const slot = points.length <= 1 ? innerW : innerW / (points.length - 1);
          const left = Math.max(M.left, x(i) - slot / 2);
          const right = Math.min(width - M.right, x(i) + slot / 2);
          return (
            <rect
              key={i}
              x={left}
              y={M.top}
              width={Math.max(0, right - left)}
              height={innerH}
              fill="transparent"
              tabIndex={0}
              aria-label={`${p.label}: GPA ${fmt(p.gpa)}, CGPA ${fmt(p.cgpa)}`}
              onMouseEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              onBlur={() => setHover((cur) => (cur === i ? null : cur))}
              onTouchStart={() => setHover((cur) => (cur === i ? null : i))}
            />
          );
        })}
        {tip && hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={M.top + innerH} className="chart-cursor" />
            <g transform={`translate(${Math.min(Math.max(x(hover) - 70, M.left), width - M.right - 140)}, ${M.top + 4})`}>
              <rect width={140} height={52} rx={8} className="chart-tip" />
              <text x={10} y={18} className="chart-tip-title">{tip.label}</text>
              <text x={10} y={34} className="chart-tip-text">GPA {fmt(tip.gpa)}</text>
              <text x={10} y={47} className="chart-tip-text">CGPA {fmt(tip.cgpa)}</text>
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}
