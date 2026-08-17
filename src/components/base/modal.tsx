/**
 * Modal — 상세서 §4.5
 *
 * §4.5의 필수 동작 4단계는 Radix Dialog가 네이티브로 제공한다:
 *   1. 열릴 때 포커스를 모달로 이동
 *   2. 포커스 트랩 (Tab이 밖으로 나가지 않음)
 *   3. Escape로 닫힘
 *   4. 닫힐 때 열기 전 요소로 포커스 복귀
 * 배경 스크롤 잠금 + 스크롤바 폭 보정도 Radix가 처리한다.
 * 직접 구현하지 않는 이유는 이 네 가지를 손으로 맞추면 반드시 어딘가 새기 때문이다.
 *
 * 우리가 추가로 지키는 것:
 *   - 파괴적 확인 모달은 scrim 클릭으로 닫히지 않는다.
 *   - 모바일에서 버튼은 세로 스택 + full-width.
 */
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, type ReactNode } from "react";

import { Button, type ButtonVariant } from "./button";
import { CloseIcon } from "../icons";

export interface ModalAction {
  label: string;
  onClick: () => void;
  variant?: ButtonVariant | undefined;
  loading?: boolean | undefined;
}

export type ModalSize = "sm" | "md" | "lg" | "xl" | "full";

const SIZE_CLASSES: Record<ModalSize, string> = {
  sm: "max-w-[24rem]",
  md: "max-w-[30rem]",
  lg: "max-w-[42rem]",
  xl: "max-w-[56rem]",
  full: "max-w-[calc(100vw-2rem)] md:max-w-5xl",
};

export function Modal({
  open,
  onOpenChange,
  title,
  icon,
  children,
  confirm,
  cancelLabel = "취소",
  /** 되돌리기 어려운 액션이면 true. scrim 클릭·바깥 클릭으로 닫히지 않는다 (§4.5). */
  destructive = false,
  size = "md",
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  icon?: ReactNode | undefined;
  children: ReactNode;
  confirm?: ModalAction | undefined;
  cancelLabel?: string;
  destructive?: boolean;
  size?: ModalSize;
  className?: string;
}) {
  /*
   * §4.5 4단계(닫을 때 원래 요소로 복귀)를 **직접 처리한다.**
   *
   * Radix가 해 준다고 적혀 있었지만 실측에서 관리자 제보 목록의 확인 모달이
   * 닫힐 때 포커스가 `<body>`로 떨어졌다(트리거 노드는 DOM에 그대로 있었다).
   * 자동 복귀가 어떤 조건에서 어긋나는지에 기대는 대신, 열릴 때 포커스를
   * 갖고 있던 요소를 직접 기억했다가 되돌린다. 키보드 사용자는 모달을 닫는
   * 순간 위치를 잃으면 목록 처음부터 다시 Tab 해야 한다.
   */
  const previouslyFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      previouslyFocused.current = active instanceof HTMLElement ? active : null;
    }
  }, [open]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay
          className="sw-modal-scrim fixed inset-0"
          style={{ zIndex: "var(--z-scrim)", backgroundColor: "var(--scrim)" }}
        />
        <Dialog.Content
          /*
           * Radix는 포커스 가드 + 형제 요소 aria-hidden으로 모달성을 표현하고
           * aria-modal을 붙이지 않는다. §4.5는 이 속성을 명시적으로 요구하므로 직접 넣는다.
           */
          aria-modal="true"
          className={`sw-modal fixed left-1/2 top-1/2 w-[calc(100vw-2rem)] ${SIZE_CLASSES[size]} -translate-x-1/2 -translate-y-1/2 rounded-[20px] p-6 ${className ?? ""}`}
          style={{
            zIndex: "var(--z-modal)",
            backgroundColor: "var(--card)",
            boxShadow: "var(--shadow-3)",
          }}
          onPointerDownOutside={(e) => {
            if (destructive) e.preventDefault();
          }}
          onInteractOutside={(e) => {
            if (destructive) e.preventDefault();
          }}
          onCloseAutoFocus={(e) => {
            // Radix의 기본 복귀를 끄고 우리가 기억한 요소로 되돌린다.
            // 그 요소가 사라졌다면(목록 갱신 등) 기본 동작에 맡긴다.
            const target = previouslyFocused.current;
            if (!target || !target.isConnected) return;
            e.preventDefault();
            target.focus();
          }}
        >
          <div className="flex items-start gap-3">
            {icon ? (
              <span aria-hidden="true" className="mt-0.5 shrink-0">
                {icon}
              </span>
            ) : null}
            <Dialog.Title className="text-h3 flex-1">{title}</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="icon" size="icon-sm" aria-label="닫기">
                <CloseIcon size={20} aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>

          <Dialog.Description asChild>
            <div
              className="text-body mt-4 max-h-[60dvh] overflow-y-auto"
              style={{ color: "var(--muted-foreground)" }}
            >
              {children}
            </div>
          </Dialog.Description>

          {confirm ? (
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Dialog.Close asChild>
                <Button variant="ghost" fullWidth className="sm:w-auto">
                  {cancelLabel}
                </Button>
              </Dialog.Close>
              <Button
                variant={confirm.variant ?? "primary"}
                loading={confirm.loading ?? false}
                onClick={confirm.onClick}
                fullWidth
                className="sm:w-auto"
              >
                {confirm.label}
              </Button>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
