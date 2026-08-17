/**
 * Input / Textarea — 상세서 §4.2, §9.7
 *
 * 반드시 지킬 것:
 *  - 가시적 `<label>` 필수. **placeholder를 라벨 대신 쓰지 않는다.**
 *  - font-size 16px 이상. iOS Safari가 그 미만이면 포커스 시 자동 확대한다.
 *  - 에러는 `role="alert"` + `aria-describedby` 연결 + `aria-invalid`.
 *  - 에러 문구는 무엇을 해야 하는지 지시형으로 (§8.3).
 *  - 검증 타이밍: 기본 onBlur → 에러가 뜬 뒤에는 onChange 실시간 재검증.
 *    **제출 시점 단독 검증 금지.**
 */
import {
  useId,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from "react";

import { WarningIcon } from "../icons";

/** §4.2 상태별 테두리 */
function borderFor(error: boolean, disabled: boolean): string {
  if (error) return "2px solid var(--destructive)";
  if (disabled) return "1px solid var(--border)";
  return "1px solid var(--border)";
}

interface FieldShellProps {
  label: string;
  required?: boolean;
  helper?: string | undefined;
  error?: string | undefined;
  children: (ids: { inputId: string; describedBy: string | undefined }) => ReactNode;
}

/** 라벨 + 헬퍼 + 에러의 접근성 배선을 한 곳에서 처리한다. */
function FieldShell({ label, required = false, helper, error, children }: FieldShellProps) {
  const inputId = useId();
  const helperId = `${inputId}-help`;
  const errorId = `${inputId}-error`;
  const describedBy = error ? errorId : helper ? helperId : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-label">
        {label}
        {required ? (
          <span style={{ color: "var(--destructive)" }} aria-hidden="true">
            {" *"}
          </span>
        ) : null}
      </label>

      {children({ inputId, describedBy })}

      {helper && !error ? (
        <p id={helperId} className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          {helper}
        </p>
      ) : null}

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="text-caption flex items-center gap-1"
          style={{ color: "var(--destructive)" }}
        >
          <WarningIcon size={14} aria-hidden="true" className="shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  );
}

export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "id" | "aria-describedby"
> {
  label: string;
  helper?: string | undefined;
  error?: string | undefined;
  /** 좌측 아이콘. 있으면 padding-left가 44px로 늘어난다 (§4.2). */
  startIcon?: ReactNode | undefined;
}

export function TextField({
  label,
  helper,
  error,
  startIcon,
  required,
  disabled,
  className = "",
  style,
  ...rest
}: TextFieldProps) {
  return (
    <FieldShell label={label} required={required ?? false} helper={helper} error={error}>
      {({ inputId, describedBy }) => (
        <div className="relative">
          {startIcon ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center"
              style={{ color: "var(--muted-foreground)" }}
            >
              {startIcon}
            </span>
          ) : null}
          <input
            id={inputId}
            required={required ?? false}
            aria-required={required ?? undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            disabled={disabled ?? false}
            className={`sw-field text-body w-full min-h-[3.25rem] rounded-[10px] md:min-h-11 ${startIcon ? "pl-11" : "pl-4"} pr-4 ${className}`}
            style={{
              // 16px 미만이면 iOS가 자동 확대한다. text-body(=1rem)를 유지한다.
              border: borderFor(Boolean(error), Boolean(disabled)),
              backgroundColor: disabled ? "var(--muted)" : "var(--card)",
              color: "var(--color-fg)",
              opacity: disabled ? 0.6 : 1,
              ...style,
            }}
            {...rest}
          />
        </div>
      )}
    </FieldShell>
  );
}

export interface TextAreaFieldProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  "id" | "aria-describedby"
> {
  label: string;
  helper?: string | undefined;
  error?: string | undefined;
  /** 글자 수 카운터를 표시할 최대 길이 (§9.7). 280자부터 경고색으로 바뀐다. */
  maxLength?: number | undefined;
  value: string;
}

export function TextAreaField({
  label,
  helper,
  error,
  required,
  disabled,
  maxLength,
  value,
  className = "",
  style,
  ...rest
}: TextAreaFieldProps) {
  // §9.7 — 300자에서 입력 차단, 280자부터 카운터를 warning 색으로.
  const warnAt = maxLength ? Math.max(0, maxLength - 20) : undefined;
  const nearLimit = warnAt !== undefined && value.length >= warnAt;

  return (
    <FieldShell label={label} required={required ?? false} helper={helper} error={error}>
      {({ inputId, describedBy }) => (
        <div className="flex flex-col gap-1">
          <textarea
            id={inputId}
            value={value}
            required={required ?? false}
            aria-required={required ?? undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            disabled={disabled ?? false}
            maxLength={maxLength ?? undefined}
            className={`sw-field text-body min-h-25 w-full rounded-[10px] p-4 ${className}`}
            style={{
              border: borderFor(Boolean(error), Boolean(disabled)),
              backgroundColor: disabled ? "var(--muted)" : "var(--card)",
              color: "var(--color-fg)",
              opacity: disabled ? 0.6 : 1,
              ...style,
            }}
            {...rest}
          />
          {maxLength ? (
            <p
              className="text-caption num self-end"
              aria-live="polite"
              style={{ color: nearLimit ? "var(--warning)" : "var(--muted-foreground)" }}
            >
              {value.length} / {maxLength}
            </p>
          ) : null}
        </div>
      )}
    </FieldShell>
  );
}

/**
 * §4.2 검증 타이밍을 구현한 훅.
 * 기본은 blur 시 검증하고, 한 번 에러가 뜬 뒤에는 입력할 때마다 재검증한다.
 * 에러가 해소되는 순간을 즉시 알려주기 위해서다.
 */
export function useFieldValidation(value: string, validate: (v: string) => string | undefined) {
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  function onBlur() {
    setTouched(true);
    setError(validate(value));
  }

  function onChangeValidate(next: string) {
    // 이미 에러가 표시된 필드만 실시간 재검증한다.
    if (touched && error !== undefined) setError(validate(next));
  }

  /** 제출 직전 강제 검증. 반환값이 있으면 에러다. */
  function validateNow(): string | undefined {
    setTouched(true);
    const result = validate(value);
    setError(result);
    return result;
  }

  return { error, onBlur, onChangeValidate, validateNow };
}
