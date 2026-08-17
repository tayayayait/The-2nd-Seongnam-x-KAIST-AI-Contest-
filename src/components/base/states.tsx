/**
 * Skeleton / EmptyState / ErrorState — 상세서 §4.9, §4.10, §9.1
 *
 * 로딩 타이밍 정책(§4.9)이 핵심이다. 300ms 미만은 아무것도 보여주지 않는다.
 * 스피너가 깜빡였다 사라지면 오히려 느리게 느껴진다.
 */
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "./button";
import { WarningIcon } from "../icons";

/**
 * 스켈레톤 블록. **반드시 실제 콘텐츠와 동일한 크기**로 렌더해야 CLS < 0.1을 지킨다.
 * prefers-reduced-motion에서는 styles.css가 애니메이션을 제거한다.
 */
export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return <div aria-hidden="true" className={`skeleton ${className}`} style={style} />;
}

/**
 * §4.9 로딩 타이밍 정책.
 *   < 300ms  → 아무것도 표시하지 않음 (깜빡임 방지)
 *   300ms~2s → 스켈레톤
 *   > 2s     → 스켈레톤 + 진행 문구
 *   > 10s    → 진행률 + 취소 버튼
 */
export type LoadingPhase = "hidden" | "skeleton" | "message" | "cancellable";

export function useLoadingPhase(isLoading: boolean): LoadingPhase {
  const [phase, setPhase] = useState<LoadingPhase>("hidden");

  useEffect(() => {
    if (!isLoading) {
      setPhase("hidden");
      return;
    }
    const timers = [
      window.setTimeout(() => setPhase("skeleton"), 300),
      window.setTimeout(() => setPhase("message"), 2000),
      window.setTimeout(() => setPhase("cancellable"), 10000),
    ];
    return () => timers.forEach(window.clearTimeout);
  }, [isLoading]);

  return phase;
}

/**
 * EmptyState (§4.10) — 결과 0건.
 * **빈 화면을 그대로 두지 않는다.** 항상 "무엇을 할 수 있는지" 액션을 제시한다.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode | undefined;
  title: string;
  description?: string | undefined;
  action?: { label: string; onClick: () => void } | undefined;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      {icon ? (
        <span aria-hidden="true" style={{ color: "var(--muted-foreground)" }}>
          {icon}
        </span>
      ) : null}
      <h2 className="text-h4 mt-4">{title}</h2>
      {description ? (
        <p className="text-body-sm mt-2 max-w-xs" style={{ color: "var(--muted-foreground)" }}>
          {description}
        </p>
      ) : null}
      {action ? (
        <div className="mt-6">
          <Button onClick={action.onClick}>{action.label}</Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * ErrorState (§9.1) — 실패.
 * 문구는 3요소를 포함한다: ① 무슨 일이 ② 왜 ③ 다음에 무엇을 할지.
 * **재시도가 불가능하면 버튼을 만들지 않는다.**
 */
export function ErrorState({
  title,
  description,
  retryable = false,
  onRetry,
}: {
  title: string;
  description?: string | undefined;
  retryable?: boolean;
  onRetry?: (() => void) | undefined;
}) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <WarningIcon size={48} aria-hidden="true" style={{ color: "var(--muted-foreground)" }} />
      <h2 className="text-h4 mt-4">{title}</h2>
      {description ? (
        <p className="text-body-sm mt-2 max-w-xs" style={{ color: "var(--muted-foreground)" }}>
          {description}
        </p>
      ) : null}
      {retryable && onRetry ? (
        <div className="mt-6">
          <Button onClick={onRetry}>다시 시도</Button>
        </div>
      ) : null}
    </div>
  );
}
