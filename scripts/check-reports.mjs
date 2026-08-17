/**
 * 제보·AI 분석 결과 점검 — Phase 7 §5.4 DoD 확인용
 *
 * Gemini 분류가 실제로 DB에 채워졌는지 본다. 화면은 분석 실패를 `pending`으로
 * 삼키므로(§5.4) **화면만 봐서는 성공·실패를 구분할 수 없다.** DB를 직접 본다.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/check-reports.mjs
 */
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;

if (!TOKEN || !REF) {
  console.error("SUPABASE_ACCESS_TOKEN, PROJECT_REF가 필요합니다.");
  process.exit(1);
}

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const rows = await q(`
  select report_no, status, hazard_type, urgency,
         ai_category, severity, ai_summary,
         photo_url is not null as has_photo,
         cell_id, address, created_at
  from public.citizen_report
  order by created_at desc
  limit 10;
`);

console.log(`제보 ${rows.length}건 (최신순)\n`);
for (const r of rows) {
  console.log(`[${r.report_no ?? "번호없음"}] ${r.status} · ${r.hazard_type} · ${r.urgency}`);
  console.log(`  위치     : ${r.address ?? "-"} (${r.cell_id ?? "격자없음"})`);
  console.log(`  사진     : ${r.has_photo ? "업로드됨" : "없음"}`);
  console.log(`  AI 분류  : ${r.ai_category ?? "(미분석)"}`);
  console.log(`  심각도   : ${r.severity ?? "-"}`);
  console.log(`  AI 요약  : ${r.ai_summary ?? "(없음)"}`);
  console.log(`  생성     : ${r.created_at}`);
  console.log();
}

const buckets = await q(`
  select
    count(*) total,
    count(ai_category) with_category,
    count(severity) with_severity,
    count(ai_summary) with_summary
  from public.citizen_report;
`);
const b = buckets[0];
console.log(
  `요약 — 전체 ${b.total} / 분류 ${b.with_category} / 심각도 ${b.with_severity} / 요약 ${b.with_summary}`,
);
