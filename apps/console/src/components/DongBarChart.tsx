import { DONGS, type Dong } from "@/lib/labels";

// 10월 동별 충족률 막대그래프. 점선은 구 평균
type Props = {
  rates: Record<Dong, number>; // %
  counts: Record<Dong, { met: number; total: number }>;
  avg: number;
  selected: Dong | null;
};

const W = 540;
const H = 280;
const L = 40;
const R = 520;
const T = 24;
const B = 248;
const y = (v: number) => B - ((B - T) * v) / 100;

export default function DongBarChart({ rates, counts, avg, selected }: Props) {
  const slot = (R - L) / DONGS.length;
  const bw = Math.min(36, slot * 0.5);
  const lowest = DONGS.reduce((m, d) => (rates[d] < rates[m] ? d : m), DONGS[0]);
  const color = (d: Dong) =>
    selected ? (d === selected ? "var(--hana-green)" : "var(--hana-pale)") : d === lowest ? "var(--hana-red)" : "var(--hana-light)";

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
      {DONGS.map((d, i) => {
        const cx = L + slot * i + slot / 2;
        const v = rates[d];
        const strong = selected ? d === selected : d === lowest;
        return (
          <g key={d}>
            <rect x={cx - bw / 2} y={y(v)} width={bw} height={Math.max(B - y(v), 2)} rx={4} style={{ fill: color(d) }}>
              <title>{`${d} ${v}% · 충족 ${counts[d].met} / ${counts[d].total}곳`}</title>
            </rect>
            <text x={cx} y={y(v) - 7} textAnchor="middle" style={{ fill: strong ? color(d) : "var(--ink2)" }} fontWeight={strong ? 700 : 600}>
              {v}%
            </text>
            <text x={cx} y={272} textAnchor="middle" style={{ fill: strong ? "var(--ink)" : "var(--ink2)" }} fontWeight={strong ? 700 : 500} fontSize={13}>
              {d}
            </text>
          </g>
        );
      })}
      <line x1={L} x2={R} y1={y(avg)} y2={y(avg)} style={{ stroke: "var(--ink)" }} strokeWidth={1.5} strokeDasharray="5 4" />
      <text x={R} y={y(avg) - 6} textAnchor="end" style={{ fill: "var(--ink)" }} fontWeight={700}>
        구 평균 {avg}%
      </text>
    </svg>
  );
}
