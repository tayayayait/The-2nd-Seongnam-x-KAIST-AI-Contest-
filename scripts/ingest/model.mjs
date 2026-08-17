/**
 * 보행 위험도 산식 v2.0 — 규칙 기반 가중합
 *
 * 이 파일이 점수의 **유일한 정의**다. 화면에 "왜 이 점수인가"를 설명하려면
 * 산식이 한 곳에 모여 있고 읽을 수 있어야 한다. 임계값은 전부 상수로 뽑아
 * 근거를 주석에 남긴다 — 숫자를 코드 속에 흩어 두면 아무도 검증할 수 없다.
 *
 * 설계 원칙
 *   1. 모든 요인은 실측 공공데이터에서 나온다. 추정·보간·난수를 쓰지 않는다.
 *   2. 근거가 없으면 **0점이 아니라 `근거 없음`**이다. 둘은 다르다.
 *      근거 없음은 confidence를 깎고, 충분히 깎이면 `분석 정보 부족`이 된다.
 *   3. 배점 합은 100이다. components 값의 합이 곧 score이므로 기여도
 *      막대(§5.3)가 점수와 어긋나지 않는다.
 */

/**
 * 요인별 배점. 합계 100.
 *
 * 가중치 근거: 사고 이력은 유일하게 "실제로 사람이 다쳤다"는 결과 지표이므로
 * 가장 높게 둔다. 나머지는 원인 지표이고, 보행자 사고 요인 연구에서
 * 보차분리 미비가 가장 큰 비중을 차지하므로 sidewalk를 그다음에 둔다.
 */
export const BUDGET = {
  accident: 30,
  sidewalk: 20,
  crosswalk: 13,
  slope: 13,
  school_zone: 12,
  lighting: 12,
};

/**
 * 모델이 **측정하지 않는** 요인. 상세서 §2.4에는 정의돼 있지만 현재
 * 근거 데이터가 없다. 0으로 두면 화면에서 자동으로 숨겨진다(§5.3).
 * 배점을 주지 않는 이유: 배점을 주고 항상 0을 넣으면 모든 격자의 점수가
 * 실제보다 낮게 나와 등급 경계가 무의미해진다.
 */
export const UNMEASURED = {
  visibility: "CCTV 영상 분석 파이프라인 연결 전까지 근거 없음",
  sidewalk_blocked: "시민 제보 누적으로만 채워진다. 제보가 없으면 판단 불가",
};

// ── 임계값 ──────────────────────────────────────────────────────────────

/** 사고 심각도 환산. 중상 1명 = 사고 2건, 사망 1명 = 사고 10건으로 본다. */
const SEVERITY_SE = 2;
const SEVERITY_DEATH = 10;
/** 최근성 감쇠. 5년 전 사고는 최근 사고의 약 1/3 무게. 하한을 둬 완전히 사라지지 않게 한다. */
const RECENCY_DECAY = 0.8;
const RECENCY_FLOOR = 0.3;
/** 이 심각도에서 accident 배점이 사실상 포화한다. 성남 최악 격자(성남동)가 이 근처다. */
const SEVERITY_REF = 400;
/** 사고다발지역으로 "지정되었다"는 사실 자체의 기본 점수 (배점 30 중). */
const ACCIDENT_BASE = 10;

/** 차도 1m당 보행로 1m. 양방향 보도라면 2.0이 이상적이지만 OSM 매핑 완성도를 감안해 낮춘다. */
const SIDEWALK_TARGET = 1.0;
/** 도시부 횡단보도 적정 밀도(개/km). 250m 간격 기준. */
const CROSSING_TARGET = 4.0;
/** 보행 부담이 시작되는 경사(%)와 포화 경사(%). */
const SLOPE_MIN = 3;
const SLOPE_MAX = 12;
/** 어린이보호구역 도로폭(m) — 좁을수록 보차 분리가 어렵다. */
const NARROW_ROAD = 8;
const MEDIUM_ROAD = 12;
/** 조명 태그가 이 비율 미만이면 판단 근거로 쓰지 않는다. */
const LIT_COVERAGE_MIN = 0.15;
/** 야간에 조도 요인이 갖는 배점. 주간 12 → 야간 28. */
const LIGHTING_NIGHT_BUDGET = 28;

/**
 * 점수를 공표할 최소 커버리지.
 *
 * 0.6으로 두는 이유: OSM 도로·보행로가 전혀 없는 격자(산지·미개발지)는
 * sidewalk·crosswalk·lighting 45점이 통째로 근거 없음이 되어 0.55에 머문다.
 * 그 격자는 `사고 없음 + 보호구역 없음 + 완경사` 조합으로 낮은 점수가 나와
 * **보행 인프라가 아예 없는 산비탈이 `양호`로 표시된다.** 그건 사실이 아니다.
 * 보행환경을 말하려면 최소한 보행로가 어디 있는지는 알아야 한다.
 */
export const PUBLISH_MIN_CONFIDENCE = 0.6;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * 요인 하나의 산출 결과.
 * `evidence: false`면 점수가 아니라 **판단 불가**다. confidence에서 배점만큼 깎인다.
 */
const none = (why) => ({ points: 0, evidence: false, why });
const some = (points, detail) => ({ points, evidence: true, ...detail });

// ── 요인별 산식 ─────────────────────────────────────────────────────────

/** 사고 이력 — 도로교통공단 사고다발지역 */
export function scoreAccident(records, maxYear) {
  // 지정 이력이 없다는 것은 "최근 3년 반경 100m 내 보행 사고가 지정 기준 미만"이라는
  // 실제 정보다. 데이터 부재가 아니므로 evidence는 true다.
  if (records.length === 0) {
    return some(0, { spots: 0, note: "사고다발지역 지정 이력 없음" });
  }

  let weighted = 0;
  let occ = 0;
  let death = 0;
  let severe = 0;
  let recentYear = 0;

  for (const r of records) {
    const w = Math.max(RECENCY_FLOOR, RECENCY_DECAY ** (maxYear - r.year));
    weighted += w * (r.occrrnc_cnt + SEVERITY_SE * r.se_dnv_cnt + SEVERITY_DEATH * r.dth_dnv_cnt);
    occ += r.occrrnc_cnt;
    death += r.dth_dnv_cnt;
    severe += r.se_dnv_cnt;
    recentYear = Math.max(recentYear, r.year);
  }

  const scale = Math.log1p(weighted) / Math.log1p(SEVERITY_REF);
  const points = clamp(
    ACCIDENT_BASE + (BUDGET.accident - ACCIDENT_BASE) * scale,
    0,
    BUDGET.accident,
  );

  /**
   * 표시용 지점 수는 **면적의 20% 이상이 이 격자에 걸친 지점만** 센다.
   * 폴리곤 귀퉁이가 살짝 넘어온 것까지 "사고다발지역 1곳"이라고 쓰면
   * 근거 문장이 사실보다 세진다. 점수 자체는 걸친 비율대로 이미 반영돼 있다.
   */
  const primary = new Set(records.filter((r) => (r.weight ?? 1) >= 0.2).map((r) => r.spot_cd));

  return some(points, {
    spots: primary.size,
    spotsTouching: new Set(records.map((r) => r.spot_cd)).size,
    occrrnc: occ,
    death,
    severe,
    recentYear,
    weightedSeverity: Math.round(weighted),
  });
}

/** 보차 분리 미비 — OSM 도로망 */
export function scoreSidewalk(f) {
  if (f.road_len_m === 0) {
    // 차도가 없는 격자. 보행로만 있으면 보차 혼용 위험 자체가 없다.
    if (f.footway_len_m > 0) return some(0, { note: "차도 없음 · 보행 전용 구간" });
    return none("OSM에 도로·보행로 데이터 없음");
  }

  const provision = (f.footway_len_m + f.road_with_sidewalk_len_m) / f.road_len_m;
  const explicitNo = f.road_no_sidewalk_len_m / f.road_len_m;
  const majorRatio = f.road_major_len_m / f.road_len_m;

  const deficit = clamp(1 - provision / SIDEWALK_TARGET, 0, 1);
  // 간선도로에서의 보도 부재가 이면도로보다 위험하다. 최대 20% 가산.
  const base = 0.75 * deficit + 0.25 * explicitNo;
  const points = clamp(BUDGET.sidewalk * base * (1 + 0.2 * majorRatio), 0, BUDGET.sidewalk);

  return some(points, {
    provisionRatio: Math.round(provision * 100) / 100,
    roadKm: Math.round(f.road_len_m / 100) / 10,
    footwayKm: Math.round(f.footway_len_m / 100) / 10,
    explicitNoRatio: Math.round(explicitNo * 100) / 100,
  });
}

/** 횡단보도 부족 — OSM 횡단보도·신호 노드 */
export function scoreCrosswalk(f) {
  if (f.road_len_m === 0) {
    if (f.footway_len_m > 0) return some(0, { note: "차도 없음 · 횡단 위험 해당 없음" });
    return none("OSM에 도로 데이터 없음");
  }

  const density = f.crossing_count / (f.road_len_m / 1000);
  const deficit = clamp(1 - density / CROSSING_TARGET, 0, 1);
  const unsignalized = f.crossing_count > 0 ? 1 - f.crossing_signal_count / f.crossing_count : 0;

  const points = clamp(
    BUDGET.crosswalk * (0.8 * deficit + 0.2 * unsignalized),
    0,
    BUDGET.crosswalk,
  );

  return some(points, {
    crossings: f.crossing_count,
    perKm: Math.round(density * 10) / 10,
    signalized: f.crossing_signal_count,
  });
}

/** 급경사 — SRTM 30m 표고 */
export function scoreSlope(e) {
  if (!e || e.mean_slope_pct === null) return none("표고 표본 부족");
  const points =
    BUDGET.slope * clamp((e.mean_slope_pct - SLOPE_MIN) / (SLOPE_MAX - SLOPE_MIN), 0, 1);
  return some(points, {
    meanSlopePct: e.mean_slope_pct,
    maxSlopePct: e.max_slope_pct,
    reliefM: e.relief_m,
  });
}

/** 어린이보호구역 — 공공데이터포털 표준데이터 (전수) */
export function scoreSchoolZone(zones) {
  if (zones.length === 0) return some(0, { count: 0, note: "보호구역 없음" });

  const widths = zones.map((z) => z.road_width_m).filter((w) => w > 0);
  const minWidth = widths.length ? Math.min(...widths) : null;
  const widthFactor =
    minWidth === null ? 0 : minWidth <= NARROW_ROAD ? 1 : minWidth <= MEDIUM_ROAD ? 0.5 : 0;

  // 보호구역이 2곳 이상이면 어린이 통행이 집중되는 구간으로 본다.
  const points = clamp(7 * Math.min(1, zones.length / 2) + 5 * widthFactor, 0, BUDGET.school_zone);

  return some(points, {
    count: zones.length,
    minWidthM: minWidth,
    facilities: zones.slice(0, 3).map((z) => z.facility_name),
  });
}

/**
 * 야간 조도 — OSM `lit` 태그
 *
 * ⚠ 이 요인은 근거가 가장 약하다. OSM 조명 태그는 성남 도로의 일부에만
 * 붙어 있어 대부분의 격자에서 `근거 없음`이 된다. 전국보안등정보표준데이터를
 * 적재하면 이 함수만 교체하면 된다.
 */
export function scoreLighting(f) {
  const litTotal = f.road_lit_yes_len_m + f.road_lit_no_len_m;

  /**
   * 분모에 보행로를 포함한다. 수집 단계에서 `lit` 태그를 차도와 보행로 양쪽에서
   * 모으므로, 분모를 차도로만 두면 보행로가 많은 격자에서 커버리지가 1을 넘고
   * 비율의 의미가 깨진다. 야간 보행에는 보행로 조명이 오히려 더 직접적이다.
   */
  const totalLen = f.road_len_m + f.footway_len_m;
  if (totalLen === 0) return none("OSM에 도로·보행로 데이터 없음");

  const coverage = litTotal / totalLen;
  if (coverage < LIT_COVERAGE_MIN) {
    return none(`조명 태그 커버리지 ${Math.round(coverage * 100)}% — 판단 불가`);
  }

  const darkRatio = f.road_lit_no_len_m / litTotal;
  return some(BUDGET.lighting * darkRatio, {
    coverage: Math.round(coverage * 100) / 100,
    darkRatio: Math.round(darkRatio * 100) / 100,
    lamps: f.lamp_count,
  });
}

// ── 합산 ────────────────────────────────────────────────────────────────

/**
 * 요인 결과들을 점수·신뢰도·기여도로 합친다.
 *
 * confidence는 "모델이 얼마나 확신하는가"가 아니라 **근거 데이터가 격자를
 * 얼마나 덮는가**다. 근거가 있는 요인의 배점 합을 100으로 나눈 값이다.
 */
export function combine(factors) {
  const components = {};
  let coveredBudget = 0;

  for (const [key, result] of Object.entries(factors)) {
    // 근거가 없는 요인은 점수에 넣지 않는다. 0점과 판단 불가는 다르다.
    components[key] = result.evidence ? Math.round(result.points) : 0;
    if (result.evidence) coveredBudget += BUDGET[key];
  }
  for (const key of Object.keys(UNMEASURED)) components[key] = 0;

  /**
   * score는 **반올림된 기여도의 합**이다.
   * 원값을 더한 뒤 반올림하면 화면의 기여도 막대 합계와 점수가 1~2점
   * 어긋난다. "왜 이 점수인가"를 기여도로 설명하는 화면(§5.3)에서
   * 그 불일치는 곧바로 신뢰 문제가 된다.
   */
  const score = Object.values(components).reduce((a, b) => a + b, 0);
  const confidence = coveredBudget / 100;

  // 야간: 조도 배점을 12 → 28로 확대한다. 근거가 없으면 확대할 수 없다.
  const lighting = factors.lighting;
  const nightScore = lighting.evidence
    ? score - components.lighting + components.lighting * (LIGHTING_NIGHT_BUDGET / BUDGET.lighting)
    : score;

  return {
    score: clamp(score, 0, 100),
    scoreNight: Math.round(clamp(nightScore, 0, 100)),
    confidence: Math.round(confidence * 100) / 100,
    components,
    nightBasis: lighting.evidence ? "조명 실측 반영" : "조명 근거 없음 — 주간과 동일",
  };
}

export const MODEL_VERSION = "v2.0-rule";
