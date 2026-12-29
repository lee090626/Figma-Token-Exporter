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

## 0.4 다음 후보

- 글꼴·크기·줄 높이를 묶은 Text style 내보내기
- shadow 같은 Effect style 내보내기

둘 다 Variables가 아니라 Style이라 읽는 방법이 다르다. 0.4.0을 쓰는 사람의 요청을 보고 순서를 정한다.

## 조건부: Plugin에서 GitHub PR 만들기

Variables REST API가 Enterprise 전용이라, 다른 요금제에서는 `tokens.json`을 손으로 옮겨야 한다. PR 기능이 이를 없애지만 GitHub 토큰 보관과 외부 네트워크 권한이 필요하고 비슷한 도구도 있다.

시작 조건: 외부 팀 2곳 이상이 0.2.0을 실제 저장소에 적용하고, 파일 옮기기를 가장 큰 불편으로 꼽을 때.

## 하지 않는 것

토큰 편집 UI, 자체 저장소, Android/iOS 출력(DTCG를 Style Dictionary에 넘기면 된다).
