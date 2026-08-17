/**
 * 위험 원인 패널 — 상세서 §5.2 / §1.3
 *
 * 지도에서 위험 마커나 강조 구간을 누르면 열린다. "여기가 위험합니다"에서
 * 멈추지 않고 **왜 그렇게 판정했는지 원천 레코드까지** 내려간다.
 *
 * `BottomSheet`를 쓰지 않는 이유: 그 컴포넌트는 `md:hidden`이라 모바일 전용이다.
 * 안전경로 화면은 데스크톱 사용 비중이 높아 시트로 만들면 데스크톱에서 원인을
 * 볼 방법이 사라진다. 지도 바로 아래 카드로 두면 두 폭에서 모두 성립한다.
 */
import { Link } from "@tanstack/react-router";

import { Badge, Button, Card } from "@/components/base";
import {
  AccidentEvidence,
  ContributionBars,
  FeatureEvidence,
  RiskScore,
  SchoolZoneEvidence,
} from "@/components/risk";
import { CloseIcon } from "@/components/icons";
import { gradeOf } from "@/lib/risk";
import type { RouteHazardPoint, RouteHazardSegment, SelectedHazard } from "@/lib/route-hazards";

/** 지도에서 마커를 눌렀을 때 이 패널로 스크롤하기 위한 앵커 */
export const HAZARD_PANEL_ID = "route-hazard-panel";

function Header({
  overline,
  title,
  tone,
  toneLabel,
  onClose,
}: {
  overline: string;
  title: string;
  tone: "warning" | "info" | "neutral";
  toneLabel: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-2.5">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-overline" style={{ color: "var(--muted-foreground)" }}>
            {overline}
          </span>
          <Badge tone={tone}>{toneLabel}</Badge>
        </div>
        <h3 className="text-h4 font-bold">{title}</h3>
      </div>
      <Button variant="icon" size="icon-sm" aria-label="위험 원인 닫기" onClick={onClose}>
        <CloseIcon size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}

export function HazardPanel({
  hazard,
  night,
  onClose,
}: {
  hazard: SelectedHazard;
  night: boolean;
  onClose: () => void;
}) {
  return (
    // 지도에서 마커를 누르면 여기로 스크롤한다. 화면 밖에서 열리면 아무 일도
    // 일어나지 않은 것처럼 보인다.
    <div id={HAZARD_PANEL_ID} aria-live="polite">
      <Card
        className="flex flex-col gap-3 p-3.5"
        style={{ borderColor: "var(--accent)", borderWidth: "2px" }}
      >
        {hazard.type === "segment" ? (
          <SegmentBody segment={hazard.value} night={night} onClose={onClose} />
        ) : (
          <PointBody point={hazard.value} onClose={onClose} />
        )}
      </Card>
    </div>
  );
}

function SegmentBody({
  segment,
  night,
  onClose,
}: {
  segment: RouteHazardSegment;
  night: boolean;
  onClose: () => void;
}) {
  const meta = gradeOf(segment.score, 1);

  return (
    <>
      <Header
        overline={`경로상 주의 구간 · ${segment.lengthM}m`}
        title={segment.area}
        tone={meta.grade !== "unknown" && meta.grade >= 4 ? "warning" : "info"}
        toneLabel={meta.citizenLabel}
        onClose={onClose}
      />

      <RiskScore score={segment.score} variant="card" showBar />

      <p className="text-body-sm rounded-[8px] p-2.5" style={{ backgroundColor: "var(--muted)" }}>
        <strong>이 구간이 표시된 이유: </strong>
        {segment.cause}
      </p>

      {night ? (
        <p className="text-caption" style={{ color: "var(--muted-foreground)" }}>
          야간 기준 점수로 표시하고 있습니다.
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <p className="text-overline font-semibold">공공데이터 기반 위험 요인</p>
        <ContributionBars components={segment.components} total={segment.score ?? 0} />
      </div>

      <AccidentEvidence items={segment.accidents} />
      <SchoolZoneEvidence items={segment.schoolZones} />
      <FeatureEvidence features={segment.features} />

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="secondary" fullWidth asChild>
          <Link to="/cell/$cellId" params={{ cellId: segment.cellId }}>
            이 구간 자세히 보기
          </Link>
        </Button>
        <Button variant="primary" fullWidth asChild>
          <Link to="/route" search={{ avoid: segment.cellId }}>
            여기를 피하는 경로
          </Link>
        </Button>
      </div>
    </>
  );
}

function PointBody({ point, onClose }: { point: RouteHazardPoint; onClose: () => void }) {
  const accident = point.kind === "accident";

  return (
    <>
      <Header
        overline={point.distM <= 0 ? "경로가 통과하는 지점" : `경로에서 약 ${point.distM}m 지점`}
        title={point.title}
        tone={accident ? "warning" : "info"}
        toneLabel={accident ? "사고다발지역" : "어린이보호구역"}
        onClose={onClose}
      />

      {/*
        요약 문구를 따로 두지 않는다. 바로 아래 원천 레코드가 같은 내용을
        더 자세히 말하므로, 요약을 얹으면 같은 사실을 두 번 읽게 된다.
      */}
      {point.accident ? <AccidentEvidence items={[point.accident]} /> : null}
      {point.schoolZone ? <SchoolZoneEvidence items={[point.schoolZone]} /> : null}

      {/*
        정직성 장치 (§1.3·§6.6): 지정 구역은 과거 통계에 근거한 행정 지정이지
        "지금 위험하다"는 예보가 아니다. 그렇게 읽히면 이 화면이 없는 정밀도를
        주장하게 된다.
      */}
      <p className="text-[11px] leading-relaxed" style={{ color: "var(--muted-foreground)" }}>
        {accident
          ? "도로교통공단이 과거 사고 통계로 지정한 구역입니다. 현재 상태를 예측한 값이 아닙니다."
          : "공공데이터포털 어린이보호구역 표준데이터입니다. 통행 시 서행·주의가 필요한 구간입니다."}
      </p>
    </>
  );
}
