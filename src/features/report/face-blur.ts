/**
 * 기기 내 얼굴 블러 — 상세서 §5.4, §9.6, 구현설계서 §6.1
 *
 * **이 파일이 지키는 약속: 원본 사진은 절대 네트워크로 나가지 않는다.**
 * 검출도 블러도 전부 브라우저 안에서 끝나고, 업로드 대상은 이 함수가 만든
 * 결과물뿐이다 (§1.4·§7.5).
 *
 * 실패해도 제보를 막지 않는 대신 **마스킹 없는 업로드도 막는다** (§9.6).
 * MediaPipe가 안 되면 수동 마스킹(`manual-mask.tsx`)으로 넘긴다.
 */
import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";

/** §5.4 — 긴 변 1600px, JPEG q=0.85 */
const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.85;

/** §5.4 — 원본 상한 12MB */
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;

export const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** 셀프호스팅 경로. `scripts/copy-mediapipe-wasm.mjs`가 채운다. */
const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/models/blaze_face_short_range.tflite";

/**
 * 검출 박스는 얼굴에 딱 붙는다. 머리카락·귀·턱선이 남으면 사람을 알아볼 수 있어
 * 사방으로 넓힌 뒤 가린다.
 */
const BOX_EXPAND = 0.18;

/** 얼굴 크기에 비례한 블러 반경. 작은 얼굴에 고정 반경을 쓰면 덜 가려진다. */
const BLUR_RATIO = 0.4;
const BLUR_MIN_PX = 10;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PreparedPhoto {
  /** 축소만 된 상태. **화면 미리보기 전용이며 업로드하지 않는다.** */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export type BlurFailure = "decode" | "model" | "encode";

export class FaceBlurError extends Error {
  constructor(readonly kind: BlurFailure) {
    super(kind);
    this.name = "FaceBlurError";
  }
}

/** 파일 형식·용량 검증 (§9.7). 통과하지 못하면 그대로 화면에 띄울 문구를 준다. */
export function validatePhotoFile(file: File): string | undefined {
  if (!(ALLOWED_TYPES as readonly string[]).includes(file.type)) {
    return "JPG, PNG, WEBP 형식의 사진을 선택해 주세요.";
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return "사진 용량이 너무 큽니다 (최대 12MB). 다른 사진을 선택해 주세요.";
  }
  return undefined;
}

/**
 * 파일을 디코드해 긴 변 1600px로 줄인다.
 *
 * `imageOrientation: "from-image"`가 중요하다. 휴대폰 사진은 EXIF에 회전
 * 정보만 넣고 픽셀은 눕혀 두는 경우가 많아, 이걸 빼면 옆으로 누운 사진이
 * 업로드되고 얼굴 검출도 실패한다.
 */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new FaceBlurError("decode");
  }

  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new FaceBlurError("decode");
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  return { canvas, width, height };
}

// FaceDetector 생성은 WASM 다운로드까지 포함해 수 초가 걸린다.
// 모듈 스코프에 캐싱해 사진을 바꿔도 다시 만들지 않는다.
let detectorPromise: Promise<FaceDetector> | null = null;

function createDetector(): Promise<FaceDetector> {
  return FilesetResolver.forVisionTasks(WASM_PATH).then((vision) =>
    FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
      runningMode: "IMAGE",
    }).catch(() =>
      // GPU 위임이 안 되는 기기가 있다. CPU로 한 번 더 시도한다 (§9.6 저사양).
      FaceDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate: "CPU" },
        runningMode: "IMAGE",
      }),
    ),
  );
}

export function loadFaceDetector(): Promise<FaceDetector> {
  if (!detectorPromise) {
    detectorPromise = createDetector().catch((error: unknown) => {
      // 실패를 캐싱하면 재시도가 영원히 막힌다.
      detectorPromise = null;
      throw error;
    });
  }
  return detectorPromise;
}

/** 얼굴 위치를 찾는다. 모델을 못 쓰면 `FaceBlurError('model')`. */
export async function detectFaces(photo: PreparedPhoto): Promise<Rect[]> {
  let detector: FaceDetector;
  try {
    detector = await loadFaceDetector();
  } catch {
    throw new FaceBlurError("model");
  }

  try {
    const result = detector.detect(photo.canvas);
    return result.detections
      .map((d) => d.boundingBox)
      .filter((box): box is NonNullable<typeof box> => box !== undefined)
      .map((box) => ({
        x: box.originX,
        y: box.originY,
        width: box.width,
        height: box.height,
      }));
  } catch {
    throw new FaceBlurError("model");
  }
}

function expand(rect: Rect, photo: PreparedPhoto): Rect {
  const dx = rect.width * BOX_EXPAND;
  const dy = rect.height * BOX_EXPAND;
  const x = Math.max(0, rect.x - dx);
  const y = Math.max(0, rect.y - dy);
  return {
    x,
    y,
    width: Math.min(photo.width - x, rect.width + dx * 2),
    height: Math.min(photo.height - y, rect.height + dy * 2),
  };
}

/**
 * 지정한 영역을 가린 JPEG을 만든다. **업로드 대상은 이 함수의 반환값뿐이다.**
 *
 * 자동 검출분은 블러로, 수동 마스킹분은 불투명 사각형으로 가린다.
 * 수동 마스킹까지 블러로 처리하면 "사용자가 직접 가렸다"는 확신을 주지 못한다.
 */
export async function renderMasked(
  photo: PreparedPhoto,
  blurRects: readonly Rect[],
  solidRects: readonly Rect[] = [],
): Promise<Blob> {
  const out = document.createElement("canvas");
  out.width = photo.width;
  out.height = photo.height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new FaceBlurError("encode");

  ctx.drawImage(photo.canvas, 0, 0);

  for (const rect of blurRects) {
    const box = expand(rect, photo);
    const radius = Math.max(BLUR_MIN_PX, Math.min(box.width, box.height) * BLUR_RATIO);

    ctx.save();
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.width, box.height);
    ctx.clip();
    // 원본 캔버스를 블러 필터로 다시 그린다. 잘라낸 영역에만 적용된다.
    ctx.filter = `blur(${radius}px)`;
    ctx.drawImage(photo.canvas, 0, 0);
    ctx.restore();
  }

  ctx.filter = "none";
  for (const rect of solidRects) {
    // 불투명 채움은 되돌릴 수 없다. 수동 마스킹은 확실한 쪽을 쓴다.
    ctx.fillStyle = "#0F172A";
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  return new Promise<Blob>((resolve, reject) => {
    out.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new FaceBlurError("encode"))),
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}
