/**
 * 마이그레이션 적용 결과 검증 — Phase 3 DoD
 * 각 항목은 계획서의 DoD 체크리스트와 1:1 대응한다.
 */
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;

async function q(sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  if (!res.ok) return { error: text.slice(0, 260) };
  try {
    return { rows: JSON.parse(text) };
  } catch {
    return { raw: text.slice(0, 200) };
  }
}

const checks = [
  ["격자 수 · 구별 분포", `select gu, count(*) n from risk_grid group by gu order by gu;`],
  [
    "행정동 교정 확인 (SN-1216)",
    `select cell_id, gu, dong from risk_grid where cell_id='SN-1216';`,
  ],
  ["PostGIS geom NOT NULL", `select count(*) total, count(geom) with_geom from risk_grid;`],
  [
    "route_risk() 실행",
    `select weighted_score, max_cell_score, total_length_m, scored_length_m, unknown_length_m, jsonb_array_length(top_factors) factors
     from route_risk('{"type":"LineString","coordinates":[[127.130,37.440],[127.145,37.450]]}'::jsonb, false);`,
  ],
  ["접수번호 트리거 형식", `select public.assign_report_no is not null as fn_exists;`],
  [
    "상태 전이 트리거 존재",
    `select tgname from pg_trigger where tgname in ('citizen_report_status_guard','citizen_report_assign_no') order by tgname;`,
  ],
  ["Storage 버킷", `select id, public, file_size_limit from storage.buckets order by id;`],
  [
    "storage.objects 정책",
    `select policyname from pg_policies where schemaname='storage' and tablename='objects' order by policyname;`,
  ],
  [
    "cctv_analysis RLS (관리자 전용)",
    `select policyname, cmd from pg_policies where tablename='cctv_analysis';`,
  ],
  [
    "citizen_report 확장 컬럼",
    `select column_name from information_schema.columns
     where table_name='citizen_report' and column_name in ('urgency','ai_category','severity','ai_summary','report_no')
     order by column_name;`,
  ],
];

for (const [name, sql] of checks) {
  const r = await q(sql);
  const body = r.error ? `❌ ${r.error}` : JSON.stringify(r.rows ?? r.raw);
  console.log(`\n■ ${name}\n  ${body}`);
}
