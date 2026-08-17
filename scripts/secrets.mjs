/**
 * Edge Function 시크릿 조회·설정 — Management API 우회 (F24)
 *
 * CLI(`supabase secrets set`)를 쓰지 못하는 이유는 apply-sql.mjs와 같다:
 * CLI 2.114.0이 신형 액세스 토큰(`sbp_v0_…`)을 거부한다.
 *
 * ⚠ **값은 절대 출력하지 않는다.** 이름과 설정 여부만 보여준다.
 *   시크릿을 확인하겠다고 터미널·로그에 평문을 남기면 그 순간 시크릿이 아니다.
 *
 * 사용:
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/secrets.mjs list
 *   SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/secrets.mjs set GEMINI_API_KEY
 *     → 값은 .env에서 읽는다. 인자로 받지 않는다(셸 히스토리에 남기지 않기 위해).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
const REF = process.env.PROJECT_REF;
const [command, ...names] = process.argv.slice(2);

if (!TOKEN || !REF || !command) {
  console.error("SUPABASE_ACCESS_TOKEN, PROJECT_REF, 명령(list|set)이 필요합니다.");
  process.exit(1);
}

const base = `https://api.supabase.com/v1/projects/${REF}/secrets`;
const headers = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

/** `.env`에서 값을 읽는다. 따옴표로 감싼 값도 벗겨낸다. */
function readEnv(key) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const raw = readFileSync(join(root, ".env"), "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const eq = line.indexOf("=");
    if (eq < 0 || line.trimStart().startsWith("#")) continue;
    if (line.slice(0, eq).trim() !== key) continue;
    return line
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
  }
  return null;
}

async function list() {
  const res = await fetch(base, { headers });
  if (!res.ok) {
    console.error(`조회 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  const items = await res.json();
  console.log(`시크릿 ${items.length}개 (값은 표시하지 않음)`);
  for (const item of items) console.log(" -", item.name);
}

async function set(keys) {
  const payload = [];
  for (const key of keys) {
    const value = readEnv(key);
    if (!value) {
      console.error(`.env에 ${key} 가 없습니다.`);
      process.exit(1);
    }
    payload.push({ name: key, value });
  }

  const res = await fetch(base, { method: "POST", headers, body: JSON.stringify(payload) });
  if (!res.ok) {
    console.error(`설정 실패 (${res.status}): ${(await res.text()).slice(0, 300)}`);
    process.exit(1);
  }
  console.log(`설정 완료: ${keys.join(", ")}`);
}

if (command === "list") await list();
else if (command === "set") await set(names);
else {
  console.error(`알 수 없는 명령: ${command}`);
  process.exit(1);
}
