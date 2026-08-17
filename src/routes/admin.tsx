/**
 * 화면 ⑤ 관리자 대시보드 — 상세서 §5.5, §9.5
 *
 * 접근 제어(§9.5)가 이 화면의 첫 번째 요구사항이다:
 * **비인가 사용자에게 관리자 화면의 존재와 구조를 드러내지 않는다.**
 * 탭 이름도, 통계 카드의 뼈대도 보여주지 않고 단일 안내만 렌더한다.
 *
 * Density 8(§2.6): `data-density="compact"`를 문서에 걸어 여백을 줄인다.
 * 담당자는 한 화면에서 많은 행을 훑어야 한다.
 */
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { z } from "zod";

import { AppShell } from "@/components/app-shell";
import { Button, ErrorState, Skeleton } from "@/components/base";
import { CameraIcon, ListIcon, MapIcon, ReviewIcon, TrayIcon } from "@/components/icons";
import { AnalysisLog } from "@/features/admin/analysis-log";
import { PriorityTable } from "@/features/admin/priority-table";
import { ReportGroups } from "@/features/admin/report-groups";
import { StatCards, type StatItem } from "@/features/admin/stat-cards";
import { useSession } from "@/hooks/use-session";
import {
  cellStats,
  cellsQuery,
  fetchAdminStats,
  fetchAllReports,
  fetchCctvLogs,
  signedPhotoUrls,
} from "@/lib/data";

const TABS = [
  { key: "overview", label: "요약", Icon: TrayIcon },
  { key: "priority", label: "우선구역", Icon: MapIcon },
  { key: "reports", label: "제보", Icon: CameraIcon },
  { key: "logs", label: "분석 로그", Icon: ReviewIcon },
] as const;

const adminSearch = z.object({
  tab: z.enum(["overview", "priority", "reports", "logs"]).default("overview"),
});

export const Route = createFileRoute("/admin")({
  validateSearch: adminSearch,
  /*
   * §9.5 — 제목에 "관리자"를 넣지 않는다.
   * `head()`는 인증 상태를 모른 채 실행되므로, 여기 적은 문구는 **권한이 없는
   * 사람의 탭에도 그대로 뜬다.** URL을 찍어본 사람에게 "관리자 화면이 있다"는
   * 사실을 알려주는 셈이라, 접근을 막아 놓고 존재를 알리는 모순이 된다.
   */
  head: () => ({ meta: [{ title: "성남 세이프워크" }] }),
  component: AdminScreen,
});

/** §9.5 — 권한 없음. 무엇이 있는지 알려주지 않는다. */
function AccessDenied() {
  return (
    <AppShell title="성남 세이프워크" tabBar={false}>
      <div className="flex flex-col items-center justify-center gap-6 px-4 py-20 text-center">
        <h1 className="text-h3">접근 권한이 없습니다.</h1>
        <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
          요청을 처리할 수 없습니다.
        </p>
        <Button asChild>
          <Link to="/map">지도로 돌아가기</Link>
        </Button>
      </div>
    </AppShell>
  );
}

function AdminScreen() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate();
  const { isAdmin, loading: sessionLoading, user } = useSession();

  // Density 8 — 이 화면에 있는 동안만 적용하고 나갈 때 되돌린다.
  useEffect(() => {
    document.documentElement.dataset["density"] = "compact";
    return () => {
      delete document.documentElement.dataset["density"];
    };
  }, []);

  const authorized = Boolean(user) && isAdmin;

  const cells = useQuery({ ...cellsQuery, enabled: authorized });
  const stats = useQuery({
    queryKey: ["admin-stats"] as const,
    queryFn: fetchAdminStats,
    enabled: authorized,
    staleTime: 60 * 1000,
  });
  const reports = useQuery({
    queryKey: ["admin-reports"] as const,
    queryFn: fetchAllReports,
    enabled: authorized,
    staleTime: 30 * 1000,
  });
  const logs = useQuery({
    queryKey: ["admin-cctv-logs"] as const,
    queryFn: () => fetchCctvLogs(100),
    enabled: authorized && tab === "logs",
    staleTime: 5 * 60 * 1000,
  });

  const photoPaths = (reports.data ?? [])
    .map((r) => r.photo_url)
    .filter((p): p is string => typeof p === "string" && p.length > 0);

  const thumbs = useQuery({
    queryKey: ["admin-report-thumbs", photoPaths] as const,
    queryFn: () => signedPhotoUrls(photoPaths),
    enabled: photoPaths.length > 0,
    staleTime: 30 * 60 * 1000,
  });

  // 세션을 확인하는 동안에는 아무 구조도 보여주지 않는다 (§9.5).
  if (sessionLoading) {
    return (
      <AppShell title="성남 세이프워크" tabBar={false}>
        <div className="p-4" aria-busy="true">
          <Skeleton style={{ height: "3rem" }} />
        </div>
      </AppShell>
    );
  }
  if (!authorized) return <AccessDenied />;

  const grid = cellStats(cells.data ?? []);
  const summary = stats.data;

  const statItems: StatItem[] = [
    {
      label: "개선 우선구역",
      value: String(grid.priority),
      unit: "곳",
      hint: `개선 필요 포함 ${grid.needsWork}곳`,
      Icon: MapIcon,
    },
    {
      label: "신규 제보 (7일)",
      value: String(summary?.newReports ?? 0),
      unit: "건",
      delta: summary?.newReportsDelta ?? null,
      Icon: CameraIcon,
    },
    {
      label: "처리 대기",
      value: String(summary?.pendingReports ?? 0),
      unit: "건",
      hint: `긴급 ${summary?.urgentPending ?? 0}건`,
      Icon: TrayIcon,
    },
    {
      label: "평균 위험도",
      value: grid.avgScore === null ? "—" : String(grid.avgScore),
      unit: grid.avgScore === null ? undefined : "점",
      hint: `분석된 ${grid.scored}개 구간 기준`,
      Icon: ListIcon,
    },
  ];

  const dataError = cells.isError || stats.isError || reports.isError;

  return (
    <AppShell title="관리자" tabBar={false}>
      <div className="flex flex-col lg:flex-row">
        {/* 데스크톱 사이드 내비 (§5.5 8-9) */}
        <nav
          aria-label="관리자 메뉴"
          className="hidden shrink-0 flex-col gap-1 p-3 lg:flex lg:w-52"
          style={{ borderRight: "1px solid var(--border)" }}
        >
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => void navigate({ to: "/admin", search: { tab: key } })}
              aria-current={tab === key ? "page" : undefined}
              className="text-body-sm flex min-h-11 items-center gap-2 rounded-[10px] px-3 font-semibold"
              style={{
                cursor: "pointer",
                backgroundColor: tab === key ? "var(--muted)" : "transparent",
                color: tab === key ? "var(--accent)" : "var(--color-fg)",
              }}
            >
              <Icon size={18} weight={tab === key ? "fill" : "regular"} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-4 p-4 pb-20 lg:pb-4">
          <h1 className="text-h2">관리자 대시보드</h1>

          {dataError ? (
            <ErrorState
              title="데이터를 불러오지 못했습니다"
              description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
              retryable
              onRetry={() => {
                void cells.refetch();
                void stats.refetch();
                void reports.refetch();
              }}
            />
          ) : null}

          {tab === "overview" ? (
            <>
              <StatCards items={statItems} />
              <section className="flex flex-col gap-2">
                <h2 className="text-h4">최근 제보</h2>
                {reports.isPending ? (
                  <Skeleton style={{ height: "8rem" }} />
                ) : (
                  <ReportGroups reports={(reports.data ?? []).slice(0, 5)} thumbs={thumbs.data} />
                )}
              </section>
            </>
          ) : null}

          {tab === "priority" ? (
            <section className="flex flex-col gap-2">
              <h2 className="text-h4">개선 우선구역</h2>
              {cells.isPending ? (
                <Skeleton style={{ height: "20rem" }} />
              ) : (
                <PriorityTable cells={cells.data ?? []} />
              )}
            </section>
          ) : null}

          {tab === "reports" ? (
            <section className="flex flex-col gap-2">
              <h2 className="text-h4">제보 관리</h2>
              {reports.isPending ? (
                <Skeleton style={{ height: "20rem" }} />
              ) : (
                <ReportGroups reports={reports.data ?? []} thumbs={thumbs.data} />
              )}
            </section>
          ) : null}

          {tab === "logs" ? (
            <section className="flex flex-col gap-2">
              <h2 className="text-h4">CCTV 분석 로그</h2>
              {logs.isPending ? (
                <Skeleton style={{ height: "12rem" }} />
              ) : (
                <AnalysisLog logs={logs.data ?? []} />
              )}
            </section>
          ) : null}
        </div>
      </div>

      {/* 모바일 하단 탭 4개 (§5.5 8-9). 시민용 탭바와 달리 관리자 구획만 담는다 */}
      <nav
        aria-label="관리자 하단 메뉴"
        className="safe-bottom fixed inset-x-0 bottom-0 flex lg:hidden"
        style={{
          zIndex: "var(--z-sticky)",
          backgroundColor: "var(--card)",
          borderTop: "1px solid var(--border)",
        }}
      >
        {TABS.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => void navigate({ to: "/admin", search: { tab: key } })}
            aria-current={tab === key ? "page" : undefined}
            className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5"
            style={{
              cursor: "pointer",
              color: tab === key ? "var(--accent)" : "var(--muted-foreground)",
            }}
          >
            <Icon size={22} weight={tab === key ? "fill" : "regular"} aria-hidden="true" />
            <span className="text-caption font-semibold">{label}</span>
          </button>
        ))}
      </nav>
    </AppShell>
  );
}
