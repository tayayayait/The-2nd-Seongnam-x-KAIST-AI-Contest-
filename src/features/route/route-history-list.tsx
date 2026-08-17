/**
 * 경로 탐색 이력 목록 컴포넌트
 *
 * 이전 경로 탐색 기록(출발지 ➔ 도착지, 주/야간, 거리, 소요시간, 위험도 점수)을
 * 시각적인 카드 형태로 보여주고, 원클릭으로 해당 경로를 즉시 재탐색/불러옵니다.
 */
import { Badge, Button, Card, Skeleton } from "@/components/base";
import {
  ArrowRightIcon,
  HistoryIcon,
  MoonIcon,
  RouteIcon,
  SunIcon,
  TrashIcon,
} from "@/components/icons";
import { relativeTime } from "@/lib/fetch-state";
import type { RouteHistoryItem } from "@/lib/route-history";

export interface RouteHistoryListProps {
  items: RouteHistoryItem[];
  loading?: boolean | undefined;
  onSelect: (item: RouteHistoryItem) => void;
  onDelete: (id: string) => void;
  onClearAll?: (() => void) | undefined;
  /** 상단 검색 패널 안에서 가로 스크롤형 컴팩트 칩 모드로 렌더할지 여부 */
  compact?: boolean | undefined;
}

export function RouteHistoryList({
  items,
  loading = false,
  onSelect,
  onDelete,
  onClearAll,
  compact = false,
}: RouteHistoryListProps) {
  if (loading) {
    return (
      <div className="flex flex-col gap-2 py-1" aria-busy="true">
        <Skeleton style={{ height: "4rem" }} />
        <Skeleton style={{ height: "4rem" }} />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-1.5 py-6 text-center">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-full"
          style={{ backgroundColor: "var(--muted)", color: "var(--muted-foreground)" }}
        >
          <HistoryIcon size={20} aria-hidden="true" />
        </div>
        <p className="text-body-sm font-medium" style={{ color: "var(--muted-foreground)" }}>
          최근 탐색한 경로 기록이 없습니다.
        </p>
        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          출발지와 도착지를 검색하면 여기에 자동으로 기록됩니다.
        </p>
      </div>
    );
  }

  if (compact) {
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span
            className="text-caption flex items-center gap-1 font-semibold"
            style={{ color: "var(--muted-foreground)" }}
          >
            <HistoryIcon size={14} aria-hidden="true" />
            최근 경로 기록 ({items.length})
          </span>
          {onClearAll && items.length > 1 ? (
            <button
              type="button"
              onClick={onClearAll}
              className="text-caption cursor-pointer hover:underline"
              style={{ color: "var(--muted-foreground)" }}
            >
              전체 삭제
            </button>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          {items.slice(0, 5).map((item) => (
            <div
              key={item.id}
              onClick={() => onSelect(item)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(item);
                }
              }}
              role="button"
              tabIndex={0}
              className="group flex cursor-pointer items-center justify-between gap-2 rounded-[10px] border border-border/70 bg-card p-2.5 transition-colors hover:border-accent hover:bg-accent/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex items-center gap-1.5 text-body-sm font-medium">
                  <span className="truncate max-w-[120px] md:max-w-[180px]">
                    {item.originLabel}
                  </span>
                  <ArrowRightIcon size={14} className="shrink-0 opacity-60" aria-hidden="true" />
                  <span className="truncate font-semibold text-primary max-w-[130px] md:max-w-[200px]">
                    {item.destLabel}
                  </span>
                </div>

                <div
                  className="flex flex-wrap items-center gap-1.5 text-caption"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  <span className="flex items-center gap-0.5">
                    {item.isNight ? (
                      <>
                        <MoonIcon size={12} aria-hidden="true" /> 야간
                      </>
                    ) : (
                      <>
                        <SunIcon size={12} aria-hidden="true" /> 주간
                      </>
                    )}
                  </span>
                  {item.durationMin ? (
                    <>
                      <span>·</span>
                      <span className="font-semibold text-foreground">{item.durationMin}분</span>
                    </>
                  ) : null}
                  {item.distanceM ? (
                    <>
                      <span>·</span>
                      <span>
                        {item.distanceM >= 1000
                          ? `${(item.distanceM / 1000).toFixed(1)}km`
                          : `${item.distanceM}m`}
                      </span>
                    </>
                  ) : null}
                  {item.safetyScore !== null && item.safetyScore !== undefined ? (
                    <>
                      <span>·</span>
                      <span className="font-medium text-accent">위험도 {item.safetyScore}점</span>
                    </>
                  ) : null}
                  <span>·</span>
                  <time dateTime={item.createdAt}>{relativeTime(item.createdAt)}</time>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelect(item);
                  }}
                  className="h-8 px-2.5 text-xs font-semibold"
                >
                  <RouteIcon size={14} aria-hidden="true" className="mr-1" />
                  다시 찾기
                </Button>
                <Button
                  variant="icon"
                  size="icon-sm"
                  aria-label={`${item.originLabel}에서 ${item.destLabel} 경로 기록 삭제`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(item.id);
                  }}
                  className="h-8 w-8 text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                >
                  <TrashIcon size={15} aria-hidden="true" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {onClearAll && items.length > 1 ? (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={onClearAll} className="text-muted-foreground">
            <TrashIcon size={14} aria-hidden="true" className="mr-1" />
            전체 삭제
          </Button>
        </div>
      ) : null}

      <ul className="flex list-none flex-col gap-2.5 p-0 m-0">
        {items.map((item) => (
          <li key={item.id}>
            <Card
              className="cursor-pointer transition-all hover:border-accent hover:shadow-sm"
              onClick={() => onSelect(item)}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-semibold truncate max-w-[200px] sm:max-w-[260px]">
                      {item.originLabel}
                    </span>
                    <ArrowRightIcon
                      size={16}
                      className="shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="text-body font-bold text-accent truncate max-w-[220px] sm:max-w-[300px]">
                      {item.destLabel}
                    </span>

                    <Badge tone={item.isNight ? "neutral" : "info"} icon={null}>
                      {item.isNight ? "🌙 야간" : "☀️ 주간"}
                    </Badge>
                  </div>

                  <div
                    className="text-body-sm flex flex-wrap items-center gap-2"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    {item.durationMin ? (
                      <span className="font-semibold text-foreground">약 {item.durationMin}분</span>
                    ) : null}
                    {item.distanceM ? (
                      <span>
                        {item.distanceM >= 1000
                          ? `${(item.distanceM / 1000).toFixed(1)}km`
                          : `${item.distanceM}m`}
                      </span>
                    ) : null}
                    {item.safetyScore !== null && item.safetyScore !== undefined ? (
                      <Badge
                        tone={
                          item.safetyScore <= 30
                            ? "success"
                            : item.safetyScore <= 50
                              ? "info"
                              : "warning"
                        }
                      >
                        위험도 {item.safetyScore}점
                      </Badge>
                    ) : null}
                    <span>·</span>
                    <time dateTime={item.createdAt}>{relativeTime(item.createdAt)}</time>
                  </div>

                  {item.summary ? (
                    <p className="text-body-sm line-clamp-1 text-foreground/80">{item.summary}</p>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(item);
                    }}
                  >
                    <RouteIcon size={14} aria-hidden="true" className="mr-1" />
                    경로 보기
                  </Button>
                  <Button
                    variant="icon"
                    size="icon-sm"
                    aria-label="기록 삭제"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(item.id);
                    }}
                    className="text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                  >
                    <TrashIcon size={16} aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
