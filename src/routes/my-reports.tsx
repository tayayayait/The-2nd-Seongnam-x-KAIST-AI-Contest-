/**
 * 내 제보 — 상세서 §5.5(상태 표), §8.3(시간 표기), §9.5
 *
 * RLS가 이미 본인 행만 통과시키므로 여기서 다시 필터하지 않는다.
 * 그래도 `user_id`로 조회하는 이유는 쿼리 캐시 키를 사용자별로 나누기 위해서다 —
 * 로그아웃 후 다른 계정으로 들어왔을 때 이전 목록이 잠깐 비치면 안 된다.
 */
import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";

import { AppShell } from "@/components/app-shell";
import { Badge, Button, Card, EmptyState, ErrorState, Modal, Skeleton } from "@/components/base";
import { CameraIcon, ExternalLinkIcon, ListIcon, ZoomInIcon } from "@/components/icons";
import { useSession } from "@/hooks/use-session";
import { fetchMyReports, signedPhotoUrls, type ReportRow } from "@/lib/data";
import { relativeTime } from "@/lib/fetch-state";
import { HAZARD_LABEL, REPORT_STATUS } from "@/lib/risk";

export const Route = createFileRoute("/my-reports")({
  head: () => ({ meta: [{ title: "내 제보 · 성남 세이프워크" }] }),
  component: MyReportsScreen,
});

function StatusBadge({ status }: { status: string }) {
  const meta = REPORT_STATUS[status];
  if (!meta)
    return (
      <Badge tone="neutral" icon={null}>
        {status}
      </Badge>
    );
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

function ReportItem({
  report,
  thumbUrl,
  onImageClick,
}: {
  report: ReportRow;
  thumbUrl: string | undefined;
  onImageClick?: () => void;
}) {
  const label = HAZARD_LABEL[report.hazard_type] ?? report.hazard_type;

  return (
    <Card>
      <div className="flex gap-3">
        {thumbUrl ? (
          <button
            type="button"
            onClick={onImageClick}
            className="group relative flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-[10px] border border-[var(--border)] bg-[var(--card)] transition-all hover:border-[var(--accent)] hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            title="사진 크게 보기"
            aria-label="사진 크게 보기"
          >
            <img
              src={thumbUrl}
              alt=""
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
            />
            <div
              className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
              aria-hidden="true"
            >
              <ZoomInIcon size={22} className="text-white drop-shadow" />
            </div>
            <div
              className="absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-white shadow"
              aria-hidden="true"
            >
              <ZoomInIcon size={10} />
            </div>
          </button>
        ) : (
          <div
            aria-hidden="true"
            className="flex h-20 w-20 shrink-0 flex-col items-center justify-center gap-1 rounded-[10px] border border-dashed border-[var(--border)]"
            style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
          >
            <CameraIcon size={22} />
            <span className="text-[10px]">사진 없음</span>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body font-semibold">{label}</span>
            <StatusBadge status={report.status} />
            {report.urgency === "urgent" ? <Badge tone="warning">긴급</Badge> : null}
          </div>

          <p className="text-body-sm truncate" style={{ color: "var(--muted-foreground)" }}>
            {report.address ?? "주소 정보 없음"}
          </p>

          {report.ai_summary ? <p className="text-body-sm">{report.ai_summary}</p> : null}

          {/* 반려 사유는 사용자가 다음에 무엇을 할지 정하는 근거다. 반드시 보여준다 (§9.1) */}
          {report.status === "rejected" && report.admin_note ? (
            <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
              반려 사유: {report.admin_note}
            </p>
          ) : null}

          <div
            className="text-caption flex flex-wrap gap-2"
            style={{ color: "var(--muted-foreground)" }}
          >
            <time dateTime={report.created_at}>{relativeTime(report.created_at)}</time>
            {report.report_no ? <span className="num">{report.report_no}</span> : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

function MyReportsScreen() {
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useSession();
  const [previewReport, setPreviewReport] = useState<ReportRow | null>(null);

  const reports = useQuery({
    queryKey: ["my-reports", user?.id ?? null] as const,
    queryFn: () => fetchMyReports(user?.id ?? ""),
    enabled: Boolean(user),
    staleTime: 60 * 1000,
  });

  // 썸네일은 private 버킷이라 서명 URL이 필요하다. 목록 전체를 한 번에 서명한다.
  const paths = (reports.data ?? [])
    .map((r) => r.photo_url)
    .filter((p): p is string => typeof p === "string" && p.length > 0);

  const thumbs = useQuery({
    queryKey: ["my-report-thumbs", paths] as const,
    queryFn: () => signedPhotoUrls(paths),
    enabled: paths.length > 0,
    staleTime: 30 * 60 * 1000,
  });

  return (
    <AppShell title="내 제보">
      <div className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-4">
        <h1 className="text-h2">내 제보</h1>

        {sessionLoading ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton style={{ height: "6rem" }} />
            <Skeleton style={{ height: "6rem" }} />
          </div>
        ) : !user ? (
          <EmptyState
            icon={<ListIcon size={48} />}
            title="로그인이 필요합니다"
            description="내가 보낸 제보와 처리 상태는 로그인 후 확인할 수 있습니다."
            action={{
              label: "로그인",
              onClick: () => void navigate({ to: "/auth", search: { next: "/my-reports" } }),
            }}
          />
        ) : reports.isPending ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton style={{ height: "6rem" }} />
            <Skeleton style={{ height: "6rem" }} />
            <Skeleton style={{ height: "6rem" }} />
          </div>
        ) : reports.isError ? (
          <ErrorState
            title="제보 목록을 불러오지 못했습니다"
            description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
            retryable
            onRetry={() => void reports.refetch()}
          />
        ) : (reports.data?.length ?? 0) === 0 ? (
          /* §4.10 — 빈 화면을 그대로 두지 않고 다음 행동을 제시한다 */
          <EmptyState
            icon={<CameraIcon size={48} />}
            title="아직 보낸 제보가 없습니다"
            description="위험한 보행 구간을 발견하면 사진으로 알려 주세요."
            action={{ label: "제보하기", onClick: () => void navigate({ to: "/report" }) }}
          />
        ) : (
          <>
            <p className="sr-only" aria-live="polite">
              제보 {reports.data?.length ?? 0}건이 표시되었습니다.
            </p>
            <ul className="flex list-none flex-col gap-3">
              {(reports.data ?? []).map((report) => (
                <li key={report.id}>
                  <ReportItem
                    report={report}
                    thumbUrl={report.photo_url ? thumbs.data?.get(report.photo_url) : undefined}
                    onImageClick={() => setPreviewReport(report)}
                  />
                </li>
              ))}
            </ul>

            <Button variant="secondary" fullWidth asChild>
              <Link to="/report">새 제보 보내기</Link>
            </Button>
          </>
        )}
      </div>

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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={previewReport.status} />
                {previewReport.urgency === "urgent" ? <Badge tone="warning">긴급</Badge> : null}
              </div>
              {previewReport.photo_url && thumbs.data?.get(previewReport.photo_url) ? (
                <a
                  href={thumbs.data.get(previewReport.photo_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-caption inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                >
                  <ExternalLinkIcon size={16} aria-hidden="true" />새 탭에서 원본 보기
                </a>
              ) : null}
            </div>

            {/* 큰 사진 표시 영역 */}
            {previewReport.photo_url && thumbs.data?.get(previewReport.photo_url) ? (
              <div
                className="flex max-h-[60vh] w-full items-center justify-center overflow-hidden rounded-[14px] p-2"
                style={{ backgroundColor: "var(--muted)" }}
              >
                <img
                  src={thumbs.data.get(previewReport.photo_url)}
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

            {/* 제보 상세 정보 */}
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
                <span className="font-semibold text-[var(--color-fg)]">제보 일시: </span>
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
              {previewReport.status === "rejected" && previewReport.admin_note ? (
                <div>
                  <span className="font-semibold text-[var(--danger,red)]">반려 사유: </span>
                  <span className="text-[var(--color-fg)]">{previewReport.admin_note}</span>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </AppShell>
  );
}
