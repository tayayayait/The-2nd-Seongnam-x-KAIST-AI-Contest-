/**
 * 위험도 표현 — 상세서 §2.3, 부록 A
 *
 * **단일 진입점 원칙**: 위험도를 화면에 그리는 모든 경로는 `<RiskScore>`를 거친다.
 * 색상·등급·라벨 로직을 여러 곳에 복제하지 않는다.
 *
 * §2.3 필수 규칙 — 위험도를 표시하는 모든 지점에서 3요소를 **동시에** 노출한다:
 *   ① 숫자 점수 (78)  ② 등급 텍스트 (유의)  ③ 색상 칩 또는 폴리곤 fill
 * 이 컴포넌트가 그 규칙을 구조적으로 강제한다. 셋 중 하나만 쓰는 API를 만들지 않는다.
 */
import { gradeOf, type GradeMeta } from "@/lib/risk";

export type RiskAudience = "citizen" | "admin";
export type RiskVariant = "inline" | "card" | "display";

/**
 * 표시용 정수 점수.
 *
 * 격자 점수는 정수지만 `route_risk()`의 `weighted_score`는 거리 가중 평균이라
 * 소수가 나온다(실측 `74.9`). §8.2 문구 형식은 `위험도 78점`이므로 화면에는
 * 정수만 낸다. **등급도 반올림한 값으로 매긴다** — 69.5를 70으로 보여주면서
 * 등급만 `보통`으로 두면 숫자와 라벨이 어긋나 보인다.
 */
function shownScore(score: number | null): number | null {
  return score === null ? null : Math.round(score);
}

/** 색상 칩 — 등급 3 이상은 패턴을 함께 그린다 (색약·흑백 대응) */
export function RiskChip({ meta, size = 16 }: { meta: GradeMeta; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      aria-hidden="true"
      className="shrink-0 rounded-[3px]"
      style={{ border: `1px solid ${meta.stroke}` }}
    >
      <rect width={size} height={size} fill={meta.color} />
      {meta.patternId ? <rect width={size} height={size} fill={`url(#${meta.patternId})`} /> : null}
    </svg>
  );
}

/**
 * 위험도 바 (§4.3 RouteCard 8px / §5.3 기여도 10px)
 * 반드시 role="img" + 수치가 포함된 aria-label을 갖는다 (§8.2).
 */
export function RiskBar({
  score,
  confidence = 1,
  audience = "citizen",
  height = 8,
}: {
  score: number | null;
  confidence?: number;
  audience?: RiskAudience;
  height?: number;
}) {
  const shown = shownScore(score);
  const meta = gradeOf(shown, confidence);
  const unknown = meta.grade === "unknown";
  const pct = shown === null || unknown ? 0 : Math.max(2, Math.min(100, shown));
  const label = audience === "admin" ? meta.adminLabel : meta.citizenLabel;

  return (
    <div
      className="w-full overflow-hidden rounded-full"
      style={{ height, backgroundColor: "var(--muted)" }}
      role="img"
      // §8.2 문구 형식: "위험도 78점, 100점 만점, 유의 등급"
      aria-label={unknown ? "분석 정보 부족" : `위험도 ${shown}점, 100점 만점, ${label} 등급`}
    >
      {/*
        §2.9 — `width`를 애니메이션하지 않는다. 매 프레임 레이아웃을 다시 계산해
        저사양 기기에서 눈에 띄게 끊긴다. 폭을 100%로 두고 `scaleX`로 줄인다.
        `transform`은 합성 단계에서만 처리되므로 레이아웃이 발생하지 않는다.
      */}
      <div
        className="h-full w-full origin-left rounded-full"
        style={{
          transform: `scaleX(${pct / 100})`,
          backgroundColor: meta.color,
          transition: `transform var(--dur-base) var(--ease-out)`,
        }}
      />
    </div>
  );
}

/**
 * 위험도 단일 진입점.
 *
 * variant:
 *   inline  — 목록·칩 안. 칩 + 숫자 + 등급을 한 줄로
 *   card    — 카드 안. 32px 숫자 + 등급 뱃지
 *   display — 상세 화면 대표 표시. 40px 숫자 + 등급 뱃지
 */
export function RiskScore({
  score,
  confidence = 1,
  audience = "citizen",
  variant = "inline",
  showBar = false,
}: {
  score: number | null;
  confidence?: number;
  audience?: RiskAudience;
  variant?: RiskVariant;
  showBar?: boolean;
}) {
  const shown = shownScore(score);
  const meta = gradeOf(shown, confidence);
  const unknown = meta.grade === "unknown";
  const label = audience === "admin" ? meta.adminLabel : meta.citizenLabel;

  // §9.4 — confidence가 낮거나 점수가 없으면 **추정 점수를 보여주지 않는다.**
  if (unknown) {
    return (
      <span
        className="text-body-sm inline-flex items-center gap-2 rounded-[6px] px-2 py-1 font-semibold"
        style={{
          backgroundColor: "var(--muted)",
          color: "var(--muted-foreground)",
        }}
      >
        <RiskChip meta={meta} size={12} />
        분석 정보 부족
      </span>
    );
  }

  if (variant === "inline") {
    return (
      <span
        className="text-body-sm inline-flex items-center gap-2 rounded-[6px] px-2 py-1 font-semibold"
        style={{
          backgroundColor: meta.color,
          color: meta.onColor,
          border: `1px solid ${meta.stroke}`,
        }}
      >
        <RiskChip meta={meta} size={12} />
        <span className="num">{shown}</span>
        <span>{label}</span>
      </span>
    );
  }

  const numClass = variant === "display" ? "text-display" : "text-num-lg";

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-baseline gap-3">
        <span className={`${numClass} num`}>{shown}</span>
        <span
          className="text-body-sm inline-flex items-center gap-1.5 rounded-[6px] px-2 py-1 font-semibold"
          style={{
            backgroundColor: meta.color,
            color: meta.onColor,
            border: `1px solid ${meta.stroke}`,
          }}
        >
          <RiskChip meta={meta} size={12} />
          {label}
        </span>
        <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          100점 만점
        </span>
      </div>
      {showBar ? (
        <RiskBar score={shown} confidence={confidence} audience={audience} height={10} />
      ) : null}
    </div>
  );
}
