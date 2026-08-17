# 성남 세이프워크

성남시 보행 위험도를 격자 단위로 보여주고, **위험도를 가중치로 넣은 도보 경로**를 비교해 주는 웹앱.
제2회 성남 × KAIST AI 경진대회 출품작.

문서 체계 — 충돌하면 `상세서.md`가 우선한다.

| 문서                                           | 역할                                                           |
| ---------------------------------------------- | -------------------------------------------------------------- |
| `상세서.md`                                    | UI/UX 단일 기준(SSOT). 토큰·컴포넌트 규격·화면 명세·접근성     |
| `성남세이프워크_Gemini_Supabase_구현설계서.md` | 데이터·API 단일 기준. 스키마·RPC·Edge Function                 |
| `구현작업계획서.md`                            | 실행 계획. Phase별 작업·완료 기준·실측으로 확인된 사실(F1~F33) |

## 화면

| #   | 경로            | 내용                                                                         |
| --- | --------------- | ---------------------------------------------------------------------------- |
| ①   | `/map`          | 위험 히트맵. 격자 폴리곤 + 등급 패턴, 줌 ≤ 12에서는 동 단위 집계             |
| ②   | `/route`        | 안전 경로. 격자 A* + TMAP + `route_risk()`, 후보 중 선택은 Gemini            |
| ③   | `/cell/$cellId` | 구간 상세. "왜 위험한가"를 요인 기여도로 설명                                |
| ④   | `/report`       | 시민 제보 4단계. **얼굴 블러는 기기 안에서 처리하고 원본은 전송하지 않는다** |
| ⑤   | `/admin`        | 관리자 대시보드. 개선 우선구역·제보 관리·분석 로그                           |

## 개발

```sh
bun install
bun run dev
```

`http://localhost:8080` 에서 열린다. 포트를 바꾸면 **NCP 콘솔의 Web 서비스 URL에도 등록**해야
지도가 뜬다 (미등록 도메인은 `navermap_authFailure`로 막힌다).

```sh
bunx tsc --noEmit   # 타입 검사
bun run lint        # ESLint + Prettier
```

### 환경 변수

`VITE_` 접두어가 붙은 값은 **클라이언트 번들에 그대로 들어간다.** 아래 구분을 지킨다.

| 변수                                                    | 노출       | 용도                                            |
| ------------------------------------------------------- | ---------- | ----------------------------------------------- |
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`   | 클라이언트 | Supabase 연결 (RLS로 보호)                      |
| `VITE_NAVER_MAP_KEY_ID`                                 | 클라이언트 | 네이버 지도 JS v3. **NCP에서 도메인 제한 필수** |
| `NAVER_SEARCH_CLIENT_ID` / `NAVER_SEARCH_CLIENT_SECRET` | 서버 전용  | 지역검색(POI) 프록시                            |
| `TMAP_APP_KEY`                                          | 서버 전용  | 보행자 경로                                     |
| `GEMINI_API_KEY`                                        | 서버 전용  | 제보 사진 분류 + 경로 선택 비교. 등록처 2곳     |

`GEMINI_API_KEY`는 **쓰는 곳이 둘이고 등록처가 다르다.** 어느 쪽도 프론트에 두지 않는다.

```sh
npx supabase secrets set GEMINI_API_KEY=...   # ① Edge Function (제보 사진 분류)
```

② `src/lib/route-ai.server.ts`(경로 선택)는 **앱 서버**에서 돌아 Edge Function 시크릿을
못 읽는다. `TMAP_APP_KEY`와 같은 자리 — 로컬은 `.env`, 배포는 호스팅 시크릿에 넣는다.
미설정이면 AI 선택을 건너뛰고 결정론적 라벨링으로 폴백하므로 화면은 그대로 동작한다.

> ⚠ 서버 전용 모듈은 `src/lib/*.server.ts`에 둔다. **`src/lib/server/` 디렉터리는 쓸 수 없다** —
> 빌드 프리셋이 `**/server/**`의 클라이언트 import를 차단해 500이 난다 (계획서 F30).

## 개인정보 처리

이 제품이 지키는 규칙이다. 코드를 고칠 때도 유지한다.

- **제보 사진 원본은 서버로 전송되지 않는다.** 기기 안에서 MediaPipe로 얼굴을 검출해 가린
  결과물만 업로드한다. 모델을 못 쓰면 수동 마스킹으로 전환하고, 가린 영역이 없으면 업로드를 막는다.
- **이동 경로·현재 위치를 저장하지 않는다.** 좌표는 메모리에만 두고 지도를 옮기는 데만 쓴다.
- **시민 화면에 행정동 실명 랭킹을 노출하지 않는다.** 위치 표기는 허용, 순위는 관리자 화면 전용.
- **Gemini `reasoning` 원문을 시민 화면에 노출하지 않는다.** 쿼리 단계에서 컬럼을 제외해
  응답 본문에도 남기지 않는다. 화면 ②의 `AI 선택 근거`는 별개다 — 격자 위험도 서술이
  아니라 후보 지표를 비교한 한 문장이고, `AI 선택`이라고 이름 붙여 측정값과 구분한다.
- **경로 선택 AI에 좌표·주소·장소명을 넘기지 않는다.** 저장하지 않기로 한 것을 외부
  API로 내보내면 규칙이 무의미해진다. 넘기는 것은 집계 지표(시간·거리·점수·노출도)뿐이다.

## 서드파티 라이선스

| 대상                                                                                          | 라이선스                  | 용도                                                                            |
| --------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------- |
| [Pretendard](https://github.com/orioncactus/pretendard)                                       | SIL Open Font License 1.1 | 본문 서체. `public/fonts/`에 셀프호스팅 (`public/fonts/Pretendard-LICENSE.txt`) |
| [Phosphor Icons](https://phosphoricons.com) (`@phosphor-icons/react`)                         | MIT                       | 아이콘 시스템 전반                                                              |
| [MediaPipe Tasks Vision](https://developers.google.com/mediapipe) (`@mediapipe/tasks-vision`) | Apache-2.0                | 기기 내 얼굴 검출 (`public/models/blaze_face_short_range.tflite`)               |
| [React](https://react.dev) 19                                                                 | MIT                       | UI 런타임                                                                       |
| [TanStack Router / Start / Query](https://tanstack.com)                                       | MIT                       | 라우팅·SSR·서버 상태                                                            |
| [Tailwind CSS](https://tailwindcss.com) 4                                                     | MIT                       | 스타일                                                                          |
| [supabase-js](https://github.com/supabase/supabase-js)                                        | MIT                       | DB·인증·스토리지 클라이언트                                                     |
| [Zod](https://zod.dev)                                                                        | MIT                       | 스키마 검증                                                                     |

지도·데이터 출처

| 출처                                                                      | 라이선스             | 쓰임                                                                |
| ------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------- |
| 네이버 지도 (NAVER Cloud Platform Maps)                                   | NCP 이용약관         | 지도 타일·지오코딩. **로고와 저작권 표기를 제거하지 않는다**        |
| TMAP 보행자 길찾기 (SK openAPI)                                           | SK open API 이용약관 | 도보 경로 기하                                                      |
| [도로교통공단(KOROAD) 보행자 사고다발지역](https://opendata.koroad.or.kr) | 공공누리 제1유형     | `accident` 요인. 보행자·보행노인·보행어린이 3종                     |
| [공공데이터포털 전국어린이보호구역표준데이터](https://www.data.go.kr)     | 공공누리 제1유형     | `school_zone` 요인 + 보호구역 도로폭                                |
| [OpenStreetMap](https://www.openstreetmap.org/copyright)                  | **ODbL 1.0**         | `sidewalk`·`crosswalk`·`lighting` 요인. 보도·횡단보도·신호등·차도망 |
| [NASA/USGS SRTM 30m](https://www.earthdata.nasa.gov) (OpenTopoData 경유)  | Public domain        | `slope` 요인. 격자별 경사도                                         |

> ODbL은 **출처 표기가 의무**다. 위험도를 보여주는 화면에서 `© OpenStreetMap contributors`
> 표기를 지우지 않는다. 파생 데이터베이스를 배포하면 동일조건변경허락 조항이 걸린다.

## 위험도 데이터 파이프라인

격자 위험도는 **실측 공공데이터에서만** 산출한다. 추정·보간·난수를 쓰지 않는다.
산식은 [`scripts/ingest/model.mjs`](scripts/ingest/model.mjs)가 단일 정의다.

```sh
node scripts/ingest/fetch-koroad.mjs      # 사고다발지역
node scripts/ingest/fetch-schoolzone.mjs  # 어린이보호구역
node scripts/ingest/fetch-osm.mjs         # 보행 인프라 (오래 걸린다. 타일 캐시로 이어받는다)
node scripts/ingest/fetch-elevation.mjs   # 표고 → 경사도
node scripts/ingest/build-risk.mjs        # 산출 → scripts/out/real-data/*.sql
```

생성된 SQL은 검토 후 적용한다. `risk_grid`·`risk_score`는 anon에게 SELECT만
허용되므로(RLS) 쓰기는 이 경로로만 이뤄진다.

```sh
SUPABASE_ACCESS_TOKEN=... PROJECT_REF=... node scripts/apply-sql.mjs scripts/out/real-data/0*.sql
```

수집 원본은 `data/raw/`에 남는다. 점수의 근거이므로 커밋한다
(Overpass 타일 캐시 `data/raw/osm-cache/`만 제외 — 재수집으로 복원된다).

**`confidence`는 모델의 확신도가 아니라 근거 데이터의 커버리지다.**
배점 100 중 실제 근거가 있었던 요인의 배점 합을 100으로 나눈 값이고,
0.5 미만이면 점수를 내보내지 않고 `분석 정보 부족`으로 표시한다 (§9.4).
근거가 없는 요인은 0점이 아니라 **판단 불가**다 — 둘을 섞으면 데이터가 없는
구역이 안전한 구역으로 보인다.
