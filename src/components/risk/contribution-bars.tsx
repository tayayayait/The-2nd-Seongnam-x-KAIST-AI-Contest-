/**
 * 기여도 막대 — 상세서 §5.3
 *
 * 규격: 높이 10px, 최대 폭 컨테이너의 60%(숫자 공간 확보),
 *       기여도 내림차순, 상위 5개 + `기타 (+N)` 합산.
 *
 * 설명 문구는 `lib/risk.ts`의 **정형화된 문구**를 쓴다.
 * Gemini의 `reasoning` 원문은 시민 화면에 노출하지 않는다 (§5.3·§1.4).
 */
import { COMPONENT_ICONS } from "../icons";
import { contributions, type ContributionRow } from "@/lib/risk";

export function ContributionBars({
  components,
  total,
  withDetail = true,
  showSource = true,
}: {
  components: Record<string, number>;
  total: number;
  withDetail?: boolean;
  showSource?: boolean;
}) {
  const rows: ContributionRow[] = contributions(components);

  if (rows.length === 0) {
    // §9.4 — components가 비어 있을 때의 문구
    return (
      <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        세부 위험 요인 정보를 산출 중입니다.
      </p>
    );
  }

  const max = Math.max(...rows.map((r) => r.value), 1);

  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((row) => {
        const Icon = COMPONENT_ICONS[row.key];
        return (
          <li
            key={row.key}
            className="flex flex-col gap-1.5 rounded-[8px] p-2.5 transition-colors"
            style={{ backgroundColor: "var(--muted)" }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="shrink-0" style={{ color: row.color }}>
                  {Icon ? <Icon size={18} aria-hidden="true" /> : null}
                </span>
                <span className="text-body-sm font-semibold truncate">{row.label}</span>
              </div>
              <span className="text-body-sm tabular-nums font-bold" style={{ color: row.color }}>
                {row.value}점
              </span>
            </div>

            {/* 기여도 게이지 바 */}
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-black/5 dark:bg-white/10"
              role="img"
              aria-label={`${row.label} 기여도 ${row.value}점`}
            >
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.round((row.value / max) * 100)}%`,
                  backgroundColor: row.color,
                }}
              />
            </div>

            {/* 세부 설명 및 공공데이터 출처 */}
            {(withDetail && row.detail) || (showSource && row.source) ? (
              <div className="mt-0.5 flex flex-col gap-1 text-[12px] leading-tight text-[var(--muted-foreground)]">
                {withDetail && row.detail ? <p>{row.detail}</p> : null}
                {showSource && row.source ? (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span
                      className="inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: "var(--card)",
                        border: "1px solid var(--border)",
                        color: "var(--foreground)",
                      }}
                    >
                      📊 {row.source}
                    </span>
                    {row.metric ? (
                      <span className="text-[11px] opacity-80">({row.metric})</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
