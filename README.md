# figma-token

Figma Plugin에서 현재 파일의 Variables와 Style을 읽어 개발자가 바로 쓰는 코드 파일로 다운로드합니다. 토큰 생성/편집/저장소 동기화는 하지 않는 lightweight exporter입니다.

라이트/다크 같은 mode와 변수 사이의 참조를 그대로 유지합니다.

```css
:root {
  --color-white: #ffffff;
  --color-black: #000000;
  --color-bg: var(--color-white);
}

[data-theme~="dark"] {
  --color-bg: var(--color-black);
}
```

앞으로의 계획은 [로드맵](docs/roadmap.md)에 있습니다.

Figma Enterprise에서는 Figma에서 바뀐 토큰이 코드에 반영되지 않았을 때 PR 단계에서 막을 수도 있습니다.

```bash
npx figma-token sync --check
```

```text
Out of date with Figma: tokens.json (1 token(s) changed)
- changed color/primary
Token files are up to date.
Fix: npx figma-token sync
```

GitHub Actions 설정은 [CI drift check](#ci-drift-check)를 참고하세요. Plugin의 "workflow 복사" 버튼으로도 받을 수 있습니다.

모든 기능은 무료입니다. PR 코멘트 리포트, 여러 형식 한 번에 검사, 알림 같은 팀 기능이 필요하면 [대기 명단](https://github.com/lee090626/Figma-Token-Exporter/issues/new?template=team-waitlist.yml)에 남겨 주세요.

Phase 1 export:

- `tokens.json`
- `theme.ts`
- `variables.css`
- `tokens.scss`
- `tailwind.css` (Tailwind v4 `@theme`)
- `tokens.dtcg.json`

## 설치와 실행

Plugin에서 "토큰 복사"를 누르고, 프로젝트 루트에서 실행합니다. 설치는 따로 하지 않아도 됩니다.

```bash
npx --yes figma-token@2 paste --ci
```

`--ci`는 처음 한 번만 필요합니다. `package.json`을 보고 Tailwind, Sass, CSS-in-JS에 맞는 설정 파일을 만들고, GitHub Actions 검사를 더하고, 메인 CSS 파일에 import 한 줄을 넣습니다. 이미 있는 설정과 workflow는 그대로 두고, 넣을 CSS 파일이 확실하지 않으면 넣을 줄만 알려 줍니다. 검사가 필요 없으면 `--init`을 쓰세요. 파일만 만들려면 `npx figma-token init --ci`를 실행합니다.

그 뒤에는 이것을 켜 두면 Plugin에서 "토큰 복사"를 누를 때마다 코드가 바뀝니다. 클립보드에 토큰이 아닌 것이 있으면 무시합니다.

```bash
npx figma-token@2 paste --watch
```

켜 두지 않고 `npx figma-token paste`를 그때그때 실행해도 됩니다. `paste`는 바뀐 토큰을 보여 주고 `tokens.json`을 저장한 뒤 코드 파일을 만듭니다. `--dry-run`을 붙이면 보여 주기만 합니다.

토큰이 지워졌으면 아직 그 토큰을 쓰는 코드도 알려 줍니다. CSS 변수, SCSS 변수, Tailwind 클래스, `theme.ts` 경로를 찾고, 종료 코드는 바꾸지 않습니다. `` `bg-${name}` ``처럼 실행 중에 만드는 이름은 찾지 못합니다.

```text
2 place(s) still use removed tokens:
- src/App.tsx:12 bg-brand-old
- src/app.css:3 --color-brand-old
```

설정은 `figma-token.config.json`에 저장되고 모든 실행과 `--check`에 적용됩니다. 명령줄 옵션이 설정보다 우선합니다.

```json
{
  "input": "tokens.json",
  "out": "src/tokens",
  "files": ["tailwind.css"],
  "modeSelector": ".{mode}",
  "unit": "rem",
  "exclude": ["Primitives"],
  "dtcg": "legacy"
}
```

- `unit`: `rem`이면 크기, 간격, 글자를 16px 기준 rem으로 냅니다. 테두리와 그림자는 px로 둡니다. 기본값은 `px`입니다.
- `exclude`: 생성 파일에서 뺄 Figma 컬렉션입니다. 뺀 변수를 참조하던 토큰은 실제 값을 갖습니다. `tokens.json`에는 그대로 남습니다.
- `dtcg`: `tokens.dtcg.json`은 [DTCG 2025.10](https://www.designtokens.org/tr/2025.10/format/) 표준 형식입니다. Style Dictionary 같은 도구가 바로 읽습니다. 이름에 든 `.`, `{`, `}`는 `_`로 바뀝니다. 표준에 자리가 없는 기울임, 대소문자 변환은 빠지고 줄 높이 "자동"은 1.2가 됩니다. `legacy`로 두면 1.x처럼 색을 문자열로 씁니다.

코드에 직접 적은 값 가운데 토큰으로 바꿀 수 있는 곳은 `scan`이 알려 줍니다. 색은 값으로, 길이는 CSS 속성까지 보고 비교합니다. 코드는 고치지 않습니다.

```bash
npx figma-token scan
# src/App.tsx:12 bg-[#3182f6] -> bg-primary
# src/app.css:8 16px -> var(--spacing-lg)
```

파일을 직접 받아 쓸 수도 있습니다.

```bash
npx figma-token
npx figma-token --check
npx figma-token --dry-run
npx figma-token --out src/tokens
npx figma-token --only variables.css,theme.ts
npx figma-token ./figma-export.json
```

입력 파일을 생략하면 현재 프로젝트의 `./tokens.json`을 사용합니다. `--only`로 필요한 파일만 만들 수 있고, `--check`에도 같은 옵션을 붙입니다.

## 일반 사용자: Plugin

1. Figma Community의 [Figma Token Exporter](https://www.figma.com/community/plugin/1660332489271616705/figma-token-exporter)에서 "Figma에서 열기"를 누릅니다.
2. 플러그인을 실행합니다.
3. 전체 파일 ZIP 또는 필요한 개별 포맷을 다운로드합니다.

터미널이나 Personal Access Token은 필요하지 않습니다.

저장소의 코드를 직접 실행하려면 `pnpm build` 후 Figma 데스크톱 앱의 `Plugins > Development > Import plugin from manifest...`에서 `packages/plugin/manifest.json`을 선택합니다.

## Mode와 alias

- 기본 mode는 `:root`(Tailwind는 `@theme`)에, 모든 mode는 `[data-theme~="이름"]` 블록에 나갑니다. `<html data-theme="dark">`로 바꾸고, 컬렉션이 여러 개면 `data-theme="dark compact"`처럼 한 요소에 함께 씁니다. Style 하나가 여러 컬렉션에 연결되면 mode를 함께 켰을 때의 값도 나갑니다.
- `.dark` 클래스를 쓰는 프로젝트는 CLI에서 선택자를 바꿉니다: `npx figma-token --mode-selector '.{mode}'`. `--check`에도 같은 옵션을 붙이세요.
- 시스템 설정을 따르려면 선택자로 `@media (prefers-color-scheme: {mode})`를 씁니다. 라이트·다크가 아닌 mode는 계속 `data-theme`으로 바꿉니다.
- `theme.ts`는 `themeModes`를, `tokens.scss`는 `$token-modes` map을 추가로 내보냅니다. `tokens.dtcg.json`은 `$extensions["figma-token"].modes`에 담습니다.
- alias는 CSS·Tailwind에서 `var(--…)`, DTCG에서 `{path}`로 나갑니다. SCSS와 `theme.ts`에는 최종 값을 씁니다.
- 테마가 여러 개면 같은 요소에 함께 적으세요. mode마다 다른 테마의 토큰을 가리키는 값은 안쪽 요소에서 한 테마만 바꾸면 따라가지 않습니다.
- 여러 컬렉션에 같은 이름이 있으면 `--color-mobile-bg`처럼 컬렉션 이름을 붙여 구분합니다.
- 라이브러리 변수를 가리키는 alias는 라이브러리의 기본 mode 값으로 나갑니다. 라이브러리 변수 자체는 라이브러리 파일에서 내보내세요.

## 글자와 투명도

- 줄 높이와 자간은 Figma가 적용하는 대로 px로 나갑니다. 줄 높이가 4보다 작으면(`1.5`) 배수로 보고 단위를 붙이지 않습니다.
- 글자 굵기는 숫자와 `Semi Bold` 같은 스타일 이름을 모두 받아 숫자로 내보냅니다. `Bold Italic`처럼 기울임이 섞인 이름은 건너뜁니다.
- 글꼴 이름은 필요할 때 따옴표를 붙입니다. `Inter, sans-serif`처럼 쉼표로 이은 목록도 됩니다.
- Tailwind에서는 `--font-*`, `--font-weight-*`, `--leading-*`, `--tracking-*`로 나갑니다.
- Figma는 opacity 변수 `50`을 50%로 적용하므로 `0.5`로 바꿔 내보냅니다. 파일의 opacity가 모두 1 이하면 이미 코드용 값으로 보고 그대로 둡니다.

## Color, Text, Effect style

Plugin은 Variables와 함께 Style도 내보냅니다. Enterprise용 `sync`는 Variables만 읽고, `tokens.json`에 있던 Style은 그대로 둡니다.

| Style | CSS | Tailwind |
|---|---|---|
| Color style (단색) | `--color-brand-primary` | `bg-brand-primary` |
| Text style | `font: var(--typography-body)`, `letter-spacing: var(--typography-body-letter-spacing)` | `typography-body` |
| Effect style (그림자) | `box-shadow: var(--shadow-card)` | `shadow-card` |

- `tokens.scss`에서는 `@include typography($typography-body)`로 씁니다. `theme.ts`의 `theme.typography.body`는 CSS-in-JS에 그대로 펼칠 수 있습니다.
- Style에 연결된 변수가 mode마다 다르면 mode별 값도 나갑니다. 한 Style이 mode가 여러 개인 컬렉션 둘 이상에 연결되면 mode를 함께 켠 조합의 값도 나갑니다. 다만 컬렉션별 mode 수를 곱한 값이 512를 넘으면 조합은 나가지 않습니다.
- 변수와 이름이 같은 Style은 `--color-style-primary`처럼 이름이 바뀝니다. `Blue`와 `Blue/100`이 함께 있으면 `Blue`는 `--color-blue-default`가 됩니다.
- 그라디언트, 이미지, 블러, 여러 색을 겹친 Style은 건너뜁니다. 대문자 변환은 나가지만 밑줄과 문단 간격은 나가지 않습니다.
- 한글 이름의 Text style은 Tailwind에서 클래스로 쓸 수 있지만 `md:` 같은 variant는 붙지 않습니다.

## 2.x에서 지키는 것

- 같은 `tokens.json`에서 나온 토큰 이름, 파일 이름, 값의 형식을 바꾸지 않습니다.
- CLI 명령, 옵션, 종료 코드와 `figma-token.config.json`의 항목을 없애거나 뜻을 바꾸지 않습니다.
- 2.x CLI는 1.x Plugin이 만든 `tokens.json`도 읽습니다. 새 토큰 종류가 더해지면 CLI를 올려야 할 수 있고, 이때 CLI가 올리라고 알려줍니다.
- 잘못된 값이 나오는 버그를 고칠 때는 출력이 달라질 수 있고, 릴리스 노트에 적습니다.

## 2.0으로 올릴 때

```bash
npx figma-token@2 migrate --generate   # 고치고 다시 생성. 결과를 확인하고 커밋
```

먼저 바뀔 내용만 보려면 `--dry-run`을 붙입니다. 손으로 고칠 것이 남았거나 출력 폴더를 알 수 없으면 다시 생성하지 않고 할 일을 알려 줍니다.

`migrate`가 설정 파일, `package.json`의 `sync` 명령, GitHub Actions workflow를 고치고, 옮길 수 없는 명령은 알려 줍니다. CSS, Tailwind, SCSS, `theme.ts`는 달라지지 않습니다.

- `tokens.dtcg.json`이 DTCG 2025.10 형식이 됩니다. `"dtcg": "legacy"`면 전과 같습니다.
- `tokens.json`이 `{ "version": 2, "tokens": [...] }`가 됩니다. CLI는 둘 다 읽지만 1.5보다 낮은 CLI는 새 형식을 읽지 못합니다. Plugin 2.0에서 토큰을 복사하기 전에 CLI를 먼저 올리세요.
- `sync`는 `figma-token.config.json`을 쓰고, `--input`, `--output`, `--snapshot`, `--format`, `--export-name`, `--mode-selector`는 없어졌습니다.
- Node.js 22 이상이 필요합니다.

## 0.6으로 올릴 때

- CLI를 먼저 올리세요. 0.5 이하는 Style이 든 `tokens.json`을 읽지 못합니다.
- 기존 변수의 이름과 값은 그대로이고, Style 토큰이 새로 더해집니다.

## 0.4로 올릴 때

- CLI를 먼저 올리세요. 0.2.1 이하는 글자 토큰이 든 `tokens.json`을 읽지 못합니다.
- Plugin에서 다시 받으면 `font/size/body`, `body/fontSize`처럼 타입이 되풀이되던 글자 크기 이름이 `--font-size-body`로 짧아집니다. 같은 이름이 이미 있으면 긴 이름을 그대로 씁니다.
- 1보다 큰 opacity 값은 100으로 나눠집니다. 코드에서 직접 나누고 있었다면 그 부분을 지우세요.
- CLI와 Plugin의 버전을 맞추려고 CLI는 0.3을 건너뛰었습니다.

## 0.1에서 올릴 때

- 출력이 달라지므로 파일을 한 번 다시 생성하세요. 그전까지 `--check`가 실패합니다.
- `tailwind.css`의 글자 크기 변수가 `--font-size-*`에서 `--text-*`로 바뀌었습니다.
- `Space/400`처럼 전에 빠지거나 컬렉션 이름으로 분류되던 숫자의 타입과 변수 이름이 달라질 수 있습니다.
- 0.1.3의 `sync --check`는 검사하지 않고 파일을 덮어씁니다. CI에서 쓰고 있다면 꼭 올리세요.

## 개발자 자동화: CLI

Plugin은 ZIP 또는 6개 포맷을 직접 다운로드할 수 있습니다. CLI는 Plugin의 `tokens.json`을 프로젝트의 정해진 폴더에 적용하고 최신 상태를 확인할 때 사용하는 선택 도구입니다.

```bash
npx figma-token --out ./src/tokens
npx figma-token --check --out ./src/tokens
```

`tokens.json`을 저장소에 커밋하고 CI에서 `--check`를 실행하면, `tokens.json`과 생성 파일이 어긋난 PR을 막습니다. 요금제나 Figma 토큰이 필요 없습니다. Figma에서만 바뀌고 `tokens.json`을 새로 받지 않은 경우는 알 수 없습니다.

## Enterprise 사용자: REST API

`FIGMA_TOKEN`, `FIGMA_FILE_KEY`를 셸 환경변수로 설정하거나 `--figma-token`, `--file-key` 옵션으로 넘깁니다. CLI는 `.env` 파일을 읽지 않습니다. CLI 옵션은 환경변수보다 우선합니다.

```bash
npx figma-token sync --ci       # 처음 한 번: 설정 파일과 GitHub Actions 검사까지 만들기
npx figma-token sync            # tokens.json과 설정한 파일을 갱신
npx figma-token sync --check    # Figma와 다르면 종료 코드 1
npx figma-token sync --dry-run
```

`figma-token.config.json`의 설정을 쓰고, 없으면 기본값을 씁니다.

### CI drift check

`sync --check`는 Figma 최신 Variables로 만든 결과와 저장소의 출력 파일을 비교합니다. 파일을 쓰지 않으며, 다르거나 파일이 없으면 snapshot 대비 변경 토큰 목록을 출력하고 exit code 1로 끝납니다. 고치는 명령(`Fix: …`)도 함께 출력합니다. GitHub Actions에서는 같은 내용을 Job Summary에 표로 남깁니다.

```bash
npx figma-token sync --check
```

`npx figma-token sync --ci`가 아래와 같은 workflow를 만들고, `FIGMA_TOKEN`과 `FIGMA_FILE_KEY`를 저장소 Secrets에 넣는 명령을 알려 줍니다.

```yaml
# .github/workflows/figma-token.yml
on: [pull_request]
jobs:
  figma-drift:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npx figma-token sync --check
        env:
          FIGMA_TOKEN: ${{ secrets.FIGMA_TOKEN }}
          FIGMA_FILE_KEY: ${{ secrets.FIGMA_FILE_KEY }}
```

`--dry-run`은 바뀔 토큰을 보여 주고 파일은 쓰지 않습니다.

지원 타입은 `color`, `spacing`, `radius`, `borderWidth`, `size`, `fontFamily`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`, `opacity`와 Style에서 온 `typography`, `shadow`입니다. Figma `FLOAT` 변수의 타입은 이름의 첫 경로(`spacing/small`, `fontSize/body`), 변수의 scope, 흔한 이름(`space`, `gap`, `padding`, `radii` 등), 컬렉션 이름 순서로 판정합니다. 그 외 타입은 export하지 않고 skip 로그만 남깁니다.

REST API에는 Enterprise 조직의 Full seat, file 접근 권한과 `file_variables:read` scope가 필요합니다. 일반 사용자는 Plugin 방식을 사용합니다. Alias target에 선택된 mode 값이 없으면 다른 mode로 대체하지 않고 skip하며 warning을 출력합니다.

Android/iOS export, 토큰 편집 UI, GitHub/원격 저장소 동기화는 범위에서 제외합니다.
