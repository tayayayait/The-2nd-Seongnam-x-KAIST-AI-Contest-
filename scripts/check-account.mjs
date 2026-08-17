/**
 * 계정 상태 점검 — Phase 8 실측 준비
 *
 * 관리자 화면(§9.5)은 `user_roles`에 admin 행이 있어야 열린다.
 * **비밀번호 없이** 계정 존재 여부와 역할만 확인한다 — 로그인은 사용자가 직접 한다.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/check-account.mjs <이메일>
 */
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;
const email = process.argv[2];

if (!TOKEN || !REF || !email) {
  console.error("SUPABASE_ACCESS_TOKEN, PROJECT_REF, 이메일이 필요합니다.");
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

const safe = email.replace(/'/g, "''");

const account = await q(`
  select u.id, u.email, u.created_at, u.email_confirmed_at is not null as confirmed,
         u.last_sign_in_at
  from auth.users u
  where lower(u.email) = lower('${safe}');
`);

if (account.length === 0) {
  console.log(`계정 없음: ${email}`);
  console.log("→ 앱의 /auth 화면에서 직접 가입해 주세요.");
  process.exit(0);
}

const user = account[0];
console.log("계정:", user.email);
console.log("  id           :", user.id);
console.log(
  "  이메일 확인  :",
  user.confirmed ? "완료" : "미완료 ⚠ (확인 전이면 로그인이 막힐 수 있음)",
);
console.log("  마지막 로그인:", user.last_sign_in_at ?? "없음");

const roles = await q(`select role from public.user_roles where user_id = '${user.id}';`);
console.log("  역할         :", roles.length ? roles.map((r) => r.role).join(", ") : "(없음)");
console.log(
  roles.some((r) => r.role === "admin")
    ? "\n→ 관리자 권한 있음. /admin 접근 가능."
    : "\n→ 관리자 권한 없음. /admin은 '접근 권한이 없습니다.'로 막힌다.",
);

const reports = await q(`
  select count(*) total,
         count(ai_category) analyzed,
         count(*) filter (where status = 'received') received
  from public.citizen_report where user_id = '${user.id}';
`);
const r = reports[0];
console.log(
  `\n이 계정의 제보: ${r.total}건 (AI 분석 완료 ${r.analyzed}건 / 접수 상태 ${r.received}건)`,
);
