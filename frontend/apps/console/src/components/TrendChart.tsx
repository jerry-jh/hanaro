import { DONGS, MONTHS, type Dong } from "@/lib/labels";

type Props = {
  series: Record<Dong, number[]>; // 동별 6개월 충족률(%)
  avg: number[]; // 구 평균(%)
  selected: Dong | null;
};

const W = 540;
const H = 280;
const L = 40;
const R = 444;
const T = 18;
const B = 248;

const x = (i: number) => L + ((R - L) / (MONTHS.length - 1)) * i;
const y = (v: number) => B - ((B - T) * v) / 100;
const pts = (vals: number[]) => vals.map((v, i) => `${x(i)},${y(v)}`).join(" ");

function Line({ vals, color, width, label, dy = 0 }: { vals: number[]; color: string; width: number; label: string; dy?: number }) {
  const last = vals.length - 1;
  return (
    <g>
      <polyline points={pts(vals)} fill="none" style={{ stroke: color }} strokeWidth={width} strokeLinejoin="round" />
      {vals.map((v, i) => (
        <circle
          key={i}
          cx={x(i)}
          cy={y(v)}
          r={i === last ? 4.5 : 3}
          style={{ fill: i === last ? color : "var(--surface)", stroke: color }}
          strokeWidth={2}
        >
          <title>{`${MONTHS[i]} ${label} ${v}%`}</title>
        </circle>
      ))}
      <text x={x(last) + 9} y={y(vals[last]) + 4 + dy} style={{ fill: color }} fontWeight={700}>
        {label} {vals[last]}%
      </text>
    </g>
  );
}

export function lowestDong(series: Record<Dong, number[]>): Dong {
  const last = MONTHS.length - 1;
  return DONGS.reduce((min, d) => (series[d][last] < series[min][last] ? d : min), DONGS[0]);
}

export default function TrendChart({ series, avg, selected }: Props) {
  const focus = selected ?? lowestDong(series);
  const focusColor = selected ? "var(--hana-green)" : "var(--hana-red)";
  const avgLast = avg[avg.length - 1];
  const focusLast = series[focus][series[focus].length - 1];
  // 두 라벨이 겹치면 살짝 떨어뜨림
  const tooClose = Math.abs(y(avgLast) - y(focusLast)) < 14;

  return (
    <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} fontFamily="Pretendard" fontSize={12}>
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line x1={L} x2={R} y1={y(v)} y2={y(v)} style={{ stroke: "var(--line2)" }} />
          <text x={32} y={y(v) + 4} textAnchor="end" style={{ fill: "var(--ink3)" }}>
            {v}%
          </text>
        </g>
      ))}
      {DONGS.filter((d) => d !== focus).map((d) => (
        <polyline key={d} points={pts(series[d])} fill="none" style={{ stroke: "var(--line)" }} strokeWidth={1.5}>
          <title>{d}</title>
        </polyline>
      ))}
      <Line vals={series[focus]} color={focusColor} width={2.5} label={focus} dy={tooClose ? (y(avgLast) <= y(focusLast) ? 8 : -8) : 0} />
      <Line
        vals={avg}
        color="var(--ink)"
        width={3}
        label="구 평균"
        dy={tooClose ? (y(avgLast) <= y(focusLast) ? -8 : 8) : 0}
      />
      {MONTHS.map((m, i) => {
        const last = i === MONTHS.length - 1;
        return (
          <text
            key={m}
            x={x(i)}
            y={272}
            textAnchor="middle"
            style={{ fill: last ? "var(--ink)" : "var(--ink2)" }}
            fontWeight={last ? 700 : 500}
            fontSize={13}
          >
            {m}
          </text>
        );
      })}
    </svg>
  );
}
