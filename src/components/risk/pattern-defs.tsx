/**
 * 위험도 패턴 defs — 상세서 §2.3
 *
 * 전역에서 1회만 선언한다 (__root.tsx). 등급 3 이상의 폴리곤·칩이
 * `url(#risk-hatch-N)`으로 이 defs를 참조한다.
 *
 * 패턴이 필요한 이유: 적록색약(남성 약 8%)과 흑백 인쇄·직사광선에서
 * 색상만으로는 등급 순서를 판별할 수 없다. 명도 단조 증가에 더해
 * 질감으로 한 번 더 구분한다.
 */
export function RiskPatternDefs() {
  return (
    <svg width="0" height="0" aria-hidden="true" className="absolute">
      <defs>
        <pattern
          id="risk-hatch-3"
          width="8"
          height="8"
          patternTransform="rotate(45)"
          patternUnits="userSpaceOnUse"
        >
          <line x1="0" y1="0" x2="0" y2="8" stroke="#8A4A10" strokeWidth="1.5" />
        </pattern>
        <pattern
          id="risk-hatch-4"
          width="5"
          height="5"
          patternTransform="rotate(45)"
          patternUnits="userSpaceOnUse"
        >
          <line x1="0" y1="0" x2="0" y2="5" stroke="#7A1508" strokeWidth="1.5" />
        </pattern>
        <pattern id="risk-hatch-5" width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M0,0 L6,6 M6,0 L0,6" stroke="#FFFFFF" strokeWidth="1.2" opacity="0.55" />
        </pattern>
      </defs>
    </svg>
  );
}
