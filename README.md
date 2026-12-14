# menty-api

The Menty 2.0 backend: NestJS (ESM), TypeScript strict, pnpm.

## Install

Node version: `.nvmrc` (`nvm install`). pnpm version: `packageManager` in `package.json`.
`pnpm` scripts run on the pinned Node even when the shell's Node differs
(`devEngines.runtime` downloads it).

```sh
pnpm install
cp .env.example .env              # an older .env: add the variables it lacks
```

## Local services

```sh
docker compose up -d --wait      # Postgres 18 + pgvector, MinIO and Mailpit
pnpm db:migrate                  # apply drizzle/ to DATABASE_URL
```

Postgres listens on `127.0.0.1:5432`, MinIO on `:9000` with its console on
http://127.0.0.1:9001 (`MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`). Data lives in
named volumes; `docker compose down -v` deletes it. Mailpit catches the sign-in
code emails: SMTP on `:1025`, inbox at http://127.0.0.1:8025.

Schema files are in `src/db/schema/`, one per ERD group, re-exported from its
`index.ts`. After changing one, `pnpm db:generate` writes the migration into
`drizzle/`; commit both.

## Run

From an empty database to a real feed in the app, with job failures,
`pnpm feed:build` (rebuilds one user's feed and prints scores and reasons) and
`pnpm filters:preview` (shows what each feed filter's threshold lets through):
[Running the app by hand](../docs/on-demand/testing.md#running-the-app-by-hand).

```sh
pnpm start:dev                    # watch mode
pnpm build && pnpm start:prod     # compiled
curl http://localhost:3000/health # {"status":"ok"}
```

Environment variables are validated at startup (`src/config/env.ts`). A missing
or invalid one stops the app and is named in the error. A new variable goes into
both `src/config/env.ts` and `.env.example`.

## Topic catalog

`seeds/topics.json` is the catalog behind the quiz's topic bubbles (`GET
/topics`), and the only place to change it:

```json
[{ "topic": "Music", "subtopics": ["Lo-fi", "Jazz"] }]
```

Edit the file, then re-seed:

```sh
pnpm seed:topics                  # applies the file to DATABASE_URL
```

Run it on a new database too, after `pnpm db:migrate`: until then the catalog is
empty. A second run changes nothing. Topics show in file order.

A topic is identified by its slug, made from its name (`Lo-fi` under `Music` is
`music-lo-fi`), so a name needs a Latin letter or a digit, and two names with
one slug stop the command. Removing a topic deactivates it (users may follow
it); putting it back reactivates it. **Renaming one so that its slug changes is
a removal plus a new topic**: followers stay with the old one.

An icon is `seeds/topic-icons/<slug>.svg`, for a top-level topic only: one
colour, `viewBox="0 0 24 24"`, `fill="currentColor"`, so the app can tint it. A
topic without a file has no icon. The API serves the files as they are at
`GET /topic-icons/<slug>.svg`, which clients may cache for a day; adding one
needs no re-seed.

## Content filters

`seeds/filters.json` holds the hidden concepts (`games`, `heavy`) that keep
posts out of a feed, each `{ "key", "description", "threshold" }`. Nobody
follows or sees them. After editing the file, and on a new database:

```sh
pnpm seed:filters                 # applies the file to DATABASE_URL
```

A description is embedded with `EMBEDDING_PROVIDER`, as a topic is, and again
only when it or the model changes. A filter removed from the file is
deactivated, not deleted. A post at least `threshold` similar to a filter
counts as that concept.

## Sources and feeds

`seeds/sources.json` is the only place sources and the feeds we gather from are
defined:

```json
[
  {
    "key": "bbc",
    "name": "BBC",
    "homepage": "https://www.bbc.com",
    "allowsFullText": false,
    "feeds": [
      {
        "connector": "rss",
        "locator": "https://…/rss.xml",
        "topic": "nature",
        "language": "en",
        "fetchIntervalMinutes": 60
      }
    ]
  }
]
```

To add a feed, append it to its source's `feeds` (or add a source), then run
`pnpm seed:sources`. A second run changes nothing.

- `connector` is `rss` (the locator is the feed URL), `youtube_api` (the
  locator is `channel:<channelId>` or `search:<query>`) or `podcast_search`
  (the locator is `search:<term>`: podcast episodes from the keyless iTunes
  Search API, US storefront, 50 per fetch). Podcasts come only from
  `podcast_search`, not from podcast RSS feeds. The API allows about 20
  calls a minute and answers more with 403, which fails the fetch and backs the
  feed off, so keep these feeds' interval long.
- `topic` is a topic slug (`nature`, `music-lo-fi`) that `pnpm seed:topics`
  already created, or absent. `language` and `fetchIntervalMinutes` (default 60) are optional.
- Check the URL answers with valid RSS or Atom before adding it.
- `allowsFullText` is `true` only when the licence allows it; record why in
  `seeds/README.md`.
- A feed or a source removed from the file is deactivated, not deleted. A
  feed is identified by `(connector, locator)`, so changing a locator is a
  removal plus a new feed.
- An unknown topic slug, a malformed `youtube_api` or `podcast_search` locator or a duplicate
  locator stops the command and names the entry; nothing is written.
- An icon is `seeds/source-icons/<key>.svg`. When the file exists, the seed
  sets `sources.icon_url` to `/source-icons/<key>.svg` (a path on this API),
  which `GET /source-icons/<key>.svg` serves.

## Ingestion schedule

With `JOBS_ENABLED=true` the cron job `ingest.tick` runs every 5 minutes and
enqueues `ingest.fetch-feed` for each due feed (rule in `src/ingest/due.ts`).
A feed bound to a topic is fetched only while the topic has followers. A new
topic is backfilled at once by `ingest.backfill-topic`, which fetches its feeds
(if every one fails, the topic is `failed`, and the next tick retries it while it
has followers). `ingest.backfill-settle` then looks every 15 s and marks the
topic `ready` once none of its items is `pending`, or 5 minutes after the
fetches ended.

`pnpm ingest:run` fetches every active feed once, by hand, then processes each
feed's pending items one at a time (the new ones and those an earlier run left
behind), and prints `items_seen`, `items_new`, the status and how many of the
processed items ended `ready` or `rejected` per feed. It starts no HTTP
server and no job queue, and needs `DATABASE_URL`, `EMBEDDING_PROVIDER` (and
`YOUTUBE_API_KEY` for YouTube feeds). `pnpm ingest:run --feed <locator>` fetches
only the feed with that locator, such as a feed URL or `channel:UC...`. An item
whose processing throws is printed and stays `status = pending`, so the next run
retries it; the run goes on.

## API contract

`openapi.json` describes the API, and `menty-mobile` generates its client from
it. After changing a controller or a DTO, run `pnpm openapi:export` and commit
the file; `pnpm test` fails while it is stale. It needs no server or database.
Swagger UI is at http://localhost:3000/docs when `NODE_ENV=development`.

Request and response bodies are DTO classes with `@ApiProperty` (never Drizzle
rows); request ones also carry `class-validator` decorators, since unknown
properties are rejected. Every error is
`{ statusCode, code, message, details? }`; for a code of your own see
`src/common/errors/error.filter.ts`.

## Auth

Every endpoint needs `Authorization: Bearer <access token>` and answers
`401 unauthorized` without a valid one, unless its controller or handler is
marked `@Public()`. A handler reads the caller with `@CurrentAuth()`.

`POST /auth/anonymous` creates a user and returns the first token pair.
`POST /auth/refresh` swaps a refresh token for a new pair. A client that lost the
response may retry with the old token: the session's last replaced token works
once more within 60 seconds, and the pair it returns replaces the lost one. Any
other use of a replaced token answers `401 refresh_token_reused` and revokes
every session of that user. A client must still never run two refreshes at once:
only one of the two pairs stays current. All of
`/auth/*` shares one limit of 10 requests per minute per IP, counted in the
process's memory.

Behind a reverse proxy, set `TRUST_PROXY_HOPS` to the exact number of proxies in
front of the API (default `0`: clients connect directly), so the limit counts
each client's own IP, read from `X-Forwarded-For`. Too low and clients share a
proxy's budget; too high and a client can fake its IP to get a new one.

`GET /me` returns the signed-in user; `PATCH /me` changes their `timezone` and
`locale`.

## Onboarding quiz

`PUT /onboarding/answers/{key}` saves one answer as `{ "answer": ... }`, also
after onboarding is complete; `GET /onboarding` returns the answers and the
screen to resume at (`nextKey`). The keys and what each takes are in
`src/onboarding/answers.ts`. A bad key or answer is `422 validation_failed`.

`POST /onboarding/complete` turns the answers into settings, limits and topics
(`src/onboarding/mapping.ts`) and returns the plan; calling it again re-applies
the answers. Until every key is answered it is `422 onboarding_incomplete`.
`GET /onboarding/plan` is `409 onboarding_incomplete` before completion.

## Feed

Every feed endpoint is `403 onboarding_required` until onboarding is complete
(`src/feed/onboarding-completed.guard.ts`). `GET /feed/today` builds today's
feed when it is due; before that it answers `building` or `waiting`.

## Embeddings

`EmbeddingService` (`src/embedding/`) turns text into `vector(384)` with
`multilingual-e5-small` and is the only place that adds the e5 prefixes
(`embedQuery`, `embedPassages`). `EMBEDDING_PROVIDER` picks the provider:

- `local`: transformers.js runs `Xenova/multilingual-e5-small` (q8) on the CPU.
  It runs in one worker thread per process, so it does not block HTTP requests.
  **The first use downloads about 120 MB of model files** (loaded once per
  process, lazily). They are cached in `.cache/` inside the installed
  `@huggingface/transformers` package (`node_modules/@huggingface/transformers/.cache/`),
  so a fresh `node_modules` downloads them again.
- `fake`: deterministic hash vectors, never loads the model. Tests use it.

`pnpm embed:smoke` loads the real model (`EMBEDDING_PROVIDER=local`, no HTTP
server) and exits non-zero unless a query and a passage embed to 384-length
unit vectors, `countTokens('hello world')` is a positive integer and
`modelName` is `multilingual-e5-small@q8`. It needs network on the first run
(about 120 MB download) and is not part of `test` or `test:int`. Run it after
upgrading `@huggingface/transformers` or changing the local provider.

Store `service.modelName` (`multilingual-e5-small@q8` or `fake`) in
`embedding_model` beside every vector.

## Settings

`GET /settings` returns the feed's length and delivery time, plus the two quiz
answers the Settings screen summarises. `PATCH /settings` changes `feedMinutes`
(5, 15 or 30) and `deliveryTime` (`HH:MM` in steps of 5 minutes); anything else
is `422 validation_failed`. Both are `409 onboarding_incomplete` before
onboarding is complete. Completing onboarding again replaces both values with
the quiz's.

## Test

| Command          | What it runs                                   |
| ---------------- | ---------------------------------------------- |
| `pnpm typecheck` | `tsc --noEmit`                                 |
| `pnpm lint`      | ESLint and a Prettier check (`pnpm format`)    |
| `pnpm test`      | Unit tests: `src/**/*.spec.ts`, no database    |
| `pnpm test:int`  | Integration tests: `test/int/**/*.int-spec.ts` |

`pnpm test:int` needs `docker compose up -d db`. Each run creates its own
`menty_test_<random>` database on `TEST_DATABASE_ADMIN_URL`, migrates it and
drops it afterwards.
