/**
 * 화면 ④ 시민 제보 — 상세서 §5.4, §7.5, §9.3
 *
 * 4단계 상태머신을 여기 한 곳에 둔다. 단계 컴포넌트는 표시만 맡는다 —
 * 뒤로 갔다 와도 입력이 살아 있어야 하기 때문이다 (§7.5).
 *
 * 지켜야 할 것:
 *  - 원본 사진은 업로드하지 않는다. 나가는 것은 `photo.blurred`뿐 (§1.4)
 *  - **AI 분석 실패는 제보 실패가 아니다** (§5.4)
 *  - 제보 POST는 자동 재시도하지 않는다. 중복 생성 위험이 있다 (§9.3)
 *  - 로그인 때문에 작성 내용이 날아가지 않는다 (§7-0)
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/app-shell";
import { Button, toast } from "@/components/base";
import { ArrowLeftIcon } from "@/components/icons";
import { StepDetail } from "@/features/report/step-detail";
import { StepLocation } from "@/features/report/step-location";
import { StepPhoto } from "@/features/report/step-photo";
import { StepSubmit } from "@/features/report/step-submit";
import {
  blobToDataUrl,
  clearDraft,
  dataUrlToBlob,
  loadDraft,
  saveDraft,
} from "@/features/report/draft";
import { preparePhoto } from "@/features/report/face-blur";
import {
  blockReason,
  canAdvance,
  INITIAL_STATE,
  STEP_TITLE,
  type PhotoState,
  type ReportState,
  type Step,
  type SubmitPhase,
  type SubmitResult,
} from "@/features/report/state";
import { useSession } from "@/hooks/use-session";
import {
  attachReportPhoto,
  cellsQuery,
  insertReport,
  invokeAnalyzeReport,
  uploadReportPhoto,
  type ReportRow,
} from "@/lib/data";
import { cellIdAt, extractExifGps, isServiceArea } from "@/lib/geo";

export const Route = createFileRoute("/report")({
  head: () => ({ meta: [{ title: "제보하기 · 성남 세이프워크" }] }),
  component: ReportScreen,
});

const TOTAL_STEPS = 4;

/** 세션이 끊긴 상태에서의 실패인지 판별한다 (§7-0 세션 만료 처리). */
function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  const code = (error as { code?: string } | null)?.code ?? "";
  return message.includes("jwt") || message.includes("unauthor") || code === "42501";
}

function ReportScreen() {
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useSession();
  const cells = useQuery(cellsQuery);

  const [state, setState] = useState<ReportState>(INITIAL_STATE);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [submitPhase, setSubmitPhase] = useState<SubmitPhase>("confirm");
  const [submitResult, setSubmitResult] = useState<SubmitResult | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  /** 이미 만들어진 제보 행. 재시도 시 다시 insert 하지 않기 위해 붙든다 (§9.3). */
  const createdRef = useRef<ReportRow | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const restoredRef = useRef(false);

  const knownCellIds = useMemo(
    () => new Set((cells.data ?? []).map((c) => c.cell_id)),
    [cells.data],
  );

  function patchPhoto(patch: Partial<PhotoState>) {
    setState((prev) => {
      // 이전 미리보기 URL은 교체 시점에 반드시 해제한다 (누수 방지).
      if (patch.previewUrl !== undefined && prev.photo.previewUrl) {
        URL.revokeObjectURL(prev.photo.previewUrl);
      }
      return { ...prev, photo: { ...prev.photo, ...patch } };
    });
  }

  // ── 초안 복원 (§7-0) ──────────────────────────────────────────────────
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;

    const draft = loadDraft();
    if (!draft) return;

    void (async () => {
      const location =
        draft.lat !== null && draft.lng !== null ? { lat: draft.lat, lng: draft.lng } : null;

      let photoPatch: Partial<PhotoState> = {};
      if (draft.photoDataUrl) {
        const blob = dataUrlToBlob(draft.photoDataUrl);
        if (blob) {
          // 이미 가림 처리가 끝난 사진이다. 단계 1로 돌아가도 보이도록 캔버스를 복원한다.
          const file = new File([blob], "report.jpg", { type: blob.type });
          const prepared = await preparePhoto(file).catch(() => null);
          photoPatch = {
            blurred: blob,
            previewUrl: URL.createObjectURL(blob),
            status: "ready",
            ...(prepared ? { prepared } : {}),
          };
        }
      }

      setState((prev) => {
        const next: ReportState = {
          ...prev,
          location,
          address: draft.address,
          /*
           * ⚠ 복원한 좌표를 **믿지 않는다.**
           * 저장된 값이라는 이유로 `inService`를 참으로 두면 §5.4 경계 가드가
           * 한 번도 실행되지 않는다. 사용자가 단계 3까지 간 뒤 단계 2로 돌아가
           * 핀을 성남시 밖으로 옮기면 그 상태가 그대로 초안에 담기기 때문이다.
           * `false`로 두면 아래 재검증 effect가 격자 목록으로 다시 판정한다.
           */
          inService: false,
          hazardType: draft.hazardType,
          description: draft.description,
          urgency: draft.urgency,
          photo: { ...prev.photo, ...photoPatch },
        };
        /*
         * 전부 채워져 있어도 **전송 단계로 건너뛰지 않는다.**
         * 위치가 아직 검증되지 않았으므로 단계 2를 거치게 해서 가드를 태운다.
         * 사진·유형·설명은 그대로 남아 있으니 사용자가 다시 입력할 일은 없다.
         */
        const resumeStep: Step = next.photo.blurred !== null ? 2 : 1;
        return { ...next, step: resumeStep };
      });
      toast.info("작성 중이던 제보를 이어서 진행합니다.");
    })();
  }, []);

  // 단계가 바뀌면 제목으로 포커스를 옮긴다 (§8.2 — 스크린리더가 새 단계를 읽는다).
  useEffect(() => {
    headingRef.current?.focus();
  }, [state.step]);

  /** 사진 EXIF에 촬영 좌표가 있으면 위치 단계의 초기값으로 쓴다 (§5.4). */
  function onExifLocation(file: File) {
    void extractExifGps(file).then((point) => {
      if (!point) return;
      setState((prev) => {
        // 사용자가 이미 위치를 정했으면 덮어쓰지 않는다.
        if (prev.location !== null) return prev;
        // 서비스 범위 판정은 StepLocation이 격자 도착 시점까지 책임진다.
        return { ...prev, location: point };
      });
    });
  }

  function goTo(step: Step) {
    setState((prev) => ({ ...prev, step }));
  }

  function onNext() {
    if (state.step === 3 && state.hazardType === null) {
      setDetailError("위험 유형을 선택해 주세요.");
      return;
    }
    if (!canAdvance(state)) return;
    setDetailError(null);
    goTo((state.step + 1) as Step);
  }

  /** 로그인 화면으로 보내기 전에 작성 내용을 보존한다 (§7-0). */
  async function preserveAndSignIn() {
    const photoDataUrl = state.photo.blurred ? await blobToDataUrl(state.photo.blurred) : null;
    saveDraft({
      lat: state.location?.lat ?? null,
      lng: state.location?.lng ?? null,
      address: state.address,
      hazardType: state.hazardType,
      description: state.description,
      urgency: state.urgency,
      photoDataUrl,
    });
    await navigate({ to: "/auth", search: { next: "/report" } });
  }

  // ── 전송 파이프라인 (§5.4 단계 4) ─────────────────────────────────────
  async function submit() {
    if (sessionLoading) return;
    if (!user) {
      await preserveAndSignIn();
      return;
    }
    if (!state.photo.blurred || !state.location || !state.hazardType) return;

    /*
     * §5.4 경계 가드를 전송 직전에 한 번 더 확인한다.
     * 단계 이동 가드(`canAdvance`)만 믿으면, 초안 복원처럼 단계를 거치지 않고
     * 상태가 들어오는 경로에서 시 밖 좌표가 그대로 저장될 수 있다.
     * 화면 이동은 막을 수 있어도 **DB에 남는 것은 되돌리기 어렵다.**
     *
     * 단, 격자 목록이 **아직 안 왔을 때는 판정하지 않는다.** 빈 집합으로 물으면
     * `isServiceArea()`는 성남시청조차 "시 밖"이라고 답한다. 우리 데이터가 늦었다는
     * 이유로 정당한 제보를 막는 쪽이, 좁은 우회 경로를 남기는 쪽보다 나쁘다.
     */
    if (knownCellIds.size > 0 && !isServiceArea(state.location, knownCellIds)) {
      setSubmitPhase("failed");
      setSubmitError("성남시 내 지점만 제보할 수 있습니다. 위치를 다시 확인해 주세요.");
      setState((prev) => ({ ...prev, inService: false, step: 2 }));
      return;
    }

    setSubmitError(null);
    setSubmitPhase("uploading");

    try {
      // 1/2 — 제보 행 생성 후 사진 업로드.
      // 재시도로 들어왔다면 이미 만든 행을 재사용한다 (중복 제보 방지, §9.3).
      let row = createdRef.current;
      if (!row) {
        row = await insertReport(user.id, {
          lat: state.location.lat,
          lng: state.location.lng,
          address: state.address,
          cellId: cellIdAt(state.location),
          hazardType: state.hazardType,
          description: state.description.trim() || null,
          urgency: state.urgency,
        });
        createdRef.current = row;
      }

      const path = await uploadReportPhoto(user.id, row.id, state.photo.blurred);
      await attachReportPhoto(row.id, path);

      // 2/2 — AI 분석. **여기서부터는 무슨 일이 있어도 성공으로 끝난다.**
      setSubmitPhase("analyzing");
      const analysis = await invokeAnalyzeReport(row.id, path);

      setSubmitResult({
        reportNo: row.report_no,
        category: analysis.category ?? null,
        severity: analysis.severity ?? null,
        summary: analysis.summary ?? null,
        analyzed: analysis.status === "done",
      });
      setSubmitPhase("done");
      clearDraft();
    } catch (error) {
      // 여기 오는 것은 사진 업로드·행 생성 실패뿐이다. 입력값은 전부 남긴다 (§9.3).
      setSubmitPhase("failed");

      if (isAuthError(error)) {
        toast.error("로그인이 만료되었습니다. 다시 로그인해 주세요.");
        await preserveAndSignIn();
        return;
      }
      setSubmitError("사진을 전송하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.");
    }
  }

  const blocked = blockReason(state);
  const isDone = state.step === 4 && submitPhase === "done";

  return (
    <AppShell title="제보하기" back>
      <div className="mx-auto flex max-w-2xl flex-col gap-5 px-4 pb-10 pt-4">
        {/* §5.4 진행 표시기 — 4px 바 + "N / 4" */}
        {!isDone ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h1 ref={headingRef} tabIndex={-1} className="text-h3 outline-none">
                {STEP_TITLE[state.step]}
              </h1>
              <p className="text-body-sm num" style={{ color: "var(--muted-foreground)" }}>
                {state.step} / {TOTAL_STEPS}
              </p>
            </div>
            <div
              role="progressbar"
              aria-valuenow={state.step}
              aria-valuemin={1}
              aria-valuemax={TOTAL_STEPS}
              aria-label="제보 진행 단계"
              className="h-1 w-full overflow-hidden rounded-full"
              style={{ backgroundColor: "var(--muted)" }}
            >
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${(state.step / TOTAL_STEPS) * 100}%`,
                  backgroundColor: "var(--accent)",
                  transitionDuration: "var(--dur-normal)",
                }}
              />
            </div>
          </div>
        ) : (
          <h1 ref={headingRef} tabIndex={-1} className="sr-only outline-none">
            제보 완료
          </h1>
        )}

        {state.step === 1 ? (
          <StepPhoto photo={state.photo} onPatch={patchPhoto} onExifLocation={onExifLocation} />
        ) : null}

        {state.step === 2 ? (
          <StepLocation
            location={state.location}
            address={state.address}
            inService={state.inService}
            knownCellIds={knownCellIds}
            onChange={(next) =>
              setState((prev) => ({
                ...prev,
                location: next.location,
                address: next.address,
                inService: next.inService,
              }))
            }
          />
        ) : null}

        {state.step === 3 ? (
          <StepDetail
            hazardType={state.hazardType}
            description={state.description}
            urgency={state.urgency}
            error={detailError}
            onChange={(patch) => {
              setState((prev) => ({ ...prev, ...patch }));
              if (patch.hazardType) setDetailError(null);
            }}
          />
        ) : null}

        {state.step === 4 ? (
          <StepSubmit
            phase={submitPhase}
            result={submitResult}
            error={submitError}
            previewUrl={state.photo.previewUrl}
            address={state.address}
            hazardType={state.hazardType}
            description={state.description}
            urgency={state.urgency}
            onSubmit={() => void submit()}
            onRetry={() => void submit()}
          />
        ) : null}

        {/* 단계 이동 — 완료 화면과 전송 중에는 숨긴다 */}
        {!isDone && submitPhase !== "uploading" && submitPhase !== "analyzing" ? (
          <div className="flex flex-col gap-2">
            {blocked && state.step !== 4 ? (
              <p
                className="text-caption"
                style={{ color: "var(--muted-foreground)" }}
                aria-live="polite"
              >
                {blocked}
              </p>
            ) : null}

            <div className="flex gap-2">
              {state.step > 1 ? (
                <Button
                  variant="secondary"
                  onClick={() => goTo((state.step - 1) as Step)}
                  startIcon={<ArrowLeftIcon size={18} />}
                >
                  이전
                </Button>
              ) : null}

              {state.step < 4 ? (
                <Button
                  size="lg"
                  fullWidth
                  onClick={onNext}
                  // §7.5 — 조건을 만족하지 못하면 실제로 누를 수 없게 한다.
                  // 단계 3의 미선택만 예외다. 눌러야 "무엇이 빠졌는지" 알려줄 수 있다.
                  disabled={state.step !== 3 && !canAdvance(state)}
                >
                  다음
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
