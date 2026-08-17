/**
 * 요인 카드 목록 — 상세서 §5.3
 *
 * 규격: min-height 72px, padding 12/16, 마지막 항목 제외 구분선,
 *       아이콘 20px(§2.4 카테고리 색), 제목 text-body 600,
 *       설명 text-body-sm --muted-foreground
 *
 * **설명 문구는 `lib/risk.ts`의 정형화된 문장을 쓴다.**
 * Gemini의 `reasoning` 원문은 시민 화면에 노출하지 않는다 (§5.3·§1.4).
 * 애초에 시민용 쿼리가 그 컬럼을 가져오지도 않는다.
 */
import { COMPONENT_ICONS } from "@/components/icons";
import { contributions } from "@/lib/risk";

export function FactorList({
  components,
  total,
}: {
  components: Record<string, number>;
  total: number;
}) {
  const rows = contributions(components);

  if (rows.length === 0) {
    // §9.4 — components가 비어 있을 때
    return (
      <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
        세부 요인 정보를 준비 중입니다.
      </p>
    );
  }

  const max = Math.max(...rows.map((r) => r.value), 1);

  return (
    <ul>
      {rows.map((row, index) => {
        const Icon = COMPONENT_ICONS[row.key];
        const isLast = index === rows.length - 1;
        return (
          <li
            key={row.key}
            className="flex min-h-18 items-start gap-3 px-4 py-3"
            style={isLast ? undefined : { borderBottom: "1px solid var(--border)" }}
          >
            <span className="mt-0.5 shrink-0" style={{ color: row.color }}>
              {Icon ? <Icon size={20} aria-hidden="true" /> : null}
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-body font-semibold">{row.label}</span>
                <span className="text-num num shrink-0">{row.value}</span>
              </div>

              {/* §5.3 기여도 막대 — 높이 10px, 최대 폭 60%(숫자 공간 확보) */}
              <div
                className="mt-2 h-[10px] w-[60%] overflow-hidden rounded-full"
                style={{ backgroundColor: "var(--muted)" }}
                role="img"
                aria-label={`${row.label} 기여도 ${row.value}점, 전체 ${total}점 중`}
              >
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round((row.value / max) * 100)}%`,
                    backgroundColor: row.color,
                  }}
                />
              </div>

              {row.detail ? (
                <p className="text-body-sm mt-1" style={{ color: "var(--muted-foreground)" }}>
                  {row.detail}
                </p>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
