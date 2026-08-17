/**
 * 제보 관리 — 상세서 §5.5, §9.7, §9.3
 *
 * 중복 군집(§5.5): 같은 파손을 여러 사람이 신고하면 목록이 같은 이슈로 뒤덮인다.
 * 담당자에게 필요한 수치는 "제보 12건"이 아니라 **"중복 제거 시 3개 이슈"**다.
 * 임베딩 군집은 Phase 3-7에서 보류했으므로 **거리 50m + 동일 유형**으로 묶는다.
 * 단순하지만 같은 지점의 중복은 대부분 잡힌다.
 *
 * 상태 변경은 낙관적 업데이트로 즉시 반영하고 실패 시 되돌린다(§5.5).
 * 되돌릴 때 토스트로 반드시 알린다 — 조용히 되돌리면 담당자가 바뀐 줄 안다.
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { Badge, Button, Modal, TextAreaField, toast } from "@/components/base";
import { CameraIcon, ExternalLinkIcon, ZoomInIcon } from "@/components/icons";
import { distanceM } from "@/lib/geo";
import { updateReportStatus, type ReportRow } from "@/lib/data";
import { relativeTime } from "@/lib/fetch-state";
import { HAZARD_LABEL, REPORT_STATUS } from "@/lib/risk";

/** §5.5 보류안 — 이 거리 안의 동일 유형 제보를 한 이슈로 본다 */
const CLUSTER_RADIUS_M = 50;

/** §9.7 — 반려 사유는 10자 이상. DB 트리거도 같은 규칙을 강제한다 */
const REJECT_NOTE_MIN = 10;

export interface ReportGroup {
  key: string;
  hazardType: string;
  reports: ReportRow[];
}

/**
 * 거리 50m + 동일 `hazard_type` 단순 군집.
 * 최신 제보를 대표로 두고, 이후 제보를 가장 가까운 기존 군집에 붙인다.
 */
function clusterReports(reports: readonly ReportRow[]): ReportGroup[] {
  const groups: ReportGroup[] = [];

  for (const report of reports) {
    const match = groups.find(
      (g) =>
        g.hazardType === report.hazard_type &&
        g.reports.some(
          (r) =>
            distanceM({ lat: r.lat, lng: r.lng }, { lat: report.lat, lng: report.lng }) <=
            CLUSTER_RADIUS_M,
        ),
    );
    if (match) match.reports.push(report);
    else groups.push({ key: report.id, hazardType: report.hazard_type, reports: [report] });
  }

  // 제보가 많이 몰린 이슈가 위로 온다 — 그것이 우선 처리 대상이다.
  return groups.sort((a, b) => b.reports.length - a.reports.length);
}

function StatusBadge({ status }: { status: string }) {
  const meta = REPORT_STATUS[status];
  if (!meta) {
    return (
      <Badge tone="neutral" icon={null}>
        {status}
      </Badge>
    );
  }
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

interface PendingChange {
  report: ReportRow;
  next: string;
}

export function ReportGroups({
  reports,
  thumbs,
}: {
  reports: readonly ReportRow[];
  thumbs: Map<string, string> | undefined;
}) {
  const queryClient = useQueryClient();
  const groups = useMemo(() => clusterReports(reports), [reports]);
  const [pending, setPending] = useState<PendingChange | null>(null);
  const [previewReport, setPreviewReport] = useState<ReportRow | null>(null);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | undefined>(undefined);

  const mutation = useMutation({
    mutationFn: ({ report, next, adminNote }: PendingChange & { adminNote?: string }) =>
      updateReportStatus(report.id, next, adminNote),

    // 낙관적 업데이트 — 목록을 즉시 바꾸고, 실패하면 되돌린다 (§5.5)
    onMutate: async ({ report, next }) => {
      await queryClient.cancelQueries({ queryKey: ["admin-reports"] });
      const previous = queryClient.getQueryData<ReportRow[]>(["admin-reports"]);
      queryClient.setQueryData<ReportRow[]>(["admin-reports"], (old) =>
        (old ?? []).map((r) => (r.id === report.id ? { ...r, status: next } : r)),
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      queryClient.setQueryData(["admin-reports"], context?.previous);
      toast.error("상태를 변경하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    },
    onSuccess: () => {
      toast.success("상태를 변경했습니다.");
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-reports"] });
    },
  });

  function requestChange(report: ReportRow, next: string) {
    const meta = REPORT_STATUS[next];
    // §5.5 — resolved·rejected는 되돌리기 어렵다. 확인 모달을 반드시 거친다.
    if (meta?.confirm) {
      setPending({ report, next });
      setNote("");
      setNoteError(undefined);
      return;
    }
    mutation.mutate({ report, next });
  }

  function confirmChange() {
    if (!pending) return;
    if (pending.next === "rejected") {
      if (note.trim().length < REJECT_NOTE_MIN) {
        setNoteError(`반려 사유를 ${REJECT_NOTE_MIN}자 이상 입력해 주세요.`);
        return;
      }
      mutation.mutate({ ...pending, adminNote: note.trim() });
    } else {
      mutation.mutate(pending);
    }
    setPending(null);
  }

  const totalReports = reports.length;

  return (
    <div className="flex flex-col gap-4">
      {/* §5.5 — 중복 그룹화 헤더 */}
      <p className="text-body-sm" aria-live="polite">
        제보 <span className="num font-semibold">{totalReports}</span>건 ·{" "}
        <span style={{ color: "var(--muted-foreground)" }}>
          중복 제거 시 <span className="num font-semibold">{groups.length}</span>개 이슈
        </span>
      </p>

      {groups.length === 0 ? (
        <p className="text-body-sm py-8 text-center" style={{ color: "var(--muted-foreground)" }}>
          접수된 제보가 없습니다.
        </p>
      ) : null}

      <ul className="flex list-none flex-col gap-4">
        {groups.map((group) => {
          const lead = group.reports[0];
          if (!lead) return null;
          return (
            <li
              key={group.key}
              className="flex flex-col gap-2 rounded-[14px] p-3"
              style={{ border: "1px solid var(--border)", backgroundColor: "var(--card)" }}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-semibold">
                  {HAZARD_LABEL[group.hazardType] ?? group.hazardType}
                </span>
                {group.reports.length > 1 ? (
                  <Badge tone="info">동일 지점 {group.reports.length}건</Badge>
                ) : null}
              </div>

              <ul className="flex list-none flex-col gap-2">
                {group.reports.map((report) => {
                  const thumb = report.photo_url ? thumbs?.get(report.photo_url) : undefined;
                  const meta = REPORT_STATUS[report.status];
                  return (
                    <li
                      key={report.id}
                      className="flex min-h-20 items-center gap-3 rounded-[10px] p-2.5 transition-colors"
                      style={{ backgroundColor: "var(--muted)" }}
                    >
                      {/* 사진 썸네일 & 크게 보기 버튼 */}
                      {thumb ? (
                        <button
                          type="button"
                          onClick={() => setPreviewReport(report)}
                          className="group relative flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--card)] transition-all hover:border-[var(--accent)] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                          title="사진 크게 보기"
                          aria-label="사진 크게 보기"
                        >
                          <img
                            src={thumb}
                            alt=""
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                          />
                          <div
                            className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
                            aria-hidden="true"
                          >
                            <ZoomInIcon size={24} className="text-white drop-shadow" />
                          </div>
                          <div
                            className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white shadow"
                            aria-hidden="true"
                          >
                            <ZoomInIcon size={12} />
                          </div>
                        </button>
                      ) : (
                        <div
                          aria-hidden="true"
                          className="flex h-20 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-[var(--border)]"
                          style={{
                            backgroundColor: "var(--card)",
                            color: "var(--muted-foreground)",
                          }}
                        >
                          <CameraIcon size={22} />
                          <span className="text-[10px]">사진 없음</span>
                        </div>
                      )}

                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={report.status} />
                          {report.urgency === "urgent" ? <Badge tone="warning">긴급</Badge> : null}
                          {report.severity !== null ? (
                            <span className="text-caption num">심각도 {report.severity}/5</span>
                          ) : null}
                        </div>
                        <p className="text-body-sm font-medium truncate">
                          {report.address ?? "주소 정보 없음"}
                        </p>
                        {report.ai_summary ? (
                          <p
                            className="text-caption line-clamp-2"
                            style={{ color: "var(--muted-foreground)" }}
                          >
                            {report.ai_summary}
                          </p>
                        ) : null}
                        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
                          <span className="num">{report.report_no ?? "—"}</span> ·{" "}
                          {relativeTime(report.created_at)}
                        </p>
                      </div>

                      {/* 상태 변경 — 전이 가능한 상태만 보여준다 (§5.5 표) */}
                      <div className="flex shrink-0 flex-wrap gap-1">
                        {(meta?.next ?? []).map((next) => (
                          <Button
                            key={next}
                            variant={next === "rejected" ? "ghost" : "secondary"}
                            size="sm"
                            onClick={() => requestChange(report, next)}
                          >
                            {REPORT_STATUS[next]?.label ?? next}
                          </Button>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>

      {/* 사진 크게 보기 모달 */}
      <Modal
        open={previewReport !== null}
        onOpenChange={(open) => {
          if (!open) setPreviewReport(null);
        }}
        title={
          previewReport
            ? `[${previewReport.report_no ?? "제보"}] ${HAZARD_LABEL[previewReport.hazard_type] ?? previewReport.hazard_type}`
            : "제보 사진 상세"
        }
        size="lg"
      >
        {previewReport ? (
          <div className="flex flex-col gap-4">
            {/* 상단 태그 및 원본 링크 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={previewReport.status} />
                {previewReport.urgency === "urgent" ? <Badge tone="warning">긴급</Badge> : null}
                {previewReport.severity !== null ? (
                  <Badge tone="neutral">심각도 {previewReport.severity}/5</Badge>
                ) : null}
              </div>
              {previewReport.photo_url && thumbs?.get(previewReport.photo_url) ? (
                <a
                  href={thumbs.get(previewReport.photo_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-caption inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  <ExternalLinkIcon size={16} aria-hidden="true" />새 탭에서 원본 보기
                </a>
              ) : null}
            </div>

            {/* 큰 사진 표시 영역 */}
            {previewReport.photo_url && thumbs?.get(previewReport.photo_url) ? (
              <div
                className="flex max-h-[60vh] w-full items-center justify-center overflow-hidden rounded-[14px] p-2"
                style={{ backgroundColor: "var(--muted)" }}
              >
                <img
                  src={thumbs.get(previewReport.photo_url)}
                  alt={`${previewReport.address ?? "제보"} 현장 사진`}
                  className="max-h-[55vh] w-auto max-w-full rounded-[10px] object-contain shadow-sm"
                />
              </div>
            ) : (
              <div
                className="flex h-48 flex-col items-center justify-center gap-2 rounded-[14px]"
                style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
              >
                <CameraIcon size={36} />
                <p className="text-body-sm">등록된 사진이 없습니다.</p>
              </div>
            )}

            {/* 제보 상세 정보 카드 */}
            <div
              className="flex flex-col gap-2 rounded-[12px] p-3 text-body-sm"
              style={{ backgroundColor: "var(--muted)" }}
            >
              <div>
                <span className="font-semibold text-[var(--color-fg)]">위치: </span>
                <span className="text-[var(--color-fg)]">
                  {previewReport.address ?? "주소 정보 없음"}
                </span>
              </div>
              <div>
                <span className="font-semibold text-[var(--color-fg)]">접수 시간: </span>
                <span className="text-[var(--muted-foreground)]">
                  {new Date(previewReport.created_at).toLocaleString("ko-KR")} (
                  {relativeTime(previewReport.created_at)})
                </span>
              </div>
              {previewReport.ai_summary ? (
                <div>
                  <span className="font-semibold text-[var(--color-fg)]">AI 분석 요약: </span>
                  <span className="text-[var(--color-fg)]">{previewReport.ai_summary}</span>
                </div>
              ) : null}
              {previewReport.description ? (
                <div>
                  <span className="font-semibold text-[var(--color-fg)]">제보자 메모: </span>
                  <span className="text-[var(--color-fg)]">{previewReport.description}</span>
                </div>
              ) : null}
              {previewReport.admin_note ? (
                <div>
                  <span className="font-semibold text-[var(--danger,red)]">
                    관리자 메모 / 반려 사유:{" "}
                  </span>
                  <span className="text-[var(--color-fg)]">{previewReport.admin_note}</span>
                </div>
              ) : null}
            </div>

            {/* 모달 내 빠른 상태 변경 버튼 */}
            {(() => {
              const meta = REPORT_STATUS[previewReport.status];
              const nextStatuses = meta?.next ?? [];
              if (nextStatuses.length === 0) return null;
              return (
                <div
                  className="flex flex-col gap-2 pt-3"
                  style={{ borderTop: "1px solid var(--border)" }}
                >
                  <span
                    className="text-caption font-medium"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    상태 변경:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {nextStatuses.map((next) => (
                      <Button
                        key={next}
                        variant={next === "rejected" ? "ghost" : "primary"}
                        size="sm"
                        onClick={() => {
                          const target = previewReport;
                          setPreviewReport(null);
                          requestChange(target, next);
                        }}
                      >
                        {REPORT_STATUS[next]?.label ?? next} 처리
                      </Button>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : null}
      </Modal>

      {/* 상태 변경 확인 모달 (조치완료/반려) */}
      <Modal
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) setPending(null);
        }}
        title={pending?.next === "rejected" ? "이 제보를 반려할까요?" : "조치 완료로 처리할까요?"}
        destructive
        confirm={{
          label: pending?.next === "rejected" ? "반려" : "조치 완료",
          onClick: confirmChange,
          variant: pending?.next === "rejected" ? "destructive" : "primary",
          loading: mutation.isPending,
        }}
      >
        <div className="flex flex-col gap-3">
          <p className="text-body-sm">
            {pending?.next === "rejected"
              ? "반려하면 제보자에게 사유가 그대로 표시됩니다."
              : "조치 완료는 최종 상태입니다. 이후에는 상태를 바꿀 수 없습니다."}
          </p>
          {pending?.next === "rejected" ? (
            <TextAreaField
              label="반려 사유"
              required
              value={note}
              maxLength={300}
              error={noteError}
              helper={`${REJECT_NOTE_MIN}자 이상 입력해 주세요. 제보자가 읽습니다.`}
              onChange={(e) => {
                setNote(e.target.value);
                if (noteError && e.target.value.trim().length >= REJECT_NOTE_MIN) {
                  setNoteError(undefined);
                }
              }}
            />
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
