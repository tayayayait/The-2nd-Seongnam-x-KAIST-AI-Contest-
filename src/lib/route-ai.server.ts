/**
 * 경로 선택 AI — 상세서 §5.2 / 계획서 §3.2
 *
 * **AI는 경로를 만들지 않는다. 이미 검증된 후보 중에서 고르기만 한다.**
 *
 * 후보는 전부 `route-provider.ts`의 ①~⑤를 통과한 것들이다 — 격자 A*가 만들고,
 * TMAP이 실제 보행 도로망으로 그리고, 우회 한도·이격 비율·노출도 게이트가 걸러낸
 * 뒤에야 여기 온다. 그래서 모델이 무엇을 고르든 **지도에 그려지는 선은 항상
 * 공공데이터로 검증된 기하**다. 모델이 좌표를 만들거나 순서를 바꿀 여지가 없다.
 *
 * 왜 굳이 AI가 고르는가: 안전은 축이 하나가 아니다. 사고다발지역 통과 수·격자
 * 위험도·보도 확보·경사·야간 조도·소요 시간이 서로 어긋날 때 무엇을 앞에 둘지는
 * 고정 임계값으로 표현하기 어렵다. 기존 파레토 필터는 "지배당하지 않는 후보"까지만
 * 알려 주고 그 안에서의 우열은 `safetyOf` 한 줄에 맡겼다. 그 한 줄을 모델의
 * 종합 비교로 바꾸되, **검증 범위 밖으로는 한 발도 못 나가게** 묶는다.
 *
 * ⚠ **서버 전용이다.** `GEMINI_API_KEY`에는 VITE_ 접두어가 없으므로 클라이언트
 *   번들에 들어가지 않는다. 키는 핸들러 안에서만 읽는다.
 *
 * ⚠ **이 파일을 `src/lib/server/`로 옮기지 말 것 (계획서 F30).**
 *   빌드 프리셋이 `**\/server\/**`를 클라이언트 그래프에서 차단한다.
 *   `createServerFn`이어도 500이 난다. 근거는 `tmap.server.ts` 머리말 참조.
 *
 * ⚠ **좌표·주소·장소명을 모델에 보내지 않는다.**
 *   README 개인정보 규칙: "이동 경로·현재 위치를 저장하지 않는다." 저장하지
 *   않기로 한 것을 외부 API로 내보내면 규칙이 무의미해진다. 넘기는 것은
 *   집계 지표뿐이고, 그것만으로 비교에 필요한 정보는 전부 들어 있다.
 */
import { createServerFn } from "@tanstack/react-start";

/** 모델에 넘기는 후보 1개의 집계 지표. 좌표·주소·라벨은 포함하지 않는다. */
export interface RouteCandidateMetrics {
  /** 호출부의 경로 id. 모델에는 익명 별칭으로 바꿔서 전달한다(아래 참조). */
  id: string;
  durationMin: number;
  distanceM: number;
  /** `route_risk()`의 거리 가중 평균 위험도 (0~100, 낮을수록 안전) */
  weightedScore: number | null;
  /** 위험 지점 노출 벌점. `weighted_score`와 같은 눈금. null이면 원천 데이터 없음 */
  exposurePenalty: number | null;
  /** 경로가 통과·근접하는 사고다발지역 수. null이면 판정 불가 */
  accidentZones: number | null;
  /** 그중 구역 경계 안쪽까지 들어간 수 */
  accidentPassedThrough: number | null;
  schoolZones: number | null;
  /** 8대 요인별 거리 가중 점수 (배점 합 100) */
  components: Record<string, number>;
  /** 데이터 없음·저신뢰로 점수 산출에서 제외된 길이(m) (§9.4) */
  unknownLengthM: number;
  /** TMAP 대신 격자 기하를 쓴 경우 true (§9.3) */
  approximate: boolean;
}

export interface RouteAiChoice {
  /** `안전 우선`으로 고른 후보 id */
  safestId: string;
  /** `균형`으로 고른 후보 id. 절충안이 실제로 없으면 null */
  balancedId: string | null;
  safestReason: string;
  balancedReason: string | null;
  /** 카드 위 배너에 한 줄로 붙일 종합 비교 */
  summary: string;
}

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";
const DEFAULT_MODEL = "gemini-3.5-flash";

/**
 * 응답 대기 상한.
 *
 * §5.2가 3초에 취소 버튼을 내보내는 화면이다. 여기서 20초(제보 분석과 같은 값)를
 * 쓰면 경로가 나온 뒤에도 카드가 한참 안 뜬다. 8초를 넘기면 기다리는 것보다
 * 결정론적 라벨을 즉시 보여주는 편이 낫다 — 폴백해도 사용자가 잃는 것은
 * 라벨 배분의 정교함뿐이고, 경로와 점수는 그대로다.
 */
const TIMEOUT_MS = 8000;

/** 비교가 성립하는 최소 후보 수. 1개면 고를 것이 없다. */
const MIN_CANDIDATES = 2;
/** 후보 상한. 파이프라인상 최대 5개(기준 1 + 변형 4)라 여유값이다. */
const MAX_CANDIDATES = 6;

/** 화면에 그대로 붙는 문장이라 길이를 코드에서 막는다. */
const MAX_REASON_LEN = 90;
const MAX_SUMMARY_LEN = 140;

/**
 * 8대 요인 중 모델에 넘길 것. 값이 항상 0인 미측정 요인
 * (`visibility`·`sidewalk_blocked`)은 뺀다 — 근거 없는 항목을 표에 실으면
 * 모델이 "0이므로 안전하다"로 읽는다. 근거 없음은 0점이 아니다(§9.4).
 */
const FACTOR_KEYS = ["accident", "sidewalk", "crosswalk", "slope", "lighting", "school_zone"];

const FACTOR_LABEL: Record<string, string> = {
  accident: "사고이력",
  sidewalk: "인도없음",
  crosswalk: "횡단보도미설치",
  slope: "급경사",
  lighting: "야간조도",
  school_zone: "어린이보호구역",
};

/**
 * 모델이 보는 후보 1행.
 *
 * ⚠ **id를 익명 별칭(R1·R2…)으로 바꾼다.** 호출부의 id는 `안전 우선-0`처럼
 *   격자 단계의 라벨이 박혀 있다. 그대로 넘기면 모델이 지표가 아니라 이름을
 *   보고 고른다 — 그러면 이 단계가 아무 일도 하지 않으면서 한 일이 있는 척한다.
 */
interface PromptRow {
  id: string;
  소요분: number;
  거리m: number;
  격자위험도: number | string;
  위험지점벌점: number | string;
  사고다발지역수: number | string;
  사고다발지역관통수: number | string;
  어린이보호구역수: number | string;
  요인점수: Record<string, number>;
  분석부족구간m: number;
  기하: "실측도로" | "격자근사";
}

const clampText = (raw: unknown, max: number): string =>
  String(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

function toPromptRow(c: RouteCandidateMetrics, alias: string): PromptRow {
  const factors: Record<string, number> = {};
  for (const key of FACTOR_KEYS) {
    const v = Math.round(Number(c.components[key] ?? 0));
    if (v > 0) factors[FACTOR_LABEL[key] ?? key] = v;
  }

  // 판정 불가는 0이 아니라 `모름`으로 넘긴다. 둘을 섞으면 데이터가 없는 경로가
  // 가장 안전한 경로로 둔갑한다 (`route-exposure.ts` 머리말과 같은 이유).
  const orUnknown = (v: number | null) => (v === null ? "모름" : v);

  return {
    id: alias,
    소요분: c.durationMin,
    거리m: Math.round(c.distanceM),
    격자위험도: c.weightedScore === null ? "모름" : Math.round(c.weightedScore * 10) / 10,
    위험지점벌점: orUnknown(
      c.exposurePenalty === null ? null : Math.round(c.exposurePenalty * 10) / 10,
    ),
    사고다발지역수: orUnknown(c.accidentZones),
    사고다발지역관통수: orUnknown(c.accidentPassedThrough),
    어린이보호구역수: orUnknown(c.schoolZones),
    요인점수: factors,
    분석부족구간m: Math.round(c.unknownLengthM),
    기하: c.approximate ? "격자근사" : "실측도로",
  };
}

const INSTRUCTION = [
  "당신은 성남시 보행 안전 경로를 비교하는 분석가입니다.",
  "아래 후보는 격자 A* 탐색과 TMAP 보행 도로망으로 이미 생성되고 공공데이터로 검증된 경로들입니다.",
  "새 경로를 만들거나 지표를 추정하지 말고, 주어진 id 중에서만 고르십시오.",
  "",
  "[지표 읽는 법]",
  "- 격자위험도: 0~100, 낮을수록 안전. 500m 격자 평균이라 지점 하나의 위험은 희석된다.",
  "- 위험지점벌점: 경로가 실제로 통과·근접하는 사고다발지역·어린이보호구역의 벌점 합. 격자위험도와 같은 눈금이며 낮을수록 안전.",
  "- 사고다발지역관통수: 구역 경계 안쪽을 실제로 지나는 수. 가장 무겁게 본다.",
  "- 요인점수: 배점 합 100 기준의 요인별 기여도. 값이 클수록 그 요인이 나쁘다.",
  "- `모름`은 0이 아니라 판정 불가다. 안전하다는 근거로 쓰지 않는다.",
  "",
  "[우선순위]",
  "1. 사고다발지역관통수, 2. 위험지점벌점, 3. 격자위험도,",
  "4. 인도없음·급경사·야간조도 등 요인점수, 5. 같은 조건이면 소요분이 짧은 쪽.",
  "",
  "[고를 것]",
  "- safest_id: 보행 안전이 가장 높은 경로. 시간이 다소 늘어도 된다.",
  "- balanced_id: 안전과 시간의 절충안. safest_id보다 빠르면서 shortest_id보다 안전한 경로가",
  '  실제로 있을 때만 고른다. 없으면 빈 문자열("")을 넣는다. 억지로 만들지 않는다.',
  "- shortest_id는 이미 알고리즘이 정했다. balanced_id로 고르지 않는다.",
  "",
  "[근거 작성]",
  "- 표에 있는 수치만 인용한다. 표에 없는 사실(도로명·주변 시설·통행량 등)을 지어내지 않는다.",
  "- 각 근거는 한국어 한 문장, 60자 이내. 단정 대신 사실 서술로 쓴다.",
  "- summary는 두 경로의 차이를 한 문장으로 요약한다.",
  "- 문장 안에 R1·R2 같은 id를 쓰지 않는다. `이 경로`·`최단 경로`처럼 풀어 쓴다.",
].join("\n");

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    safest_id: { type: "STRING" },
    balanced_id: { type: "STRING" },
    safest_reason: { type: "STRING" },
    balanced_reason: { type: "STRING" },
    summary: { type: "STRING" },
  },
  required: ["safest_id", "balanced_id", "safest_reason", "balanced_reason", "summary"],
} as const;

/**
 * 검증된 후보 중에서 `안전 우선`·`균형`을 고른다.
 *
 * **실패해도 예외를 던지지 않고 null을 돌려준다** (§9.3). 호출부는 null을 받으면
 * 기존 결정론적 라벨링으로 넘어간다 — AI가 없어도 화면은 완전히 동작한다.
 * 키 미설정·타임아웃·스키마 위반·존재하지 않는 id가 전부 같은 경로로 처리된다.
 */
export const selectRouteWithAi = createServerFn({ method: "POST" })
  .inputValidator(
    (input: {
      candidates: RouteCandidateMetrics[];
      /** 야간이면 조도 배점이 12→28로 커진다. 모델에게 맥락으로 알려 준다. */
      night: boolean;
      /** 알고리즘이 이미 정한 최단 경로 id. 모델이 균형으로 고르지 못하게 막는 데 쓴다. */
      shortestId: string;
    }) => input,
  )
  .handler(async ({ data }): Promise<RouteAiChoice | null> => {
    const key = process.env["GEMINI_API_KEY"];
    if (!key) return null;

    const candidates = data.candidates.slice(0, MAX_CANDIDATES);
    if (candidates.length < MIN_CANDIDATES) return null;

    // 익명 별칭 ↔ 실제 id 사상. 응답을 되돌릴 때 이 표만 신뢰한다.
    const toReal = new Map<string, string>();
    const toAlias = new Map<string, string>();
    candidates.forEach((c, i) => {
      const alias = `R${i + 1}`;
      toReal.set(alias, c.id);
      toAlias.set(c.id, alias);
    });

    const rows = candidates.map((c) => toPromptRow(c, toAlias.get(c.id)!));
    const shortestAlias = toAlias.get(data.shortestId) ?? null;

    const prompt = [
      INSTRUCTION,
      "",
      `시간대: ${data.night ? "야간(19~06시, 조도 배점 가중)" : "주간"}`,
      shortestAlias ? `shortest_id: ${shortestAlias}` : "shortest_id: (없음)",
      "후보:",
      JSON.stringify(rows, null, 1),
    ].join("\n");

    const model = process.env["GEMINI_MODEL"] ?? DEFAULT_MODEL;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
      const res = await fetch(
        `${ENDPOINT}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
        {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            // temperature 0 — 같은 후보에 같은 라벨이 나와야 한다. 새로고침마다
            // `안전 우선`이 바뀌면 사용자는 둘 중 무엇도 믿지 않는다.
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
              responseSchema: RESPONSE_SCHEMA,
            },
          }),
        },
      );

      if (!res.ok) return null;

      const payload = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!text) return null;

      const parsed = JSON.parse(text) as Record<string, unknown>;

      const safestId = toReal.get(String(parsed["safest_id"] ?? "").trim());
      if (!safestId) return null; // 없는 id를 골랐으면 통째로 폐기한다.

      const rawBalanced = String(parsed["balanced_id"] ?? "").trim();
      const balancedId =
        rawBalanced === "" || rawBalanced.toLowerCase() === "null"
          ? null
          : (toReal.get(rawBalanced) ?? null);

      /*
       * 근거 문장에 남은 별칭을 사람이 읽는 말로 되돌린다.
       * 어느 별칭이 어떤 역할을 맡았는지는 **지금 확정된다** — 그래서 이 사상은
       * 프롬프트를 만들 때가 아니라 응답을 받은 뒤에야 만들 수 있다.
       */
      const roles = new Map<string, string>();
      const nameOf = (real: string | null | undefined, name: string) => {
        if (!real) return;
        const alias = toAlias.get(real);
        if (alias && !roles.has(alias)) roles.set(alias, name);
      };
      nameOf(safestId, "안전 우선 경로");
      nameOf(balancedId, "균형 경로");
      nameOf(data.shortestId, "최단 경로");

      const humanize = (t: string) => t.replace(/\bR\d+\b/g, (m) => roles.get(m) ?? "다른 후보");

      const safestReason = humanize(clampText(parsed["safest_reason"], MAX_REASON_LEN));
      const balancedReason = balancedId
        ? humanize(clampText(parsed["balanced_reason"], MAX_REASON_LEN)) || null
        : null;

      return {
        safestId,
        balancedId,
        safestReason,
        balancedReason,
        summary: humanize(clampText(parsed["summary"], MAX_SUMMARY_LEN)),
      };
    } catch {
      // §9.3 — 공급자 실패는 예외로 던지지 않는다. 호출부가 폴백을 결정한다.
      return null;
    } finally {
      clearTimeout(timer);
    }
  });
