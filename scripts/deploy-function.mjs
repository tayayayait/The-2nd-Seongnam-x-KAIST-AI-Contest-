/**
 * Edge Function 배포 — Management API 우회 (F24·F39)
 *
 * 왜 CLI를 안 쓰나: Supabase CLI 2.114.0이 신형 액세스 토큰(`sbp_v0_…`)을
 * `LegacyInvalidAccessTokenError`로 거부한다 (F24). `scripts/apply-sql.mjs`와
 * 같은 이유로 Management API를 직접 부른다.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/deploy-function.mjs analyze-report
 */
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;
const slug = process.argv[2];

if (!TOKEN || !REF || !slug) {
  console.error("SUPABASE_ACCESS_TOKEN, PROJECT_REF, 그리고 함수 slug가 필요합니다.");
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const entry = join(root, "supabase", "functions", slug, "index.ts");
const source = await readFile(entry, "utf8");

const base = `https://api.supabase.com/v1/projects/${REF}/functions`;
const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

/*
 * 이 함수는 호출자의 JWT로 제보 소유자를 확인한다(index.ts의 auth.getUser()).
 * 따라서 플랫폼 단계에서도 JWT를 요구하게 둔다 — 익명 호출을 막는 1차 방어선이다.
 */
const payload = { slug, name: slug, body: source, verify_jwt: true };

// 이미 있으면 갱신, 없으면 생성.
const existing = await fetch(`${base}/${slug}`, { headers });
const isUpdate = existing.status === 200;

const res = await fetch(isUpdate ? `${base}/${slug}` : base, {
  method: isUpdate ? "PATCH" : "POST",
  headers,
  body: JSON.stringify(payload),
});

const text = await res.text();
if (!res.ok) {
  console.error(`배포 실패 (${res.status}): ${text.slice(0, 500)}`);
  process.exit(1);
}

const info = JSON.parse(text);
console.log(
  `${isUpdate ? "갱신" : "생성"} 완료: ${info.slug} (version ${info.version}, status ${info.status})`,
);
console.log(`엔드포인트: https://${REF}.supabase.co/functions/v1/${info.slug}`);
