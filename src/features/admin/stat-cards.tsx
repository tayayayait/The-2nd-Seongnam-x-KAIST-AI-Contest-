/**
 * 관리자 요약 카드 — 상세서 §5.5, §1.3
 *
 * 증감 표시 규칙이 이 파일의 핵심이다:
 * **색상만으로 증가·감소를 나타내지 않는다.** 화살표(▲▼) + 부호(+/−) + 단위(건)를
 * 항상 함께 쓴다. 적록색약 사용자에게 빨강·초록은 같은 색이다 (§10.3).
 *
 * "증가 = 나쁨"도 아니다. 신규 제보가 늘어난 것은 시민 참여가 는 것이므로
 * 좋고 나쁨을 색으로 단정하지 않고 중립으로 둔다.
 */
import { Card } from "@/components/base";
import type { Icon } from "@/components/icons";

export interface StatItem {
  label: string;
  value: string;
  /** 값의 단위. 숫자만 크게 띄우고 단위를 빠뜨리면 읽는 사람이 추측하게 된다. */
  unit?: string | undefined;
  /** 직전 기간 대비 증감. null이면 비교 구간이 없다는 뜻이라 아예 표시하지 않는다. */
  delta?: number | null | undefined;
  deltaUnit?: string | undefined;
  hint?: string | undefined;
  Icon?: Icon | undefined;
}

function Delta({ value, unit }: { value: number; unit: string }) {
  if (value === 0) {
    return (
      <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
        변화 없음
      </span>
    );
  }
  const up = value > 0;
  return (
    <span
      className="text-caption inline-flex items-center gap-0.5 font-semibold"
      style={{ color: "var(--muted-foreground)" }}
    >
      {/* 화살표는 장식이 아니라 정보다. 스크린리더에도 읽히도록 텍스트로 보완한다. */}
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      <span className="num">
        {up ? "+" : "−"}
        {Math.abs(value)}
        {unit}
      </span>
      <span className="sr-only">{up ? "증가" : "감소"}, 직전 7일 대비</span>
    </span>
  );
}

export function StatCards({ items }: { items: readonly StatItem[] }) {
  return (
    // §5.5 8-9 — 모바일 2×2, 데스크톱 4열
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((item) => (
        <Card key={item.label}>
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1.5">
              {item.Icon ? (
                <item.Icon
                  size={16}
                  aria-hidden="true"
                  style={{ color: "var(--muted-foreground)" }}
                />
              ) : null}
              <p className="text-label" style={{ color: "var(--muted-foreground)" }}>
                {item.label}
              </p>
            </div>

            <p className="text-h2">
              <span className="num">{item.value}</span>
              {item.unit ? <span className="text-body ml-1">{item.unit}</span> : null}
            </p>

            {item.delta !== null && item.delta !== undefined ? (
              <Delta value={item.delta} unit={item.deltaUnit ?? "건"} />
            ) : item.hint ? (
              <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
                {item.hint}
              </span>
            ) : null}
          </div>
        </Card>
      ))}
    </div>
  );
}
