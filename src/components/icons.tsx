/**
 * 아이콘 시스템 — 상세서 §4.11
 *
 * 규칙:
 *  - Phosphor Icons 단일 사용. 이모지를 아이콘 용도로 쓰지 않는다.
 *  - 스타일은 `regular`(outline) 고정. 선택·활성 상태에만 `fill`.
 *  - 크기 토큰: sm 16 / md 20 / lg 24 / xl 32
 *  - 접근성 3분류 중 하나로 반드시 분류한다.
 *      1) 장식(옆에 텍스트 있음)   → aria-hidden
 *      2) 의미 전달(텍스트 없음)   → role="img" + aria-label
 *      3) 아이콘 단독 버튼          → 버튼에 aria-label
 *
 * 이 파일은 Phosphor를 감싸는 단일 진입점이다. 화면 코드가 Phosphor를
 * 직접 import 하지 않게 해서, 아이콘 교체 시 여기만 고치면 되게 한다.
 */
import {
  ArrowLeft,
  ArrowRight,
  ArrowsDownUp,
  ArrowsLeftRight,
  ArrowsOut,
  ArrowSquareOut,
  Camera,
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
  Car,
  Check,
  CheckCircle,
  ClockCounterClockwise,
  Crosshair,
  DotsThree,
  EyeSlash,
  Faders,
  Funnel,
  Info,
  Lightbulb,
  List,
  ListBullets,
  MagnifyingGlass,
  MagnifyingGlassPlus,
  MapTrifold,
  Minus,
  Moon,
  NavigationArrow,
  Path,
  Plus,
  Prohibit,
  ShieldCheck,
  Spinner,
  Student,
  Sun,
  Trash,
  Tray,
  TrendUp,
  User,
  Warning,
  WarningOctagon,
  X,
  XCircle,
  type Icon,
} from "@phosphor-icons/react";

export type { Icon };

/** 크기 토큰 (§4.11) */
export const ICON_SIZE = { sm: 16, md: 20, lg: 24, xl: 32 } as const;

/* 전역 셸 · 탭바 (§5.0) */
export const MapIcon = MapTrifold;
export const RouteIcon = NavigationArrow;
export const CameraIcon = Camera;
export const ListIcon = ListBullets;
export const UserIcon = User;
export const ShieldIcon = ShieldCheck;

/* 공통 액션 */
export const ArrowLeftIcon = ArrowLeft;
export const ArrowRightIcon = ArrowRight;
export const HistoryIcon = ClockCounterClockwise;
export const TrashIcon = Trash;
export const SwapIcon = ArrowsDownUp;
export const CheckIcon = Check;
export const PlusIcon = Plus;
export const MinusIcon = Minus;
export const CloseIcon = X;
export const SpinnerIcon = Spinner;
export const CrosshairIcon = Crosshair;
export const CaretDownIcon = CaretDown;
export const CaretUpIcon = CaretUp;
export const CaretLeftIcon = CaretLeft;
export const CaretRightIcon = CaretRight;
export const ListViewIcon = List;
export const SunIcon = Sun;
export const MoonIcon = Moon;
export const FilterIcon = Funnel;
export const SearchIcon = MagnifyingGlass;
export const ZoomInIcon = MagnifyingGlassPlus;
export const ExpandIcon = ArrowsOut;
export const ExternalLinkIcon = ArrowSquareOut;

/* Badge 종류별 아이콘 (§4.4) */
export const InfoIcon = Info;
export const CheckCircleIcon = CheckCircle;
export const WarningIcon = Warning;
export const DangerIcon = WarningOctagon;

/* 제보 상태 (§5.5) */
export const TrayIcon = Tray;
export const ReviewIcon = MagnifyingGlass;
export const RejectIcon = XCircle;

/**
 * 위험요인 카테고리 아이콘 (§2.4)
 * 키는 `risk_score.components`의 jsonb 키와 일치한다.
 */
export const COMPONENT_ICONS: Record<string, Icon> = {
  accident: Warning,
  sidewalk: Path,
  sidewalk_blocked: Prohibit,
  slope: TrendUp,
  lighting: Lightbulb,
  visibility: EyeSlash,
  crosswalk: ArrowsLeftRight,
  school_zone: Student,
};

/**
 * 제보 위험 유형 아이콘 (§5.4)
 * 키는 `citizen_report.hazard_type` 값과 일치한다.
 */
export const HAZARD_ICONS: Record<string, Icon> = {
  no_sidewalk: Path,
  blocked: Prohibit,
  broken_road: Warning,
  no_light: Lightbulb,
  illegal_parking: Car,
  no_crosswalk: ArrowsLeftRight,
  blind_spot: EyeSlash,
  etc: DotsThree,
};
