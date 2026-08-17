/**
 * 단계 1 — 사진 · 상세서 §5.4, §9.6
 *
 * 이 단계가 제품에서 가장 중요한 약속을 지킨다:
 * **원본은 기기를 떠나지 않는다.** 검출도 블러도 브라우저 안에서 끝나고,
 * 업로드되는 것은 가림 처리된 `blurred`뿐이다 (§1.4·§7.5).
 *
 * 실패 경로를 전부 살려 둔다 (§9.6):
 *   검출 0건       → 안내만 하고 진행 허용 (얼굴 없는 사진이 오히려 정상이다)
 *   모델 로드 실패 → 수동 마스킹 **필수** (가려졌는지 확인할 방법이 없으므로)
 */
import { useEffect, useRef, useState } from "react";

import { Badge, Button } from "@/components/base";
import { CameraIcon, WarningIcon } from "@/components/icons";
import {
  ALLOWED_TYPES,
  detectFaces,
  FaceBlurError,
  preparePhoto,
  renderMasked,
  validatePhotoFile,
  type PreparedPhoto,
  type Rect,
} from "./face-blur";
import { ManualMask } from "./manual-mask";
import { EMPTY_PHOTO, type PhotoState } from "./state";

/** 준비된 캔버스를 그대로 보여준다 (data URL 변환 없이 — 메모리 2배를 아낀다). */
function CanvasPreview({ photo }: { photo: PreparedPhoto }) {
  const holderRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    photo.canvas.style.width = "100%";
    photo.canvas.style.height = "auto";
    photo.canvas.style.display = "block";
    holder.replaceChildren(photo.canvas);
  }, [photo]);

  return <div ref={holderRef} className="overflow-hidden rounded-[10px]" />;
}

export function StepPhoto({
  photo,
  onPatch,
  onExifLocation,
}: {
  photo: PhotoState;
  onPatch: (patch: Partial<PhotoState>) => void;
  /** EXIF에 촬영 좌표가 있으면 단계 2의 초기값으로 쓴다 (§5.4) */
  onExifLocation: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  /** 사진을 바꿨을 때 이전 처리 결과가 늦게 도착해 덮어쓰는 것을 막는다. */
  const runRef = useRef(0);

  /** 가림 결과를 다시 만든다. 마스크를 더하거나 지울 때마다 호출된다. */
  async function rerender(prepared: PreparedPhoto, autoRects: Rect[], manualRects: Rect[]) {
    const run = runRef.current;
    try {
      const blob = await renderMasked(prepared, autoRects, manualRects);
      if (run !== runRef.current) return;
      onPatch({ blurred: blob, previewUrl: URL.createObjectURL(blob), status: "ready" });
    } catch {
      if (run !== runRef.current) return;
      onPatch({ status: "ready", error: "사진을 처리하지 못했습니다. 다시 시도해 주세요." });
    }
  }

  async function onFileSelected(file: File) {
    const invalid = validatePhotoFile(file);
    if (invalid) {
      onPatch({ ...EMPTY_PHOTO, error: invalid });
      return;
    }

    const run = (runRef.current += 1);
    setEditing(false);
    onPatch({ ...EMPTY_PHOTO, file, status: "processing" });
    onExifLocation(file);

    let prepared: PreparedPhoto;
    try {
      prepared = await preparePhoto(file);
    } catch {
      if (run !== runRef.current) return;
      onPatch({ status: "empty", error: "사진을 열지 못했습니다. 다른 사진을 선택해 주세요." });
      return;
    }
    if (run !== runRef.current) return;
    onPatch({ prepared });

    let faces: Rect[] = [];
    let modelFailed = false;
    try {
      faces = await detectFaces(prepared);
    } catch (error) {
      // 모델을 못 쓰면 수동 마스킹으로 넘긴다. 제보 자체를 막지는 않는다 (§9.6).
      if (error instanceof FaceBlurError && error.kind === "model") {
        modelFailed = true;
      } else {
        if (run !== runRef.current) return;
        onPatch({ status: "empty", error: "사진을 처리하지 못했습니다." });
        return;
      }
    }
    if (run !== runRef.current) return;

    onPatch({ autoRects: faces, faceCount: faces.length, modelFailed });
    if (modelFailed) setEditing(true);
    await rerender(prepared, faces, []);
  }

  function onManualChange(next: Rect[]) {
    onPatch({ manualRects: next });
    if (photo.prepared) void rerender(photo.prepared, photo.autoRects, next);
  }

  const processing = photo.status === "processing";
  const needsManual = photo.modelFailed && photo.manualRects.length === 0;

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={inputRef}
        type="file"
        accept={ALLOWED_TYPES.join(",")}
        // 모바일에서는 카메라를 바로 연다. 데스크톱은 파일 선택기로 동작한다.
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void onFileSelected(file);
          // 같은 파일을 다시 골라도 change가 오도록 비운다.
          e.target.value = "";
        }}
      />

      {photo.error ? (
        <p
          role="alert"
          className="text-body-sm flex items-start gap-2 rounded-[10px] p-3"
          style={{ backgroundColor: "var(--badge-danger-bg)", color: "var(--badge-danger-fg)" }}
        >
          <WarningIcon size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          {photo.error}
        </p>
      ) : null}

      {photo.prepared === null ? (
        <div
          className="flex flex-col items-center gap-4 rounded-[14px] px-4 py-12 text-center"
          style={{ border: "2px dashed var(--border)" }}
        >
          <CameraIcon size={48} aria-hidden="true" style={{ color: "var(--muted-foreground)" }} />
          <div>
            <p className="text-body font-semibold">위험한 지점을 촬영해 주세요</p>
            <p className="text-body-sm mt-1" style={{ color: "var(--muted-foreground)" }}>
              사진 속 얼굴은 기기 안에서 자동으로 가려집니다. 원본은 전송되지 않습니다.
            </p>
          </div>
          <Button size="lg" onClick={() => inputRef.current?.click()}>
            사진 선택
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {processing ? (
            /* §5.4 처리 중 — 원본 미리보기 + 반투명 오버레이 + 스피너 24px */
            <div className="relative">
              <CanvasPreview photo={photo.prepared} />
              <div
                className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-[10px]"
                style={{ backgroundColor: "var(--scrim)" }}
              >
                <span
                  className="sw-spin inline-block h-6 w-6 rounded-full"
                  aria-hidden="true"
                  style={{ border: "3px solid var(--on-accent)", borderTopColor: "transparent" }}
                />
                <p
                  className="text-body-sm px-4 text-center font-semibold"
                  style={{ color: "var(--on-accent)" }}
                >
                  기기 안에서 얼굴을 가리는 중입니다. 원본은 서버로 전송되지 않습니다.
                </p>
              </div>
            </div>
          ) : editing ? (
            <ManualMask
              photo={photo.prepared}
              rects={photo.manualRects}
              onChange={onManualChange}
            />
          ) : photo.previewUrl ? (
            <img
              src={photo.previewUrl}
              alt="얼굴을 가린 뒤의 제보 사진 미리보기"
              className="w-full rounded-[10px]"
              style={{ border: "1px solid var(--border)" }}
            />
          ) : null}

          {/* 처리 결과를 스크린리더에도 알린다 (§5.4 3·4) */}
          <div aria-live="polite" className="flex flex-wrap items-center gap-2">
            {processing ? null : photo.modelFailed ? (
              <Badge tone="warning">자동 얼굴 인식을 사용할 수 없습니다. 직접 가려 주세요</Badge>
            ) : photo.faceCount > 0 ? (
              <Badge tone="success">얼굴 {photo.faceCount}곳을 가렸습니다</Badge>
            ) : photo.status === "ready" ? (
              <Badge tone="neutral" icon={null}>
                가려야 할 얼굴을 찾지 못했습니다
              </Badge>
            ) : null}

            {photo.manualRects.length > 0 ? (
              <Badge tone="info">직접 가린 영역 {photo.manualRects.length}곳</Badge>
            ) : null}
          </div>

          {needsManual && !processing ? (
            <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
              얼굴이 있다면 직접 가려 주세요. 가린 영역이 없으면 다음 단계로 넘어갈 수 없습니다.
            </p>
          ) : null}

          {!processing ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant={needsManual ? "primary" : "secondary"}
                onClick={() => setEditing((v) => !v)}
              >
                {editing ? "가림 편집 마치기" : "가릴 영역 직접 지정"}
              </Button>
              <Button variant="ghost" onClick={() => inputRef.current?.click()}>
                다른 사진 선택
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
