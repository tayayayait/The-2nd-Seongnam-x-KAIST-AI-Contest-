/**
 * 컴포넌트 검수 화면 — Phase 2 DoD 전용.
 * §4 규격을 눈과 스크린리더로 한 번에 확인하기 위한 임시 라우트다.
 * **Phase 9에서 이 파일과 라우트를 삭제한다.**
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { AppShell } from "@/components/app-shell";
import {
  Badge,
  BottomSheet,
  Button,
  Card,
  Chip,
  EmptyState,
  ErrorState,
  Modal,
  SegmentedControl,
  SelectableCard,
  Skeleton,
  TextAreaField,
  TextField,
  toast,
  type SheetSnap,
} from "@/components/base";
import { ContributionBars, RiskBar, RiskLegendItems, RiskScore } from "@/components/risk";
import { CameraIcon, MoonIcon, SunIcon } from "@/components/icons";

export const Route = createFileRoute("/dev/components")({
  head: () => ({ meta: [{ title: "컴포넌트 검수" }] }),
  component: DevComponents,
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t pt-6" style={{ borderColor: "var(--border)" }}>
      <h2 className="text-h4">{title}</h2>
      {children}
    </section>
  );
}

const SAMPLE_COMPONENTS = {
  accident: 32,
  sidewalk: 18,
  slope: 12,
  lighting: 9,
  visibility: 6,
  crosswalk: 2,
  school_zone: 1,
  sidewalk_blocked: 0,
};

function DevComponents() {
  const [modalOpen, setModalOpen] = useState(false);
  const [destructiveOpen, setDestructiveOpen] = useState(false);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [night, setNight] = useState<"day" | "night">("day");
  const [chips, setChips] = useState<string[]>(["수정구"]);
  const [desc, setDesc] = useState("");
  const [dest, setDest] = useState("");

  return (
    <AppShell title="컴포넌트 검수">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6 pb-40">
        <h1 className="text-h2">컴포넌트 검수 (§4)</h1>

        <Section title="§4.1 Button — variant × size">
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="primary" size="lg">
              안전 경로 찾기
            </Button>
            <Button variant="secondary">대체경로 보기</Button>
            <Button variant="ghost">취소</Button>
            <Button variant="destructive">제보 삭제</Button>
            <Button variant="icon" size="icon-md" aria-label="사진 촬영">
              <CameraIcon size={24} aria-hidden="true" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button loading>안전 경로 찾기</Button>
            <Button disabled>비활성</Button>
            <Button size="sm">작은 버튼</Button>
          </div>
          <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
            로딩 버튼의 라벨이 유지되고 폭이 변하지 않는지 확인
          </p>
        </Section>

        <Section title="§4.2 Input">
          <TextField
            label="도착지"
            required
            placeholder="어디로 갈까요?"
            helper="건물명, 도로명 주소, 지하철역 이름"
            value={dest}
            onChange={(e) => setDest(e.target.value)}
          />
          <TextField
            label="출발지"
            error="도착지를 입력해 주세요"
            defaultValue=""
            placeholder="현재 위치"
          />
          <TextAreaField
            label="상세 설명"
            maxLength={300}
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="어떤 점이 위험한지 알려주세요"
          />
        </Section>

        <Section title="§4.4 Badge / Chip">
          <div className="flex flex-wrap gap-2">
            <Badge tone="neutral">분석 대기 중</Badge>
            <Badge tone="info">권장</Badge>
            <Badge tone="success">조치완료</Badge>
            <Badge tone="warning">반려</Badge>
            <Badge tone="danger">개선 우선</Badge>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="구 필터">
            {["수정구", "중원구", "분당구"].map((gu) => (
              <Chip
                key={gu}
                selected={chips.includes(gu)}
                onClick={() =>
                  setChips((prev) =>
                    prev.includes(gu) ? prev.filter((g) => g !== gu) : [...prev, gu],
                  )
                }
              >
                {gu}
              </Chip>
            ))}
            <Chip disabled>비활성</Chip>
          </div>
        </Section>

        <Section title="§4.8 SegmentedControl — 주야간">
          <SegmentedControl
            ariaLabel="주간 야간 전환"
            value={night}
            onChange={setNight}
            options={[
              { value: "day", label: "주간", Icon: SunIcon },
              { value: "night", label: "야간", Icon: MoonIcon },
            ]}
          />
        </Section>

        <Section title="§2.3 RiskScore — 숫자 + 등급 + 색상 3중 병기">
          <div className="flex flex-wrap items-center gap-2">
            <RiskScore score={12} />
            <RiskScore score={31} />
            <RiskScore score={52} />
            <RiskScore score={78} />
            <RiskScore score={91} />
            <RiskScore score={78} confidence={0.3} />
            <RiskScore score={null} />
          </div>
          <Card>
            <RiskScore score={78} variant="display" showBar />
          </Card>
          <div className="flex flex-col gap-2">
            <RiskBar score={41} />
            <RiskBar score={78} />
          </div>
          <Card>
            <RiskLegendItems />
          </Card>
        </Section>

        <Section title="§5.3 기여도 막대 — 내림차순, 상위 5 + 기타 합산">
          <Card>
            <ContributionBars components={SAMPLE_COMPONENTS} total={78} withDetail />
          </Card>
          <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
            crosswalk(2) + school_zone(1)은 `기타 (+2)`로 합산되고, sidewalk_blocked(0)은 숨겨져야
            함
          </p>
        </Section>

        <Section title="§4.3 Card">
          <Card>일반 카드 — 테두리만, 그림자 없음</Card>
          <SelectableCard selected onSelect={() => undefined}>
            <span className="text-body font-semibold">선택된 카드</span>
            <span className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
              좌측 4px 바 + 2px 테두리 병기
            </span>
          </SelectableCard>
          <SelectableCard onSelect={() => undefined}>
            <span className="text-body font-semibold">비선택 카드</span>
          </SelectableCard>
        </Section>

        <Section title="§4.9 Skeleton">
          <div className="flex flex-col gap-2">
            <Skeleton style={{ height: "1.25rem", width: "40%" }} />
            <Skeleton style={{ height: "2.5rem", width: "100%" }} />
          </div>
        </Section>

        <Section title="§4.10 EmptyState / §9.1 ErrorState">
          <Card>
            <EmptyState
              title="제보 내역이 없습니다"
              description="위험한 곳을 발견하면 사진으로 알려주세요"
              action={{ label: "제보하기", onClick: () => undefined }}
            />
          </Card>
          <Card>
            <ErrorState
              title="위험도 정보를 불러오지 못했습니다"
              description="네트워크 상태를 확인한 뒤 다시 시도해 주세요."
              retryable
              onRetry={() => toast.info("재시도했습니다")}
            />
          </Card>
        </Section>

        <Section title="§4.5 Modal — 포커스 이동·트랩·Esc·복귀">
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setModalOpen(true)}>일반 모달</Button>
            <Button variant="destructive" onClick={() => setDestructiveOpen(true)}>
              파괴적 모달 (scrim 클릭 무효)
            </Button>
          </div>
        </Section>

        <Section title="§4.7 Toast">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => toast.info("정보 토스트 4초")}>
              info
            </Button>
            <Button variant="secondary" onClick={() => toast.success("저장했습니다")}>
              success
            </Button>
            <Button variant="secondary" onClick={() => toast.warning("위치 권한이 없습니다")}>
              warning
            </Button>
            <Button variant="secondary" onClick={() => toast.error("자동으로 닫히지 않습니다")}>
              error
            </Button>
          </div>
        </Section>

        <Section title="§4.6 BottomSheet — 드래그 대안 필수">
          <p className="text-body-sm" style={{ color: "var(--muted-foreground)" }}>
            아래 시트의 핸들에 Tab으로 포커스한 뒤 ↑/↓ 키로 스냅을 바꿔 보세요. 우측 버튼으로도
            동작해야 합니다. 현재 스냅: <strong>{snap}</strong>
          </p>
        </Section>
      </div>

      <BottomSheet snap={snap} onSnapChange={setSnap} ariaLabel="검수용 시트">
        <p className="text-body">peek 120px / half 50dvh / full 88dvh 3단계</p>
      </BottomSheet>

      <Modal
        open={modalOpen}
        onOpenChange={setModalOpen}
        title="위치 정보가 필요합니다"
        confirm={{ label: "위치 허용", onClick: () => setModalOpen(false) }}
        cancelLabel="나중에"
      >
        가까운 위험 구간을 보여드리기 위해 위치 정보가 필요합니다. 이동 경로는 저장되지 않습니다.
      </Modal>

      <Modal
        open={destructiveOpen}
        onOpenChange={setDestructiveOpen}
        title="제보를 반려하시겠습니까?"
        destructive
        confirm={{
          label: "반려",
          variant: "destructive",
          onClick: () => setDestructiveOpen(false),
        }}
      >
        되돌리기 어려운 작업입니다. 배경을 클릭해도 닫히지 않아야 합니다.
      </Modal>
    </AppShell>
  );
}
