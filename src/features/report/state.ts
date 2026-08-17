/**
 * 제보 4단계 상태머신 — 상세서 §7.5, §5.4
 *
 * 상태를 `report.tsx` 한 곳에 모으고 단계 컴포넌트는 표시만 맡는다.
 * 뒤로 가도 입력이 살아 있어야 하기 때문이다(§7.5) — 단계별 컴포넌트가
 * 자기 상태를 들고 있으면 언마운트되는 순간 날아간다.
 *
 * ⚠ **`photo.file`(원본)은 업로드 대상이 아니다.** 미리보기와 재처리에만 쓰고,
 *   네트워크로 나가는 것은 `photo.blurred`뿐이다 (§1.4·§7.5).
 */
import type { PreparedPhoto, Rect } from "./face-blur";
import type { LatLng } from "@/lib/geo";
import type { HazardKey } from "@/lib/risk";

export type Step = 1 | 2 | 3 | 4;

export type BlurStatus = "empty" | "processing" | "ready";

export interface PhotoState {
  /** 원본. **절대 업로드하지 않는다.** */
  file: File | null;
  /** 1600px로 줄인 캔버스. 미리보기·재렌더의 원본이 된다. */
  prepared: PreparedPhoto | null;
  /** 자동 검출된 얼굴 (블러로 가린다) */
  autoRects: Rect[];
  /** 사용자가 직접 지정한 영역 (불투명하게 가린다) */
  manualRects: Rect[];
  /** 가림 처리가 끝난 결과물. **이것만 업로드된다.** */
  blurred: Blob | null;
  /** blurred의 objectURL. 정리 책임은 호출부에 있다. */
  previewUrl: string | null;
  faceCount: number;
  status: BlurStatus;
  /**
   * MediaPipe를 쓸 수 없었다는 표시 (§9.6).
   * 이때는 얼굴이 가려졌는지 확인할 방법이 없으므로 **사용자가 직접 가린
   * 영역이 하나도 없으면 다음 단계로 보내지 않는다.**
   */
  modelFailed: boolean;
  error: string | null;
}

export interface ReportState {
  step: Step;
  photo: PhotoState;
  location: LatLng | null;
  address: string | null;
  /** 성남시 격자 안인지 (§5.4 — 밖이면 진행 차단) */
  inService: boolean;
  hazardType: HazardKey | null;
  description: string;
  urgency: "normal" | "urgent";
}

export const EMPTY_PHOTO: PhotoState = {
  file: null,
  prepared: null,
  autoRects: [],
  manualRects: [],
  blurred: null,
  previewUrl: null,
  faceCount: 0,
  status: "empty",
  modelFailed: false,
  error: null,
};

export const INITIAL_STATE: ReportState = {
  step: 1,
  photo: EMPTY_PHOTO,
  location: null,
  address: null,
  inService: false,
  hazardType: null,
  description: "",
  urgency: "normal",
};

/** §9.7 — 상세 설명 최대 300자, 280자부터 카운터 경고 */
export const DESCRIPTION_MAX = 300;

/** §5.4 단계 4 — 전송은 2단계로 진행되고 각 단계를 사용자에게 알린다. */
export type SubmitPhase = "confirm" | "uploading" | "analyzing" | "done" | "failed";

export interface SubmitResult {
  reportNo: string | null;
  category: string | null;
  severity: number | null;
  summary: string | null;
  /**
   * AI 분석이 실제로 끝났는지. `false`면 화면은 스켈레톤이 아니라
   * `분석 대기 중` Badge를 띄운다 — **제보 자체는 이미 성공이다** (§5.4).
   */
  analyzed: boolean;
}

export const STEP_TITLE: Record<Step, string> = {
  1: "사진",
  2: "위치",
  3: "내용",
  4: "전송",
};

/**
 * §7.5 단계 진행 가드.
 * 조건을 만족하지 못하면 "다음" 버튼을 실제로 `disabled` 시킨다 —
 * 눌리는데 아무 일도 안 일어나는 버튼이 가장 나쁘다 (§4.1).
 */
export function canAdvance(state: ReportState): boolean {
  const photo = state.photo;
  switch (state.step) {
    case 1:
      // 가림 처리가 끝난 사진이 있어야 한다.
      if (photo.blurred === null || photo.status !== "ready") return false;
      // 모델을 못 썼으면 사용자가 직접 가린 곳이 있어야 통과한다 (§9.6).
      return !photo.modelFailed || photo.manualRects.length > 0;
    case 2:
      return state.location !== null && state.inService;
    case 3:
      return state.hazardType !== null;
    case 4:
      return false;
  }
}

/** 진행 가드에 걸렸을 때 사용자에게 무엇이 부족한지 알려 준다 (§8.3 지시형). */
export function blockReason(state: ReportState): string | null {
  if (canAdvance(state)) return null;
  const photo = state.photo;
  switch (state.step) {
    case 1:
      if (photo.status === "processing") return "사진을 처리하는 중입니다.";
      if (photo.blurred === null) return "제보할 사진을 선택해 주세요.";
      return "가릴 영역을 한 곳 이상 지정해 주세요.";
    case 2:
      if (state.location === null) return "지도를 움직여 위치를 지정해 주세요.";
      return "성남시 내 지점만 제보할 수 있습니다.";
    case 3:
      return "위험 유형을 선택해 주세요.";
    case 4:
      return null;
  }
}
