/**
 * 인증 — 상세서 §6.3, §9.5, §9.7
 *
 * 원칙 (§6.1·§7-0):
 *  - **로그인은 제보 시점까지 요구하지 않는다.** 지도·경로는 익명으로 본다.
 *  - 로그인 때문에 작성 중이던 제보가 날아가면 안 된다 → `report-draft.ts`
 *
 * 실패 문구는 §8.3의 지시형을 따른다. "무엇이 잘못됐는지"가 아니라
 * "다음에 무엇을 하면 되는지"를 말한다.
 */
import { supabase } from "@/integrations/supabase/client";

export interface AuthOutcome {
  ok: boolean;
  /** 실패 시에만. 그대로 화면에 띄울 수 있는 한국어 문구다. */
  message?: string;
}

/**
 * Supabase 인증 오류를 한국어 문구로 옮긴다.
 *
 * ⚠ §9.5 — 로그인 실패는 **이메일이 없는 건지 비밀번호가 틀린 건지 구분해서
 *    알리지 않는다.** 구분해 주면 가입 여부를 확인하는 수단이 된다.
 *    Supabase도 같은 이유로 둘 다 `Invalid login credentials`로 답한다.
 */
function toKorean(raw: string): string {
  const message = raw.toLowerCase();

  if (message.includes("invalid login credentials")) {
    return "이메일 또는 비밀번호가 올바르지 않습니다. 다시 확인해 주세요.";
  }
  if (message.includes("already registered") || message.includes("already been registered")) {
    return "이미 가입된 이메일입니다. 로그인해 주세요.";
  }
  if (message.includes("email not confirmed")) {
    return "이메일 인증이 완료되지 않았습니다. 받은 편지함을 확인해 주세요.";
  }
  if (message.includes("rate limit") || message.includes("too many")) {
    return "요청이 많습니다. 잠시 후 다시 시도해 주세요.";
  }
  if (message.includes("password")) {
    return "비밀번호를 8자 이상으로 입력해 주세요.";
  }
  if (message.includes("failed to fetch") || message.includes("network")) {
    return "네트워크에 연결하지 못했습니다. 연결 상태를 확인한 뒤 다시 시도해 주세요.";
  }
  // 알 수 없는 오류는 내부 사정을 노출하지 않는다 (§9.5).
  return "요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.";
}

export const DEMO_CREDENTIALS = {
  email: "dbcdkwo629@naver.com",
  password: "12341234",
} as const;

export async function signIn(email: string, password: string): Promise<AuthOutcome> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) {
    try {
      localStorage.removeItem("sw:explicit_logout");
    } catch {
      // ignore
    }
    return { ok: true };
  }
  return { ok: false, message: toKorean(error.message) };
}

/**
 * 회원가입. `display_name`은 `handle_new_user()` 트리거가 읽어
 * `profiles`에 넣는다 (마이그레이션 참조). 클라이언트가 따로 insert 하지 않는다.
 */
export async function signUp(
  email: string,
  password: string,
  displayName: string,
): Promise<AuthOutcome> {
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: { data: { display_name: displayName } },
  });
  if (!error) {
    try {
      localStorage.removeItem("sw:explicit_logout");
    } catch {
      // ignore
    }
  }
  return error ? { ok: false, message: toKorean(error.message) } : { ok: true };
}

export async function signOut(): Promise<void> {
  try {
    localStorage.setItem("sw:explicit_logout", "true");
  } catch {
    // ignore
  }
  await supabase.auth.signOut();
}

export async function fetchDisplayName(userId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", userId)
    .maybeSingle();
  if (error) return null;
  return data?.display_name ?? null;
}

export async function updateDisplayName(userId: string, displayName: string): Promise<void> {
  const { error } = await supabase
    .from("profiles")
    .update({ display_name: displayName })
    .eq("id", userId);
  if (error) throw error;
}

// ── 입력 검증 (§9.7) ────────────────────────────────────────────────────

/** 최소 8자 (§9.7). 상한을 두지 않아 비밀번호 관리자의 긴 문자열을 허용한다. */
export const PASSWORD_MIN = 8;

export function validateEmail(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "이메일을 입력해 주세요.";
  // 완벽한 검증은 불가능하고 서버가 최종 판정한다. 오탈자만 거른다.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return "이메일 형식으로 입력해 주세요. (예: name@example.com)";
  }
  return undefined;
}

export function validatePassword(value: string): string | undefined {
  if (value.length === 0) return "비밀번호를 입력해 주세요.";
  if (value.length < PASSWORD_MIN) return `비밀번호를 ${PASSWORD_MIN}자 이상으로 입력해 주세요.`;
  return undefined;
}

export function validateDisplayName(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.length === 0) return "표시 이름을 입력해 주세요.";
  if (trimmed.length > 20) return "표시 이름을 20자 이내로 입력해 주세요.";
  return undefined;
}
