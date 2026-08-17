/**
 * Supabase Management API로 SQL 파일을 순서대로 적용한다.
 *
 * CLI(`supabase db push`)를 쓰지 못하는 이유: CLI 2.114.0이 신형 액세스 토큰
 * 포맷(`sbp_v0_…`)을 거부한다("Must be like sbp_0102...1920").
 * Management API의 /database/query 엔드포인트는 같은 토큰을 그대로 받는다.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/apply-sql.mjs <파일...>
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;

if (!TOKEN || !REF) {
  console.error("SUPABASE_ACCESS_TOKEN 과 PROJECT_REF 가 필요합니다.");
  process.exit(1);
}

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("적용할 SQL 파일을 인자로 주세요.");
  process.exit(1);
}

async function runSql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query }),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

let failed = false;

for (const file of files) {
  const sql = readFileSync(file, "utf8");
  process.stdout.write(`\n▶ ${basename(file)} (${sql.length.toLocaleString()}자) … `);

  const result = await runSql(sql);

  if (result.ok) {
    console.log("성공");
  } else {
    failed = true;
    console.log(`실패 (HTTP ${result.status})`);
    console.log("  " + result.text.slice(0, 600));
    // 순서 의존이므로 첫 실패에서 멈춘다. 뒤 마이그레이션이 앞을 전제하기 때문이다.
    break;
  }
}

process.exit(failed ? 1 : 0);
