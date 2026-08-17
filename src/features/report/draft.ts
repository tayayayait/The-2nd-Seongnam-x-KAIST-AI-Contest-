/**
 * 제보 작성 중 내용 임시 보존 — 상세서 §7-0, §9.3
 *
 * 왜 필요한가: 비로그인 상태로 4단계를 다 채운 뒤 전송 버튼을 누르면
 * `/auth`로 보내진다. 돌아왔을 때 처음부터 다시 찍게 만들면 아무도 제보하지 않는다.
 *
 * ⚠ **`sessionStorage`만 쓴다.** localStorage에 두면 탭을 닫아도 사진이 남는다.
 * ⚠ **원본 사진은 절대 저장하지 않는다** (§1.4·§7.5).
 *   여기 담기는 것은 얼굴을 가린 뒤의 결과물뿐이다. 그것만이 업로드 대상이기도 하다.
 */
import type { HazardKey } from "@/lib/risk";

const DRAFT_KEY = "sw:report-draft";

/**
 * data URL은 원본 바이트의 약 1.37배가 된다. sessionStorage 한도(대략 5MB)를
 * 넘기면 저장이 통째로 실패하므로, 큰 사진은 **사진만 빼고** 나머지를 살린다.
 * 위치·유형·설명이라도 남는 편이 전부 잃는 것보다 낫다.
 */
const MAX_PHOTO_CHARS = 3_000_000;

export interface ReportDraft {
  lat: number | null;
  lng: number | null;
  address: string | null;
  hazardType: HazardKey | null;
  description: string;
  urgency: "normal" | "urgent";
  /** 블러 처리가 끝난 사진의 data URL. 원본이 아니다. */
  photoDataUrl: string | null;
}

export function saveDraft(draft: ReportDraft): void {
  try {
    const photoFits = draft.photoDataUrl !== null && draft.photoDataUrl.length <= MAX_PHOTO_CHARS;
    const payload: ReportDraft = photoFits ? draft : { ...draft, photoDataUrl: null };
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // §9.6 — 시크릿 모드 등에서 실패한다. 비핵심이므로 조용히 넘어간다.
  }
}

export function loadDraft(): ReportDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (raw === null) return null;
    return JSON.parse(raw) as ReportDraft;
  } catch {
    return null;
  }
}

/** 전송에 성공했거나 사용자가 처음부터 다시 시작할 때 지운다. */
export function clearDraft(): void {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // 위와 같다.
  }
}

/** data URL → Blob. 복구한 초안의 사진을 업로드 가능한 형태로 되돌린다. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const [header, body] = dataUrl.split(",");
    if (header === undefined || body === undefined) return null;
    const mime = /:(.*?);/.exec(header)?.[1] ?? "image/jpeg";
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}
