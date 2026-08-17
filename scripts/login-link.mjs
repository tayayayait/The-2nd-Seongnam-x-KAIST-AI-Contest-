/**
 * 검증용 일회용 로그인 링크 발급 — Phase 8 실측 준비
 *
 * **왜 이렇게 하나:** 관리자 화면(§9.5)은 세션이 있어야 열린다. 그렇다고
 * 비밀번호를 폼에 입력하는 방식은 쓰지 않는다. Admin API의 magiclink는
 * 비밀번호 없이 세션을 만들 수 있고, **1회용이며 곧 만료된다.**
 *
 * ⚠ service_role 키는 절대 출력하지 않는다. 링크만 출력한다.
 *   링크 자체가 로그인 수단이므로 공유하지 말 것.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/login-link.mjs <이메일>
 */
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;
const email = process.argv[2];
const redirectTo = process.argv[3] ?? "http://localhost:8080/admin";

if (!TOKEN || !REF || !email) {
  console.error("SUPABASE_ACCESS_TOKEN, PROJECT_REF, 이메일이 필요합니다.");
  process.exit(1);
}

// 1) 프로젝트 API 키를 가져온다. service_role 키는 변수에만 두고 출력하지 않는다.
const keyRes = await fetch(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, {
  headers: { Authorization: `Bearer ${TOKEN}` },
});
if (!keyRes.ok) {
  console.error(`API 키 조회 실패 (${keyRes.status}): ${(await keyRes.text()).slice(0, 200)}`);
  process.exit(1);
}
const keys = await keyRes.json();
const serviceKey = keys.find((k) => k.name === "service_role")?.api_key;
if (!serviceKey) {
  console.error(
    "service_role 키를 찾지 못했습니다. 사용 가능한 키:",
    keys.map((k) => k.name).join(", "),
  );
  process.exit(1);
}

// 2) 비밀번호 없이 일회용 로그인 링크를 만든다.
const linkRes = await fetch(`https://${REF}.supabase.co/auth/v1/admin/generate_link`, {
  method: "POST",
  headers: {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ type: "magiclink", email, options: { redirect_to: redirectTo } }),
});

const text = await linkRes.text();
if (!linkRes.ok) {
  console.error(`링크 발급 실패 (${linkRes.status}): ${text.slice(0, 300)}`);
  process.exit(1);
}

const data = JSON.parse(text);
console.log("일회용 로그인 링크 (1회 사용 후 만료 · 공유 금지):");
console.log(data.action_link);
