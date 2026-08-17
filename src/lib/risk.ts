// 위험도 등급 매핑 및 위험요인 메타 — 상세서 §2.3, §2.4

export type RiskGrade = 1 | 2 | 3 | 4 | 5 | "unknown";

export const DISCLAIMER = "본 서비스의 위험도는 참고용이며, 실제 통행 판단은 이용자 책임입니다.";

export interface GradeMeta {
  grade: RiskGrade;
  range: string;
  citizenLabel: string;
  adminLabel: string;
  color: string;
  fill: string;
  stroke: string;
  onColor: string;
  patternId: string | null;
}

export const GRADES: GradeMeta[] = [
  {
    grade: 1,
    range: "0–19",
    citizenLabel: "양호",
    adminLabel: "양호",
    color: "var(--risk-1)",
    fill: "var(--risk-1-fill)",
    stroke: "var(--risk-1-stroke)",
    onColor: "#020617",
    patternId: null,
  },
  {
    grade: 2,
    range: "20–39",
    citizenLabel: "보통",
    adminLabel: "보통",
    color: "var(--risk-2)",
    fill: "var(--risk-2-fill)",
    stroke: "var(--risk-2-stroke)",
    onColor: "#020617",
    patternId: null,
  },
  {
    grade: 3,
    range: "40–59",
    citizenLabel: "주의",
    adminLabel: "주의",
    color: "var(--risk-3)",
    fill: "var(--risk-3-fill)",
    stroke: "var(--risk-3-stroke)",
    onColor: "#020617",
    patternId: "risk-hatch-3",
  },
  {
    grade: 4,
    range: "60–79",
    citizenLabel: "유의",
    adminLabel: "개선 필요",
    color: "var(--risk-4)",
    fill: "var(--risk-4-fill)",
    stroke: "var(--risk-4-stroke)",
    onColor: "#020617",
    patternId: "risk-hatch-4",
  },
  {
    grade: 5,
    range: "80–100",
    citizenLabel: "매우 유의",
    adminLabel: "개선 우선",
    color: "var(--risk-5)",
    fill: "var(--risk-5-fill)",
    stroke: "var(--risk-5-stroke)",
    onColor: "#ffffff",
    patternId: "risk-hatch-5",
  },
];

export const UNKNOWN_META: GradeMeta = {
  grade: "unknown",
  range: "—",
  citizenLabel: "분석 정보 부족",
  adminLabel: "분석 정보 부족",
  color: "var(--risk-unknown)",
  fill: "var(--risk-unknown-fill)",
  stroke: "var(--risk-unknown)",
  onColor: "#020617",
  patternId: null,
};

/** 점수·신뢰도로부터 등급 메타를 구한다. confidence < 0.5 는 분석 정보 부족(§9.4). */
export function gradeOf(score: number | null, confidence = 1): GradeMeta {
  if (score === null || score === undefined || confidence < 0.5) return UNKNOWN_META;
  if (score < 20) return GRADES[0]!;
  if (score < 40) return GRADES[1]!;
  if (score < 60) return GRADES[2]!;
  if (score < 80) return GRADES[3]!;
  return GRADES[4]!;
}

/**
 * 위험도 산출에 쓰인 원천 데이터 (§1.3 근거 표기)
 *
 * **표기를 지우지 않는다.** OpenStreetMap은 ODbL 1.0이라 출처 표기가 라이선스
 * 의무이고, 공공누리 제1유형도 출처 표시가 조건이다. 점수가 어디서 왔는지
 * 밝히지 않으면 시민이 그 숫자를 검증할 방법이 없다.
 *
 * 실제 산식과 배점은 `scripts/ingest/model.mjs`가 단일 정의다.
 */
export const DATA_SOURCES = [
  "도로교통공단 보행자 사고다발지역",
  "공공데이터포털 어린이보호구역",
  "OpenStreetMap contributors",
  "NASA/USGS SRTM",
] as const;

export type ComponentKey =
  | "accident"
  | "sidewalk"
  | "sidewalk_blocked"
  | "slope"
  | "lighting"
  | "visibility"
  | "crosswalk"
  | "school_zone";

export interface ComponentMeta {
  key: ComponentKey;
  label: string;
  color: string;
  detail: string;
}

export const COMPONENTS: ComponentMeta[] = [
  {
    key: "accident",
    label: "사고 이력",
    color: "var(--cat-accident)",
    // 실제 근거는 도로교통공단이 연도별로 지정한 보행자 사고다발지역이다.
    // "최근 3년"이라고 쓰면 적재 범위(2019~2024)와 어긋난다.
    detail: "도로교통공단이 지정한 보행자 사고다발지역이 포함된 구간입니다.",
  },
  {
    key: "sidewalk",
    label: "인도 없음",
    color: "var(--cat-sidewalk)",
    detail: "차도 대비 분리된 보행공간이 부족합니다.",
  },
  {
    key: "sidewalk_blocked",
    label: "보행로 차단",
    color: "var(--cat-sidewalk_blocked)",
    detail: "적치물·주차 등으로 보행로가 좁아집니다.",
  },
  {
    key: "slope",
    label: "급경사",
    color: "var(--cat-slope)",
    detail: "경사가 급해 보행이 어려울 수 있습니다.",
  },
  {
    key: "lighting",
    label: "야간 조도",
    color: "var(--cat-lighting)",
    detail: "야간 통행 시 조도가 낮습니다.",
  },
  {
    key: "visibility",
    label: "시야 차단",
    color: "var(--cat-visibility)",
    detail: "곡선부·구조물로 시야가 가려집니다.",
  },
  {
    key: "crosswalk",
    label: "횡단보도 미설치",
    color: "var(--cat-crosswalk)",
    detail: "가까운 곳에 횡단보도가 없습니다.",
  },
  {
    key: "school_zone",
    label: "어린이보호구역",
    color: "var(--cat-school_zone)",
    detail: "어린이 통행이 많은 구역입니다.",
  },
];

export const COMPONENT_MAP: Record<string, ComponentMeta> = Object.fromEntries(
  COMPONENTS.map((c) => [c.key, c]),
);

/**
 * 요인별 공공데이터 원천 및 분석 기준 (§1.3 근거 표기)
 *
 * ⚠ **실제로 적재된 데이터만 적는다.** 아직 연결하지 않은 원천을 여기에 쓰면
 * 화면이 없는 근거를 있다고 말하게 된다 — 이 서비스가 해시 더미를 걷어낸
 * 이유와 정면으로 어긋난다. 원천이 늘면 `scripts/ingest/`에 적재를 붙인 뒤
 * 여기를 고친다. `measured: false`인 요인은 점수가 항상 0이라 화면에 뜨지 않는다.
 */
export const COMPONENT_DATA_SOURCES: Record<
  ComponentKey,
  { source: string; metric: string; description: string; measured: boolean }
> = {
  accident: {
    source: "도로교통공단 보행자 사고다발지역",
    metric: "사고다발지역 심각도 가중합",
    description: "2019~2024년 지정 이력의 사고·중상·사망 건수를 최근성 가중해 반영",
    measured: true,
  },
  sidewalk: {
    source: "OpenStreetMap 도로망 공간데이터",
    metric: "보행로 분리 비율 (보행로/차도 연장)",
    description: "보도 미설치 이면도로 및 간선도로 보차 혼용 구간 분석",
    measured: true,
  },
  sidewalk_blocked: {
    source: "성남시 시민 제보 데이터 (미연결)",
    metric: "적치물 및 불법 주정차 제보 밀도",
    description: "제보가 누적되기 전까지 산출하지 않는다",
    measured: false,
  },
  slope: {
    source: "NASA/USGS SRTM 30m 수치표고모델",
    metric: "구간 평균 경사도 (%)",
    description: "보행 부담이 시작되는 3% 이상 구간을 12%에서 포화하도록 환산",
    measured: true,
  },
  lighting: {
    source: "OpenStreetMap 조명 태그",
    metric: "조명 미설치 표기 도로 비율",
    // 태그 커버리지가 낮아 대부분의 구간에서 `근거 없음`이 된다.
    // 전국보안등정보표준데이터를 적재하면 이 요인의 근거가 바뀐다.
    description: "조명 태그가 도로의 15% 이상에 있는 구간에서만 산출",
    measured: true,
  },
  visibility: {
    source: "CCTV 영상 분석 (미연결)",
    metric: "곡선부·구조물에 의한 시야 차단",
    description: "영상 분석 파이프라인을 연결하기 전까지 산출하지 않는다",
    measured: false,
  },
  crosswalk: {
    source: "OpenStreetMap 보행 네트워크",
    metric: "횡단보도 설치 밀도 (개/km)",
    description: "적정 밀도(4개/km) 대비 부족분과 무신호 횡단 비율 분석",
    measured: true,
  },
  school_zone: {
    source: "공공데이터포털 어린이보호구역 표준데이터",
    metric: "보호구역 수 및 최소 도로폭(m)",
    description: "초등학교·유치원 등 어린이 통행 집중 구역 분석",
    measured: true,
  },
};

export interface ContributionRow {
  key: string;
  label: string;
  color: string;
  detail: string;
  value: number;
  source?: string | undefined;
  sourceDesc?: string | undefined;
  metric?: string | undefined;
}

/**
 * 기여도 내림차순 상위 5개 + 기타 합산 (§5.3)
 *
 * 세 가지를 구분해서 처리한다:
 *   value === 0   → 행 자체를 숨긴다. 0을 표시하지 않는다 (§9.4)
 *   0 < value < 3 → 노이즈이므로 `기타`로 **합산한다** (§5.3 "최소 표시")
 *   value >= 3    → 상위 5개까지 개별 표시, 나머지는 `기타`로 합산
 *
 * 작은 값을 버리지 않고 합산하는 이유: 버리면 기여도 총합이 점수와 어긋나
 * "왜 이 점수인지" 설명이 성립하지 않는다.
 */
export function contributions(
  components: Record<string, unknown> | null | undefined,
): ContributionRow[] {
  const all: ContributionRow[] = Object.entries(components ?? {})
    .map(([key, raw]) => {
      const meta = COMPONENT_MAP[key];
      const srcMeta = COMPONENT_DATA_SOURCES[key as ComponentKey];
      return {
        key,
        label: meta?.label ?? key,
        color: meta?.color ?? "var(--secondary)",
        detail: meta?.detail ?? "",
        value: Math.round(Number(raw) || 0),
        source: srcMeta?.source,
        sourceDesc: srcMeta?.description,
        metric: srcMeta?.metric,
      };
    })
    // 0은 표시하지 않는다 (§9.4). 음수는 데이터 오류이므로 함께 제외한다.
    .filter((row) => row.value > 0)
    .sort((a, b) => b.value - a.value);

  const significant = all.filter((row) => row.value >= 3);
  const top = significant.slice(0, 5);

  // 상위 5개에 들지 못한 것 + 3 미만 자잘한 것을 모두 `기타`로 모은다.
  const folded = all.filter((row) => !top.includes(row));
  const foldedSum = folded.reduce((sum, row) => sum + row.value, 0);

  if (foldedSum > 0) {
    top.push({
      key: "__etc",
      label: `기타 (+${folded.length})`,
      color: "var(--secondary)",
      detail: "",
      value: foldedSum,
      source: undefined,
      sourceDesc: undefined,
      metric: undefined,
    });
  }

  return top;
}

/**
 * 제보 위험 유형 8종 (§5.4)
 * `citizen_report.hazard_type`에 저장되는 값은 **영문 키**다.
 * 한글 라벨을 DB에 넣으면 표기가 바뀔 때 기존 데이터가 전부 깨진다.
 */
export const HAZARD_TYPES = [
  { key: "no_sidewalk", label: "인도 없음" },
  { key: "blocked", label: "보행로 막힘" },
  { key: "broken_road", label: "노면 파손" },
  { key: "no_light", label: "조명 부족" },
  { key: "illegal_parking", label: "불법 주정차" },
  { key: "no_crosswalk", label: "횡단보도 없음" },
  { key: "blind_spot", label: "시야 차단" },
  { key: "etc", label: "기타" },
] as const;

export type HazardKey = (typeof HAZARD_TYPES)[number]["key"];

export const HAZARD_LABEL: Record<string, string> = Object.fromEntries(
  HAZARD_TYPES.map((h) => [h.key, h.label]),
);

/** 긴급도 (§5.4 단계 3) */
export const URGENCY = [
  { key: "normal", label: "보통" },
  { key: "urgent", label: "긴급" },
] as const;

/**
 * 제보 상태와 전이 규칙 (§5.5)
 * `next`는 해당 상태에서 넘어갈 수 있는 상태다. `resolved`는 최종이다.
 * `confirm`이 true면 전환 시 확인 모달이 필수다 (되돌리기 어려움).
 */
export const REPORT_STATUS: Record<
  string,
  {
    label: string;
    tone: "neutral" | "info" | "success" | "warning";
    next: readonly string[];
    confirm: boolean;
  }
> = {
  received: { label: "접수됨", tone: "neutral", next: ["reviewing", "rejected"], confirm: false },
  reviewing: { label: "확인중", tone: "info", next: ["resolved", "rejected"], confirm: false },
  resolved: { label: "조치완료", tone: "success", next: [], confirm: true },
  rejected: { label: "반려", tone: "warning", next: ["reviewing"], confirm: true },
};

/** 19시~06시는 야간으로 자동 판정 (§5.1) */
export function isNightNow(date = new Date()): boolean {
  const hour = date.getHours();
  return hour >= 19 || hour < 6;
}

export const GU_LIST = ["수정구", "중원구", "분당구"] as const;

export const SEONGNAM_CENTER = { lat: 37.42, lng: 127.1265 };
export const SEONGNAM_BOUNDS = {
  minLat: 37.375,
  maxLat: 37.475,
  minLng: 127.06,
  maxLng: 127.18,
};

/**
 * 등급 → 폴리라인 굵기 (Phase 6).
 *
 * 왜 굵기가 필요한가: 폴리라인은 격자와 달리 패턴 fill을 못 쓴다.
 * 색만 남기면 적록색약 사용자에게 등급 3·4·5가 같은 갈색으로 보인다.
 * 굵기는 색과 독립된 채널이라 흑백 인쇄에서도 순위가 남는다.
 */
export function strokeWeightOf(grade: number | "unknown"): number {
  if (grade === "unknown") return 3;
  if (grade >= 5) return 9;
  if (grade === 4) return 7;
  if (grade === 3) return 5;
  return 3;
}

export function strokeStyleOf(grade: number | "unknown"): "solid" | "shortdash" {
  return grade === "unknown" ? "shortdash" : "solid";
}
