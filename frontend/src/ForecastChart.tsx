import type { ProjectedDay } from './api';
import { naira } from './api';

// Hand-rolled SVG rather than a charting library: the shape needed here is one
// line plus one band, and a library would add ~150kB to a bundle that a market
// trader loads on mobile data.
//
// The band is the point. A single line would imply a precision the data does
// not support — showing the range is what makes this read as a forecast rather
// than a straight-line extrapolation.

type Props = {
  projected: ProjectedDay[];
  currentBalance: number;
  compare?: ProjectedDay[] | null;
};

const W = 720;
const H = 200;
const PAD = { top: 14, right: 12, bottom: 24, left: 12 };

export function ForecastChart({ projected, currentBalance, compare }: Props) {
  if (projected.length < 2) {
    return <p className="empty">Not enough history to project forward yet.</p>;
  }

  const series = [{ date: 'today', balance: currentBalance, low: currentBalance, high: currentBalance }, ...projected];

  const values = series.flatMap((d) => [d.low, d.high, d.balance]);
  if (compare) values.push(...compare.flatMap((d) => [d.low, d.high, d.balance]));

  // Always include zero: "does this cross zero" is the whole question.
  const rawMin = Math.min(...values, 0);
  const rawMax = Math.max(...values, 0);
  const span = rawMax - rawMin || 1;
  const min = rawMin - span * 0.08;
  const max = rawMax + span * 0.08;

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const x = (i: number) => PAD.left + (i / (series.length - 1)) * innerW;
  const y = (v: number) => PAD.top + innerH - ((v - min) / (max - min)) * innerH;

  const line = (pts: Array<{ balance: number }>) =>
    pts.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d.balance).toFixed(1)}`).join(' ');

  const band = [
    ...series.map((d, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${y(d.high).toFixed(1)}`),
    ...[...series].reverse().map((d, i) => `L ${x(series.length - 1 - i).toFixed(1)} ${y(d.low).toFixed(1)}`),
    'Z'
  ].join(' ');

  const zeroY = y(0);
  const showZero = zeroY > PAD.top && zeroY < PAD.top + innerH;
  const last = series[series.length - 1];
  const dips = series.some((d) => d.low < 0);

  const compareSeries = compare
    ? [{ date: 'today', balance: currentBalance, low: currentBalance, high: currentBalance }, ...compare]
    : null;

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
           aria-label={`Projected balance over the next ${projected.length} days, ending near ${naira(last.balance)}`}>
        <defs>
          <linearGradient id="bandFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {showZero && (
          <>
            <line x1={PAD.left} y1={zeroY} x2={W - PAD.right} y2={zeroY}
                  stroke="var(--danger)" strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
            <text x={PAD.left + 4} y={zeroY - 5} className="chart-zero">₦0</text>
          </>
        )}

        <path d={band} fill="url(#bandFill)" />

        {compareSeries && (
          <path d={line(compareSeries)} fill="none" stroke="var(--warn)"
                strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" />
        )}

        <path d={line(series)} fill="none" stroke="var(--accent)" strokeWidth="2.5"
              strokeLinecap="round" strokeLinejoin="round" />

        <circle cx={x(0)} cy={y(currentBalance)} r="4" fill="var(--accent)" />
        <circle cx={x(series.length - 1)} cy={y(last.balance)} r="4"
                fill="var(--bg)" stroke="var(--accent)" strokeWidth="2.5" />
      </svg>

      <figcaption>
        <span>
          <strong>today</strong> {naira(currentBalance)}
        </span>
        <span className={dips ? 'risk' : ''}>
          {dips
            ? 'worst case dips below ₦0 within this window'
            : `in ${projected.length} days ${naira(last.balance)} (range ${naira(last.low)}–${naira(last.high)})`}
        </span>
      </figcaption>
    </figure>
  );
}
