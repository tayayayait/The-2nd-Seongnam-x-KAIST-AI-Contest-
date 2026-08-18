/**
 * 로그인 · 회원가입 — 상세서 §6.3, §9.5, §9.7
 *
 * 핵심 제약:
 *  - **비밀번호 붙여넣기를 막지 않는다** (WCAG 3.3.8). `autoComplete`도 제대로 준다.
 *    비밀번호 관리자를 쓰는 사용자를 막으면 오히려 더 약한 비밀번호를 쓰게 된다.
 *  - 로그인 실패 문구는 이메일/비밀번호 중 무엇이 틀렸는지 구분하지 않는다 (§9.5).
 *  - `?next=`로 돌아갈 곳을 받되 **같은 사이트 경로만** 허용한다 (오픈 리다이렉트 차단).
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";

import { AppShell } from "@/components/app-shell";
import { Button, SegmentedControl, TextField, useFieldValidation } from "@/components/base";
import { ShieldIcon, WarningIcon } from "@/components/icons";
import { useSession } from "@/hooks/use-session";
import {
  DEMO_CREDENTIALS,
  signIn,
  signUp,
  validateDisplayName,
  validateEmail,
  validatePassword,
} from "@/lib/auth";

const authSearch = z.object({
  /** 로그인 후 돌아갈 경로. 제보 화면에서 넘어올 때 쓴다 (§7-0). */
  next: z.string().optional(),
});

export const Route = createFileRoute("/auth")({
  validateSearch: authSearch,
  head: () => ({ meta: [{ title: "로그인 · 성남 세이프워크" }] }),
  component: AuthScreen,
});

type Mode = "signin" | "signup";

const MODES = [
  { value: "signin" as const, label: "로그인" },
  { value: "signup" as const, label: "회원가입" },
];

/**
 * 열린 리다이렉트를 막는다.
 * `//evil.com`은 브라우저가 프로토콜 상대 URL로 해석해 외부로 나간다.
 */
function safeNext(next: string | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/map";
  return next;
}

function AuthScreen() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useSession();

  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState(DEMO_CREDENTIALS.email);
  const [password, setPassword] = useState(DEMO_CREDENTIALS.password);
  const [displayName, setDisplayName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | undefined>(undefined);

  const emailField = useFieldValidation(email, validateEmail);
  const passwordField = useFieldValidation(password, validatePassword);
  const nameField = useFieldValidation(displayName, validateDisplayName);

  const destination = safeNext(next);

  // 이미 로그인한 사용자가 이 화면에 오면 머무를 이유가 없다.
  useEffect(() => {
    if (!sessionLoading && user) void navigate({ to: destination });
  }, [sessionLoading, user, destination, navigate]);

  async function handleQuickLogin() {
    setFormError(undefined);
    setSubmitting(true);
    const result = await signIn(DEMO_CREDENTIALS.email, DEMO_CREDENTIALS.password);
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.message);
      return;
    }
    void navigate({ to: destination });
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(undefined);

    // §4.2 — 제출 시점 단독 검증이 아니라, blur 검증에 더해 마지막으로 한 번 더 본다.
    const errors = [
      emailField.validateNow(),
      passwordField.validateNow(),
      mode === "signup" ? nameField.validateNow() : undefined,
    ];
    if (errors.some(Boolean)) return;

    setSubmitting(true);
    const result =
      mode === "signin"
        ? await signIn(email.trim(), password)
        : await signUp(email.trim(), password, displayName.trim());
    setSubmitting(false);

    if (!result.ok) {
      setFormError(result.message);
      return;
    }
    // 가입 즉시 세션이 생기면 useEffect가 이동시킨다. 이메일 인증이 켜져 있으면
    // 세션이 없으므로 안내만 남긴다.
    if (mode === "signup") {
      setFormError(undefined);
    }
    void navigate({ to: destination });
  }

  return (
    <AppShell title={mode === "signin" ? "로그인" : "회원가입"} back tabBar={false}>
      <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-8">
        <h1 className="text-h2">{mode === "signin" ? "로그인" : "회원가입"}</h1>

        <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
          지도와 안전경로는 로그인 없이 이용할 수 있습니다. 제보를 보낼 때만 로그인이 필요합니다.
        </p>

        {mode === "signin" ? (
          <div
            className="flex flex-col gap-3 rounded-[12px] p-4"
            style={{
              backgroundColor: "var(--card)",
              border: "1px solid var(--border)",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.05)",
            }}
          >
            <div className="flex items-center gap-2">
              <span style={{ color: "var(--accent)" }}>
                <ShieldIcon size={20} />
              </span>
              <p className="text-body-sm font-semibold" style={{ color: "var(--color-fg)" }}>
                심사위원 원클릭 로그인
              </p>
            </div>
            <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
              심사위원이 모든 기능(제보·내 제보·관리자 등)을 즉시 확인하실 수 있도록 전용 계정 정보가 미리 입력되어 있습니다.
            </p>
            <Button
              type="button"
              size="md"
              loading={submitting}
              onClick={() => void handleQuickLogin()}
            >
              심사위원 계정으로 즉시 로그인
            </Button>
          </div>
        ) : null}

        <SegmentedControl
          options={MODES}
          value={mode}
          onChange={(nextMode) => {
            setMode(nextMode);
            setFormError(undefined);
          }}
          ariaLabel="로그인 또는 회원가입 선택"
        />

        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          {/*
            §9.1 — 폼 오류는 상단에 요약해 보여준다.
            토스트로만 알리면 스크롤 위치에 따라 놓친다 (§4.7).
          */}
          {formError ? (
            <p
              role="alert"
              className="text-body-sm flex items-start gap-2 rounded-[10px] p-3"
              style={{
                backgroundColor: "var(--badge-danger-bg)",
                color: "var(--badge-danger-fg)",
              }}
            >
              <WarningIcon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
              {formError}
            </p>
          ) : null}

          {mode === "signup" ? (
            <TextField
              label="표시 이름"
              required
              value={displayName}
              autoComplete="nickname"
              maxLength={20}
              helper="제보 목록에 표시되는 이름입니다."
              error={nameField.error}
              onChange={(e) => {
                setDisplayName(e.target.value);
                nameField.onChangeValidate(e.target.value);
              }}
              onBlur={nameField.onBlur}
            />
          ) : null}

          <TextField
            label="이메일"
            type="email"
            required
            value={email}
            autoComplete="email"
            inputMode="email"
            error={emailField.error}
            onChange={(e) => {
              setEmail(e.target.value);
              emailField.onChangeValidate(e.target.value);
            }}
            onBlur={emailField.onBlur}
          />

          <TextField
            label="비밀번호"
            type="password"
            required
            value={password}
            // 붙여넣기 차단·onPaste 가로채기를 하지 않는다 (WCAG 3.3.8).
            autoComplete={mode === "signin" ? "current-password" : "new-password"}
            helper={mode === "signup" ? "8자 이상 입력해 주세요." : undefined}
            error={passwordField.error}
            onChange={(e) => {
              setPassword(e.target.value);
              passwordField.onChangeValidate(e.target.value);
            }}
            onBlur={passwordField.onBlur}
          />

          <Button type="submit" size="lg" fullWidth loading={submitting}>
            {mode === "signin" ? "로그인" : "가입하고 시작하기"}
          </Button>
        </form>
      </div>
    </AppShell>
  );
}
