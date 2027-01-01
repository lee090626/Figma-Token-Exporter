# figma-token

Figma Variables와 Style을 CSS, SCSS, Tailwind, TS, DTCG 파일로 내보내는 Figma Plugin과 npm CLI(`figma-token`). TypeScript, pnpm 모노레포, Node 22 이상.

## 명령

```bash
pnpm install --frozen-lockfile
pnpm build        # cli와 plugin이 core의 dist를 쓰므로 test, typecheck보다 먼저
pnpm test
pnpm typecheck
pnpm verify       # 빌드한 Plugin을 Figma 앱 없이 실제 화면과 CLI까지 확인. 구글 크롬이 필요하다
pnpm lint         # biome와 패키지 사이 import 검사. CI도 돌린다
```

한 패키지만: `pnpm --filter figma-token test` (`@lee090626/core`, `@figma-token/plugin`)

## 구조

- `packages/core`: 토큰 정규화와 출력 형식. cli와 plugin이 함께 쓴다
- `packages/cli`: npm 패키지 `figma-token`
- `packages/plugin`: Figma Plugin. `pnpm verify`로 확인한다(`verify/`. 일부만: `pnpm verify Connect`, 화면 저장: `pnpm verify --shots <폴더>`). 새 Figma API를 쓰거나, 창 크기·`manifest.json`을 바꾸거나, Community에 올리기 직전에만 Figma 데스크톱 앱에서 `manifest.json`을 불러와 한 번 열어 본다
- `fixtures`: 시험용 Figma 응답
- `docs/roadmap.md`: 버전 계획과 버전을 올리는 기준

## 하면 안 되는 것

- 배포할 때가 아니면 `packages/cli/package.json`의 `version`을 올리지 않는다. `main`이나 `next`에 합치면 npm과 GitHub Releases에 자동 배포되고, 배포한 버전 번호는 다시 쓸 수 없다.
- 2.x에서 토큰 이름, 파일 이름, 값 형식, CLI 명령·옵션·종료 코드, 설정 항목을 깨지 않는다(README "2.x에서 지키는 것").
- `core`에서 `cli`나 `plugin`을 import하지 않는다.
- `tokens.json`, `dist/`, `.env`는 커밋하지 않는다.
