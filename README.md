# menty-api

The Menty 2.0 backend: NestJS (ESM), TypeScript strict, pnpm.

## Install

Node version: `.nvmrc` (`nvm install`). pnpm version: `packageManager` in `package.json`.
`pnpm` scripts run on the pinned Node even when the shell's Node differs
(`devEngines.runtime` downloads it).

```sh
pnpm install
cp .env.example .env
```

## Run

```sh
pnpm start:dev                    # watch mode
pnpm build && pnpm start:prod     # compiled
curl http://localhost:3000/health # {"status":"ok"}
```

Environment variables are validated at startup (`src/config/env.ts`). A missing
or invalid one stops the app and is named in the error. A new variable goes into
both `src/config/env.ts` and `.env.example`.

## Test

| Command          | What it runs                                   |
| ---------------- | ---------------------------------------------- |
| `pnpm typecheck` | `tsc --noEmit`                                 |
| `pnpm lint`      | ESLint and a Prettier check (`pnpm format`)    |
| `pnpm test`      | Unit tests: `src/**/*.spec.ts`, no database    |
| `pnpm test:int`  | Integration tests: `test/int/**/*.int-spec.ts` |

Jest prints `ExperimentalWarning: VM Modules`: the project is ESM, and Jest
needs that Node flag to load ES modules.
