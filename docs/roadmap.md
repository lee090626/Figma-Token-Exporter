# 로드맵

목표: 라이트/다크 테마를 쓰는 웹 팀이 Figma Variables를 손으로 고치지 않고 코드에 쓸 수 있게 한다.

## 0.2.0: 실제 디자인 파일이 그대로 통과한다

| 막히던 점 | 바뀐 동작 |
|---|---|
| npm 0.1.3에 `sync --check`가 없어 파일을 덮어쓰고 통과함 | 검사 기능이 든 버전 배포 |
| 컬렉션마다 mode 하나만 나감 | 모든 mode를 CSS, Tailwind, SCSS, TS, DTCG로 출력 |
| alias가 최종 값으로 바뀜 | CSS·Tailwind는 `var()`, DTCG는 `{path}`로 관계 유지 |
| 라이브러리 변수를 참조하면 빠짐 (Plugin) | 라이브러리에서 값을 읽어 해석 |
| `Space/400` 같은 이름의 숫자가 빠짐 | Figma scope와 흔한 이름으로 타입 판정 |
| 한글 토큰 이름이 사라져 서로 겹침 | 한글 등 유니코드 이름 유지, 겹치면 오류 |
| Tailwind에서 글자 크기 utility가 안 생김 | `--text-*`로 출력 |

## 0.3.1: Figma에서 읽은 값이 깨끗하게 나간다 (Plugin)

0.2.0의 기능을 Figma Community에 배포하고, `0.4`가 `0.4000000059604645`로 나가던 문제를 고쳤다. 같은 수정이 CLI 0.2.1에 들어갔다.

## 0.4.0: 글자 토큰까지 코드에 바로 쓴다

CLI와 Plugin의 버전을 하나로 맞춘다. CLI는 0.3을 건너뛴다.

| 막히던 점 | 바뀐 동작 |
|---|---|
| 글자 토큰이 크기만 나감 | `fontFamily`, `fontWeight`, `lineHeight`, `letterSpacing`을 6개 형식으로 출력 |
| Tailwind에서 글꼴·줄 높이·자간을 손으로 옮김 | `--font-*`, `--leading-*`, `--tracking-*`로 출력 |
| opacity `50`이 CSS에 `50`으로 나감 | `0.5`로 변환 |
| `font/size/body`가 `--font-size-font-size-body`가 됨 | `--font-size-body` |
| 쓰지 않는 파일까지 6개가 모두 생김 | `--only variables.css,theme.ts` |
| 새 Plugin의 파일을 옛 CLI가 읽으면 이유를 알 수 없음 | 앞으로는 CLI를 올리라고 안내 |

Figma에서 변수를 직접 연결해 확인한 단위(2026-12-29): opacity `50`은 50%, `0.5`는 0.5%로 적용된다. 줄 높이와 자간 숫자는 px다.

## 0.5.0: 옮기고 설정하는 일이 한 번으로 끝난다

| 막히던 점 | 바뀐 동작 |
|---|---|
| Plugin에서 받은 파일을 프로젝트로 옮긴 뒤 다시 실행함 | Plugin에서 복사하고 `npx figma-token paste` |
| 실행할 때마다 `--out`, `--only`를 똑같이 적고 CI에도 또 적음 | `figma-token.config.json`을 한 번만 작성 |
| 어떤 파일을 골라야 하는지 모름 | `npx figma-token init`이 Tailwind, Sass 등을 보고 설정 |
| 시스템 다크 모드를 따라갈 수 없음 | `--mode-selector`에 `@media (prefers-color-scheme: {mode})` 사용 |

## 0.6.0: Variables만으로 만들지 않은 파일도 된다

| 막히던 점 | 바뀐 동작 |
|---|---|
| Color style로 만든 색이 빠짐 | 단색 Color style을 색 토큰으로 출력 |
| 글자 크기·굵기·줄 높이를 하나씩 조합해야 함 | Text style을 `typography` 토큰 하나로 출력 |
| 그림자를 손으로 옮김 | Effect style의 그림자를 `shadow` 토큰으로 출력 |
| Style이 Variables와 이름이 같으면 겹침 | Style 쪽 이름만 바꿔 함께 출력 |

Style에 연결된 변수가 라이트·다크마다 다르면 그림자와 글자 토큰도 mode별로 나간다.

## 1.0.0: 믿고 의존할 수 있다

| 막히던 점 | 바뀐 동작 |
|---|---|
| Plugin이 한국어뿐임 | 영어와 한국어, Figma를 쓰는 환경의 언어로 시작 |
| CLI 메시지에 한국어와 영어가 섞임 | 영어로 통일 |
| 업데이트로 토큰 이름이 바뀔 수 있음 | 1.x에서는 토큰 이름, 파일 이름, 옵션, `tokens.json` 형식을 깨지 않음 |

1.0.0을 내는 조건: 실제 앱 저장소의 복사본에서 설정, 붙여넣기, 빌드, 디자인 변경, CI 검사까지 손으로 고치는 단계 없이 통과한다.

## 조건부: Plugin에서 GitHub PR 만들기

Variables REST API가 Enterprise 전용이라, 다른 요금제에서는 `tokens.json`을 손으로 옮겨야 한다. PR 기능이 이를 없애지만 GitHub 토큰 보관과 외부 네트워크 권한이 필요하고 비슷한 도구도 있다.

시작 조건: 외부 팀 2곳 이상이 0.2.0을 실제 저장소에 적용하고, 파일 옮기기를 가장 큰 불편으로 꼽을 때.

## 하지 않는 것

토큰 편집 UI, 자체 저장소, Android/iOS 출력(DTCG를 Style Dictionary에 넘기면 된다).
