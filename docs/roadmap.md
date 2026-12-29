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

## 다음: 토큰 종류 넓히기

- `fontFamily`, `fontWeight`, `lineHeight`, `letterSpacing`
- Figma의 opacity 0–100 값을 CSS에서 쓸 단위로 바꾸기. 실제 파일로 값 범위를 먼저 확인한다.

## 조건부: Plugin에서 GitHub PR 만들기

Variables REST API가 Enterprise 전용이라, 다른 요금제에서는 `tokens.json`을 손으로 옮겨야 한다. PR 기능이 이를 없애지만 GitHub 토큰 보관과 외부 네트워크 권한이 필요하고 비슷한 도구도 있다.

시작 조건: 외부 팀 2곳 이상이 0.2.0을 실제 저장소에 적용하고, 파일 옮기기를 가장 큰 불편으로 꼽을 때.

## 하지 않는 것

토큰 편집 UI, 자체 저장소, Android/iOS 출력(DTCG를 Style Dictionary에 넘기면 된다).
