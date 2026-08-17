/**
 * Badge / Chip — 상세서 §4.4
 *
 * Badge  : 상태 표시, 비인터랙티브. **모든 Badge는 아이콘 또는 명시적 텍스트를
 *          포함한다.** 색상만으로 상태를 표현하지 않는다 (§1.3·§8.1 1.4.1).
 * Chip   : 필터, 인터랙티브. 줄바꿈 금지. 다중 선택은 aria-pressed.
 */
import type { ReactNode } from "react";

import { CheckCircleIcon, CheckIcon, DangerIcon, InfoIcon, WarningIcon } from "../icons";

export type BadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

/** §4.4 종류별 배경·텍스트·아이콘 */
const TONE: Record<BadgeTone, { bg: string; fg: string; Icon: typeof InfoIcon | null }> = {
  neutral: { bg: "var(--muted)", fg: "var(--muted-foreground)", Icon: null },
  info: { bg: "var(--badge-info-bg)", fg: "var(--badge-info-fg)", Icon: InfoIcon },
  success: { bg: "var(--badge-success-bg)", fg: "var(--badge-success-fg)", Icon: CheckCircleIcon },
  warning: { bg: "var(--badge-warning-bg)", fg: "var(--badge-warning-fg)", Icon: WarningIcon },
  danger: { bg: "var(--badge-danger-bg)", fg: "var(--badge-danger-fg)", Icon: DangerIcon },
};

export function Badge({
  tone = "neutral",
  children,
  icon,
  className = "",
}: {
  tone?: BadgeTone;
  children: ReactNode;
  /** 기본 아이콘을 바꾸고 싶을 때. null을 주면 아이콘 없이 텍스트만. */
  icon?: ReactNode | null;
  className?: string;
}) {
  const meta = TONE[tone];
  const DefaultIcon = meta.Icon;

  return (
    <span
      className={`text-caption inline-flex min-h-6 items-center gap-1 rounded-[6px] px-2 font-semibold ${className}`}
      style={{ backgroundColor: meta.bg, color: meta.fg }}
    >
      {icon === null ? null : icon !== undefined ? (
        <span aria-hidden="true" className="inline-flex shrink-0">
          {icon}
        </span>
      ) : DefaultIcon ? (
        <DefaultIcon size={14} aria-hidden="true" className="shrink-0" />
      ) : null}
      {children}
    </span>
  );
}

export function Chip({
  selected = false,
  disabled = false,
  onClick,
  children,
  /** 다중 선택 그룹이면 true. 단일 선택(라디오 성격)이면 false. */
  multi = true,
  className = "",
}: {
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
  multi?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      // §4.4 — 다중 선택은 aria-pressed, 단일 선택 그룹은 부모가 radiogroup을 갖고 aria-checked를 쓴다.
      {...(multi ? { "aria-pressed": selected } : { role: "radio", "aria-checked": selected })}
      className={[
        "sw-chip text-body-sm inline-flex min-h-10 shrink-0 items-center gap-1 rounded-full px-3.5 font-semibold whitespace-nowrap transition-colors md:min-h-9",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      ].join(" ")}
      style={{
        transitionDuration: "var(--dur-fast)",
        cursor: disabled ? "not-allowed" : "pointer",
        backgroundColor: selected ? "var(--accent)" : disabled ? "var(--muted)" : "var(--card)",
        color: selected
          ? "var(--on-accent)"
          : disabled
            ? "var(--muted-foreground)"
            : "var(--secondary)",
        border: selected || disabled ? "1px solid transparent" : "1px solid var(--border)",
      }}
    >
      {/* §4.4 — 선택 상태를 배경색 단독으로 표현하지 않는다. 체크 아이콘을 병기한다. */}
      {selected ? <CheckIcon size={14} weight="bold" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
