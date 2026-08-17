/**
 * Button — 상세서 §4.1
 *
 * 반드시 지킬 것:
 *  - `primary`는 화면당 1개.
 *  - `active`에서 transform 금지. 레이아웃이 흔들린다.
 *  - `disabled`는 실제 disabled 속성을 쓴다. 시각만 흐리게 처리하지 않는다.
 *  - 로딩 시 라벨을 스피너로 **교체하지 않는다.** 버튼 폭이 변해 레이아웃이 흔들린다.
 *    라벨은 유지하고 스피너를 앞에 붙이며 min-width를 고정한다.
 *  - `sm` / `icon-sm`은 데스크톱 전용. 모바일에서는 md 이상만 쓴다.
 */
import { Slot } from "@radix-ui/react-slot";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { SpinnerIcon } from "../icons";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "destructive" | "icon";
export type ButtonSize = "lg" | "md" | "sm" | "icon-md" | "icon-sm";

/** §4.1 사이즈 표 — height / padding-x / font / radius */
const SIZE: Record<ButtonSize, string> = {
  lg: "min-h-[3.25rem] px-6 text-body-lg rounded-[10px]",
  md: "min-h-11 px-4 text-body rounded-[10px]",
  sm: "min-h-9 px-3 text-body-sm rounded-[6px]",
  // 아이콘 단독 버튼은 모바일 48, 데스크톱 44 (§4 공통요구)
  "icon-md": "min-h-12 min-w-12 md:min-h-11 md:min-w-11 rounded-full",
  "icon-sm": "min-h-12 min-w-12 md:min-h-9 md:min-w-9 rounded-full",
};

const ICON_PX: Record<ButtonSize, number> = {
  lg: 20,
  md: 20,
  sm: 16,
  "icon-md": 24,
  "icon-sm": 20,
};

/**
 * §4.1 상태 표의 hover −8% / active −16%를 CSS만으로 구현한다.
 * color-mix로 배경에 검정을 섞어, 토큰이 바뀌어도 자동으로 따라간다.
 */
function variantStyle(variant: ButtonVariant): React.CSSProperties {
  switch (variant) {
    case "primary":
      return {
        backgroundColor: "var(--accent)",
        color: "var(--on-accent)",
        border: "none",
      };
    case "secondary":
      return {
        backgroundColor: "var(--card)",
        color: "var(--accent)",
        border: "1px solid var(--accent)",
      };
    case "destructive":
      return {
        backgroundColor: "var(--destructive)",
        color: "var(--on-destructive)",
        border: "none",
      };
    case "ghost":
    case "icon":
      return {
        backgroundColor: "transparent",
        color: "var(--color-fg)",
        border: "none",
      };
  }
}

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  loading?: boolean | undefined;
  /** 라벨 좌측 아이콘. 장식이므로 aria-hidden 처리된다. */
  startIcon?: ReactNode | undefined;
  fullWidth?: boolean | undefined;
  children?: ReactNode | undefined;
  /**
   * 자식 요소(예: 라우터 Link)에 버튼 스타일만 입힌다.
   * 링크를 <button>으로 감싸면 중첩 인터랙티브가 되어 §4.3 규칙과
   * 스크린리더 역할이 모두 어긋나므로, 이 경우 반드시 asChild를 쓴다.
   */
  asChild?: boolean | undefined;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "primary",
    size = "md",
    loading = false,
    startIcon,
    fullWidth = false,
    disabled,
    className = "",
    style,
    children,
    asChild = false,
    ...rest
  },
  ref,
) {
  const isIconOnly = size === "icon-md" || size === "icon-sm";
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      ref={ref}
      // §4.1 — loading 중에는 클릭을 막되, 라벨과 폭은 그대로 유지한다.
      // asChild일 때는 자식이 <a>이므로 disabled 속성을 넘기지 않는다.
      {...(asChild ? {} : { disabled: disabled || loading })}
      aria-busy={loading || undefined}
      data-variant={variant}
      className={[
        "sw-btn inline-flex items-center justify-center gap-2 font-semibold transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-45",
        SIZE[size],
        fullWidth ? "w-full" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        transitionDuration: "var(--dur-fast)",
        cursor: "pointer",
        ...variantStyle(variant),
        ...style,
      }}
      {...rest}
    >
      {/*
        Slot은 React.Children.only를 쓰므로 자식이 정확히 하나여야 한다.
        asChild일 때는 스피너·아이콘을 붙이지 않고 자식만 통과시킨다.
      */}
      {asChild ? (
        children
      ) : (
        <>
          {loading ? (
            <SpinnerIcon size={16} aria-hidden="true" className="sw-spin shrink-0" weight="bold" />
          ) : startIcon ? (
            <span aria-hidden="true" className="inline-flex shrink-0">
              {startIcon}
            </span>
          ) : null}
          {isIconOnly ? children : <span>{children}</span>}
        </>
      )}
    </Comp>
  );
});

export { ICON_PX as BUTTON_ICON_PX };
