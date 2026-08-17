/**
 * 내 정보 — 상세서 §5.0, §2.2(다크 모드), §2.5(큰글씨)
 *
 * 설정은 저장 즉시 반영한다. "저장" 버튼을 눌러야 적용되는 방식은
 * 테마·글자 크기처럼 결과가 눈앞에 보이는 설정에는 맞지 않는다.
 *
 * 표시 이름만 예외로 명시적 저장이다 — 서버 왕복이 있고, 입력 중간값이
 * 그대로 저장되면 안 되기 때문이다.
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { AppShell } from "@/components/app-shell";
import {
  Button,
  Card,
  EmptyState,
  SegmentedControl,
  TextField,
  toast,
  useFieldValidation,
} from "@/components/base";
import { HistoryIcon, MoonIcon, UserIcon } from "@/components/icons";
import { RouteHistoryList } from "@/features/route/route-history-list";
import { useSession } from "@/hooks/use-session";
import { fetchDisplayName, signOut, updateDisplayName, validateDisplayName } from "@/lib/auth";
import {
  clearAllRouteHistory,
  deleteRouteHistoryItem,
  routeHistoryQuery,
  type RouteHistoryItem,
} from "@/lib/route-history";
import { readStore, SW_KEYS, writeStore } from "@/lib/storage-keys";

export const Route = createFileRoute("/me")({
  head: () => ({ meta: [{ title: "내 정보 · 성남 세이프워크" }] }),
  component: MeScreen,
});

type ThemeChoice = "system" | "light" | "dark";
type TextSize = "normal" | "large";

const THEME_OPTIONS = [
  { value: "system" as const, label: "시스템" },
  { value: "light" as const, label: "밝게" },
  { value: "dark" as const, label: "어둡게" },
];

const TEXT_OPTIONS = [
  { value: "normal" as const, label: "보통" },
  { value: "large" as const, label: "크게" },
];

function MeScreen() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, loading: sessionLoading, isAdmin } = useSession();

  const [theme, setTheme] = useState<ThemeChoice>("system");
  const [textSize, setTextSize] = useState<TextSize>("normal");
  const [displayName, setDisplayName] = useState("");
  const [savingName, setSavingName] = useState(false);
  const nameField = useFieldValidation(displayName, validateDisplayName);

  /** 내 경로 탐색 기록 */
  const routeHistory = useQuery(routeHistoryQuery(user?.id));

  // __root.tsx의 부트스트랩 스크립트가 이미 dataset을 심어 두었다. 여기서는 읽기만 한다.
  useEffect(() => {
    const storedTheme = readStore(SW_KEYS.theme);
    setTheme(storedTheme === "dark" || storedTheme === "light" ? storedTheme : "system");
    setTextSize(document.documentElement.dataset["textsize"] === "large" ? "large" : "normal");
  }, []);

  useEffect(() => {
    if (!user) return;
    void fetchDisplayName(user.id).then((name) => {
      if (name) setDisplayName(name);
    });
  }, [user]);

  function applyTheme(next: ThemeChoice) {
    setTheme(next);
    if (next === "system") {
      // 속성을 지우면 styles.css의 prefers-color-scheme 블록이 다시 주도한다 (§2.2).
      delete document.documentElement.dataset["theme"];
    } else {
      document.documentElement.dataset["theme"] = next;
    }
    writeStore(SW_KEYS.theme, next);
  }

  function applyTextSize(next: TextSize) {
    setTextSize(next);
    document.documentElement.dataset["textsize"] = next;
    writeStore(SW_KEYS.textSize, next);
  }

  async function saveName() {
    if (!user) return;
    if (nameField.validateNow()) return;
    setSavingName(true);
    try {
      await updateDisplayName(user.id, displayName.trim());
      toast.success("표시 이름을 저장했습니다.");
    } catch {
      toast.error("표시 이름을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      setSavingName(false);
    }
  }

  async function onSignOut() {
    await signOut();
    toast.info("로그아웃했습니다.");
    await navigate({ to: "/map" });
  }

  function onSelectHistory(item: RouteHistoryItem) {
    void navigate({
      to: "/route",
      search: {
        originLat: item.originLat,
        originLng: item.originLng,
        originLabel: item.originLabel,
        destLat: item.destLat,
        destLng: item.destLng,
        destLabel: item.destLabel,
        night: item.isNight,
      },
    });
  }

  async function onDeleteHistory(id: string) {
    await deleteRouteHistoryItem(id, user?.id);
    void queryClient.invalidateQueries({ queryKey: ["route-history"] });
    toast.info("경로 기록을 삭제했습니다.");
  }

  async function onClearAllHistory() {
    await clearAllRouteHistory(user?.id);
    void queryClient.invalidateQueries({ queryKey: ["route-history"] });
    toast.info("모든 경로 기록을 삭제했습니다.");
  }

  return (
    <AppShell title="내 정보">
      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-4">
        <h1 className="text-h2">내 정보</h1>

        {/* 계정 — 설정(테마·글자)은 로그인과 무관하게 늘 쓸 수 있어야 한다 */}
        {sessionLoading ? null : !user ? (
          <EmptyState
            icon={<UserIcon size={48} />}
            title="로그인하지 않았습니다"
            description="지도와 안전경로는 그대로 이용할 수 있습니다. 제보를 보내려면 로그인해 주세요."
            action={{
              label: "로그인",
              onClick: () => void navigate({ to: "/auth", search: { next: "/me" } }),
            }}
          />
        ) : (
          <Card>
            <div className="flex flex-col gap-4">
              <div>
                <p className="text-label" style={{ color: "var(--muted-foreground)" }}>
                  계정
                </p>
                <p className="text-body">{user.email}</p>
                {isAdmin ? (
                  <p className="text-caption mt-1" style={{ color: "var(--accent)" }}>
                    관리자 권한이 있습니다.
                  </p>
                ) : null}
              </div>

              <TextField
                label="표시 이름"
                value={displayName}
                maxLength={20}
                autoComplete="nickname"
                error={nameField.error}
                onChange={(e) => {
                  setDisplayName(e.target.value);
                  nameField.onChangeValidate(e.target.value);
                }}
                onBlur={nameField.onBlur}
              />
              <div>
                <Button onClick={() => void saveName()} loading={savingName}>
                  표시 이름 저장
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* 최근 안전경로 탐색 기록 */}
        <Card>
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <HistoryIcon size={20} aria-hidden="true" className="text-accent" />
                <h2 className="text-h3 font-semibold">최근 찾은 안전경로</h2>
              </div>
              {routeHistory.data && routeHistory.data.length > 0 ? (
                <span className="text-caption" style={{ color: "var(--muted-foreground)" }}>
                  총 {routeHistory.data.length}건
                </span>
              ) : null}
            </div>

            <RouteHistoryList
              items={routeHistory.data ?? []}
              loading={routeHistory.isLoading}
              onSelect={onSelectHistory}
              onDelete={(id) => void onDeleteHistory(id)}
              onClearAll={
                routeHistory.data && routeHistory.data.length > 1
                  ? () => void onClearAllHistory()
                  : undefined
              }
            />
          </div>
        </Card>

        <Card>
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-2">
              <p className="text-label">화면 테마</p>
              <SegmentedControl
                options={THEME_OPTIONS}
                value={theme}
                onChange={applyTheme}
                ariaLabel="화면 테마 선택"
              />
              <p
                className="text-caption flex items-center gap-1"
                style={{ color: "var(--muted-foreground)" }}
              >
                <MoonIcon size={14} aria-hidden="true" />
                어두운 화면에서도 위험도 색상은 그대로 유지됩니다.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-label">글자 크기</p>
              <SegmentedControl
                options={TEXT_OPTIONS}
                value={textSize}
                onChange={applyTextSize}
                ariaLabel="글자 크기 선택"
              />
            </div>
          </div>
        </Card>

        {user ? (
          <Button variant="secondary" fullWidth onClick={() => void onSignOut()}>
            로그아웃
          </Button>
        ) : null}
      </div>
    </AppShell>
  );
}
