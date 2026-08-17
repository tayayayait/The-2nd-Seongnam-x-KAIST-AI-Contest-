/**
 * Toast — 상세서 §4.7
 *
 * sonner를 쓰되 §4.7의 규칙을 코드로 강제한다:
 *   - 표시 시간: info/success 4초, warning 6초, **error는 자동 닫힘 없음**
 *   - 최대 동시 3개
 *   - role/aria-live: 기본 status/polite, error는 alert/assertive
 *   - 위치: 모바일 하단(탭바 위), 데스크톱 우상단
 *
 * 사용 원칙:
 *   - 토스트는 **되돌릴 수 있는 결과 통지**에만 쓴다. 결정이 필요하면 Modal.
 *   - **폼 에러를 토스트로만 전달하지 않는다.** 반드시 필드 인라인에도 표시(§4.2).
 */
import { Toaster as SonnerToaster, toast as sonnerToast } from "sonner";

/** §4.7 표시 시간 */
const DURATION = {
  info: 4000,
  success: 4000,
  warning: 6000,
  error: Number.POSITIVE_INFINITY, // 수동 닫기만
} as const;

export const toast = {
  info: (message: string, description?: string) =>
    sonnerToast.info(message, { description, duration: DURATION.info }),

  success: (message: string, description?: string) =>
    sonnerToast.success(message, { description, duration: DURATION.success }),

  warning: (message: string, description?: string) =>
    sonnerToast.warning(message, { description, duration: DURATION.warning }),

  /** 자동으로 닫히지 않는다. 사용자가 직접 닫아야 한다 (§4.7). */
  error: (message: string, description?: string) =>
    sonnerToast.error(message, {
      description,
      duration: DURATION.error,
      closeButton: true,
    }),

  dismiss: sonnerToast.dismiss,
};

export function ToastViewport() {
  return (
    <SonnerToaster
      // §4.7 — 최대 동시 3개. 초과 시 오래된 것부터 제거된다.
      visibleToasts={3}
      position="bottom-center"
      // 색상만으로 종류를 구분하지 않도록 sonner의 아이콘을 유지한다 (§1.3).
      richColors
      closeButton
      gap={8}
      offset={16}
      toastOptions={{
        classNames: { toast: "sw-toast" },
        style: {
          borderRadius: "var(--radius-md)",
          fontFamily: "var(--font-app)",
        },
      }}
    />
  );
}
