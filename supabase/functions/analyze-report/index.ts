/**
 * analyze-report — 시민 제보 사진 AI 분류
 * 근거: 구현설계서 §6.2, 상세서 §5.4, §9.3
 *
 * **절대 규칙 (상세서 §5.4):**
 *   AI 분석이 실패하거나 타임아웃해도 **제보 자체는 성공으로 남긴다.**
 *   그래서 이 함수는 Gemini 실패 시 5xx를 던지지 않고 200 + { status: 'pending' }을 반환한다.
 *   사용자 입력이 유실된 인상을 주면 안 되기 때문이다.
 *
 * 보안:
 *   - GEMINI_API_KEY는 이 함수 안에서만 쓴다. 프론트엔드에 두지 않는다.
 *   - 호출자가 해당 제보의 소유자인지 검증한다. 타인 제보를 분석시킬 수 없다.
 *
 * ⚠ **import를 하나도 쓰지 않는다 (F40).**
 *   `jsr:@supabase/supabase-js`를 쓰면 Management API 배포에서 부팅이 실패한다 —
 *   그 경로는 `--no-remote`로 실행돼 원격 스펙파이어를 해석하지 못한다.
 *   CLI 배포(eszip 번들)는 되지만, CLI가 이 프로젝트의 액세스 토큰 형식(`sbp_v0_…`)을
 *   거부한다(F24). 두 경로 모두에서 배포되려면 의존성이 없어야 한다.
 *   필요한 것은 REST 호출 네 번뿐이라 SDK를 쓸 이유도 크지 않다.
 */

const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash";
const GEMINI_TIMEOUT_MS = 20_000;

/** §5.4 위험 유형 8종. 모델이 자유 문자열을 뱉어도 이 중 하나로 정규화한다. */
const CATEGORIES = [
  "no_sidewalk",
  "blocked",
  "broken_road",
  "no_light",
  "illegal_parking",
  "no_crosswalk",
  "blind_spot",
  "etc",
] as const;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function normalizeCategory(raw: unknown): string {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  return (CATEGORIES as readonly string[]).includes(value) ? value : "etc";
}

function normalizeSeverity(raw: unknown): number | null {
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : null;
}

const PROJECT_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

/** service_role로 REST/Storage를 부를 때의 공통 헤더. RLS를 우회한다. */
const adminHeaders = {
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
};

/** 호출자의 JWT로 신원을 확인한다. 실패하면 null. */
async function getCallerId(authHeader: string): Promise<string | null> {
  const res = await fetch(`${PROJECT_URL}/auth/v1/user`, {
    headers: {
      apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? SERVICE_KEY,
      Authorization: authHeader,
    },
  });
  if (!res.ok) return null;
  const user = await res.json();
  return typeof user?.id === "string" ? user.id : null;
}

interface ReportRow {
  id: string;
  user_id: string;
  status: string;
}

async function fetchReport(reportId: string): Promise<ReportRow | null> {
  const query = `id=eq.${encodeURIComponent(reportId)}&select=id,user_id,status`;
  const res = await fetch(`${PROJECT_URL}/rest/v1/citizen_report?${query}`, {
    headers: adminHeaders,
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows.length > 0 ? (rows[0] as ReportRow) : null;
}

async function downloadPhoto(path: string): Promise<Uint8Array | null> {
  // 경로 세그먼트마다 인코딩한다. 슬래시는 그대로 두어야 한다.
  const safe = path.split("/").map(encodeURIComponent).join("/");
  const res = await fetch(`${PROJECT_URL}/storage/v1/object/reports/${safe}`, {
    headers: adminHeaders,
  });
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

async function patchReport(reportId: string, patch: Record<string, unknown>): Promise<void> {
  await fetch(`${PROJECT_URL}/rest/v1/citizen_report?id=eq.${encodeURIComponent(reportId)}`, {
    method: "PATCH",
    headers: { ...adminHeaders, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify(patch),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Unauthorized" }, 401);

  let reportId: string;
  let photoPath: string;
  try {
    const body = await req.json();
    reportId = String(body.reportId ?? "");
    photoPath = String(body.photoPath ?? "");
    if (!reportId || !photoPath) throw new Error("missing fields");
  } catch {
    return json({ error: "잘못된 요청입니다." }, 400);
  }

  // 1) 호출자 신원 확인
  const userId = await getCallerId(authHeader);
  if (!userId) return json({ error: "Unauthorized" }, 401);

  // 2) 소유권 검증. 타인 제보에 대한 분석 요청은 404로 돌려보낸다(§9.5).
  const report = await fetchReport(reportId);
  if (!report || report.user_id !== userId) {
    return json({ error: "요청을 처리할 수 없습니다." }, 404);
  }

  const geminiKey = Deno.env.get("GEMINI_API_KEY");
  if (!geminiKey) {
    // 키 미설정도 "분석 대기 중"으로 처리한다. 제보를 실패시키지 않는다.
    return json({ status: "pending" });
  }

  try {
    // 3) 블러 처리된 사진만 내려받는다. 원본은 애초에 업로드되지 않는다(§1.4).
    const bytes = await downloadPhoto(photoPath);
    if (!bytes) throw new Error("download failed");

    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    const b64 = btoa(binary);

    // 4) Gemini 구조화 출력. temperature 0으로 재현성을 확보한다.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${geminiKey}`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text:
                    "성남시 생활도로의 보행 위험 제보 사진입니다. " +
                    `위험 유형을 다음 중 하나로 분류하세요: ${CATEGORIES.join(", ")}. ` +
                    "심각도는 1(경미)~5(즉시 조치)로 매기고, 요약은 한 문장 한국어로 작성하세요. " +
                    "사진에서 판단할 수 없으면 category는 etc, severity는 1로 하세요.",
                },
                { inline_data: { mime_type: "image/jpeg", data: b64 } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0,
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                category: { type: "STRING" },
                severity: { type: "INTEGER" },
                summary: { type: "STRING" },
              },
              required: ["category", "severity", "summary"],
            },
          },
        }),
      },
    );
    clearTimeout(timer);

    if (!res.ok) throw new Error(`gemini ${res.status}`);

    const payload = await res.json();
    const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("empty response");

    const parsed = JSON.parse(text);
    const category = normalizeCategory(parsed.category);
    const severity = normalizeSeverity(parsed.severity);
    const summary = String(parsed.summary ?? "").slice(0, 300);

    // 5) 결과 반영. 아직 접수 상태일 때만 확인중으로 넘긴다.
    //    관리자가 이미 상태를 바꿨다면 덮어쓰지 않는다.
    const update: Record<string, unknown> = {
      ai_category: category,
      ai_summary: summary,
    };
    if (severity !== null) update.severity = severity;
    if (report.status === "received") update.status = "reviewing";

    await patchReport(reportId, update);

    return json({ status: "done", category, severity, summary });
  } catch (err) {
    // §5.4 — 여기서 5xx를 던지면 프론트가 제보 전체를 실패로 처리한다.
    // 절대 그렇게 하지 않는다. 제보는 received 상태로 남고 화면은 `분석 대기 중`을 보여준다.
    console.error("analyze-report failed:", err);
    return json({ status: "pending" });
  }
});
