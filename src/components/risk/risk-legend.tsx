/**
 * 범례 — 상세서 §5.1
 * 항목: 색상 칩 16×16 (패턴 포함) + 등급 라벨 + 점수 범위.
 * `분석 정보 부족` 항목을 반드시 포함한다 (§9.4).
 */
import { RiskChip } from "./risk-score";
import { GRADES, UNKNOWN_META } from "@/lib/risk";

export function RiskLegendItems({ admin = false }: { admin?: boolean }) {
  return (
    <ul className="flex flex-col gap-2">
      {[...GRADES].reverse().map((meta) => {
        const weight =
          meta.grade === 5
            ? "h-[5px]"
            : meta.grade === 4
              ? "h-[4px]"
              : meta.grade === 3
                ? "h-[3px]"
                : "h-[2px]";
        return (
          <li
            key={String(meta.grade)}
            className="text-caption flex items-center justify-between gap-1.5"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <RiskChip meta={meta} />
              <div
                className={`w-3.5 rounded-full ${weight}`}
                style={{ backgroundColor: meta.color }}
                title={`선 굵기/색상`}
                aria-hidden="true"
              />
              <span className="font-semibold text-xs truncate">
                {admin ? meta.adminLabel : meta.citizenLabel}
              </span>
            </div>
            <span className="num text-[11px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
              {meta.range}
            </span>
          </li>
        );
      })}
      <li className="text-caption flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <RiskChip meta={UNKNOWN_META} />
          <div
            className="w-3.5 h-[2px] rounded-full border-t border-dashed"
            style={{ borderColor: UNKNOWN_META.color }}
            aria-hidden="true"
          />
          <span className="font-semibold text-xs truncate">정보 부족</span>
        </div>
        <span className="num text-[11px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
          —
        </span>
      </li>
    </ul>
  );
}
