# AGENTS.md

This file provides guidance to coding agents working with code in this repository.

## What this is

A browser-only React app (Vite, Mantine, TanStack Query, Legend State) that manages a USB-mounted Lunii storyteller device through the File System Access API. It lists, reorders, deletes and edits packs, and it converts STUdio-format ZIPs into the device's encrypted binary format. There is no backend. It is hosted on Cloudflare Pages, and `public/_headers` sets COOP/COEP there because FFmpeg needs cross-origin isolation (`vite.config.ts` sets the same headers for dev and preview). The UI text and error messages are in French.

## Commands

Use pnpm 9.15.9 (pinned in `packageManager`) and the Node version in `.node-version` or `engines`.

```sh
pnpm install --frozen-lockfile
pnpm dev                 # Vite dev server
pnpm test                # Vitest unit tests (tests/**/*.test.ts, node env)
pnpm test:browser        # Playwright against the dev server on :4173 (tests/browser/app.spec.ts)
pnpm test:production     # builds, then runs Playwright against `vite preview` on :4174 (tests/browser/production.spec.ts)
pnpm lint                # eslint with --max-warnings 0
pnpm build               # tsc && vite build
```

- Run a single unit test with `pnpm vitest run tests/reliability.test.ts -t "<test name>"`, and a single browser test with `pnpm exec playwright test -g "<test name>"`.
- The browser tests need Chromium (`pnpm exec playwright install chromium`). The audio tests in `test:browser` and `test:production` download the pinned FFmpeg core from jsDelivr, so they need network access.
- In dev only, `/?demo=1` opens a sample library and `/?demo=empty` an empty one (`src/dev/fixture.ts`, which uses OPFS). The browser tests rely on these fixtures. They are not in production builds.
- `vite.config.ts` runs `git rev-parse --short HEAD` at build time to define `__COMMIT_HASH__`, so builds must run inside the git checkout.

## Architecture

**State and data flow.** `src/store.ts` is a single Legend State observable that holds the device directory handle, the parsed device info and the install progress. `App.tsx` switches between the Unavailable, Unconnected and Connected views based on browser support and `state.luniiHandle`. All device reads and writes go through the hooks in `src/queries.ts`. Query keys are scoped by `state.connectionId`, so reconnecting a device invalidates everything.

**Device writes must be serialized and journaled.** This is the core invariant.
- Every mutation goes through `withDeviceWrite` (`src/device-operations.ts`). It takes the `lunii-admin-device-write` Web Lock with `ifAvailable`, sets `state.isWriting`, blocks unload, and refuses to run while a recovery journal exists unless the caller is the recovery path itself.
- `src/utils/lunii/transactions.ts` implements install and delete as journaled operations. It writes `.lunii-admin-operation.json` on the device before touching `.content/` or the `.pi` index, and removes it only after every write. `recoverDeviceOperation` completes or rolls back an interrupted operation, and it never removes a pack that is already indexed.
- Installs never overwrite an existing pack or an untracked `.content/<REF>` directory.
- New device-mutating code should follow the same pattern: call it from a `withDeviceWrite` callback, and journal it if it touches both content and the index.

**Device format** (`src/utils/lunii/`).
- `.md` identifies the device generation (`deviceInfo.ts`): V2 uses XXTEA with a common key plus a device-specific key derived from the UUID, and V3 uses AES with a key and IV derived from the serial number and metadata.
- `.pi` is the pack index, a flat array of 16-byte UUIDs.
- Each pack lives in `.content/<REF>`, where REF is the last 8 hex characters of the UUID in uppercase (`uuidToRef`). Two UUIDs can share a REF, and delete/recovery logic accounts for that.
- Pack metadata is a YAML `md` file inside the pack directory.

**Pack install pipeline** (`installPack.ts`):
1. Unzip into a per-attempt OPFS staging directory (`lunii-install-<uuid>`). Stale staging directories are cleaned up under the lock.
2. Parse and validate `story.json`.
3. Generate the `ni`, `li`, `ri`, `si` and `bt` binaries (`src/utils/generators/`).
4. Convert images to 4-bit BMP and audio to MP3 through a lazily loaded FFmpeg worker (`src/utils/converters/`). Only the first 512-byte block of each file is encrypted (`encryptFirstBlock`).
5. Hand off to `installPreparedPack`, which copies the result to the device under the journal.

**FFmpeg** is loaded only when conversion is needed: `@ffmpeg/ffmpeg` is excluded from `optimizeDeps`, and the core version is pinned to a jsDelivr URL. Download stalls and failures must not block browsing the library, and a failed worker is replaced on the next attempt.

**Analytics and error reporting** (`src/usage.ts`, `src/error-reporting.ts`, `src/usage-events.ts`).
- `posthog-js/no-external` is used only as a client. Its `before_send` intercepts every event and re-sends it with `fetch` (credentials omitted, no referrer) to Porcupine at `api.getporcupine.eu`.
- `lunii_*` events go to `/ingest/v1/events`. Exceptions (sanitized by `publicExceptions`) and `$feature_flag_called` go to `/batch/`. All other events are dropped.
- Everything is disabled unless `VITE_PORCUPINE_BROWSER_KEY` is set at build time.
- New usage events must be added to the `UsageEvent` union and must start with `lunii_`.
- The README documents the privacy constraints (no cookies, no referrer, GeoIP disabled, no free-form error messages or local paths). Keep them when changing this code.

**Pack previews** decode the first image only on V2 devices. V3 previews are intentionally not attempted.

## Tests

- `tests/reliability.test.ts` runs the transaction, index and zip logic against `tests/filesystem.ts`. That file is an in-memory `FileSystemDirectoryHandle` with fault injection on write, close, after-close and remove, which is how crash and partial-write recovery is tested.
- Browser tests use real OPFS handles through the demo fixtures.
- None of these tests prove USB/FAT durability. The README's release checklist calls for manual verification on V2 and V3 hardware.

## Dependency notes

- React and Mantine are upgraded together.
- `react-tetris` is lazy-loaded. Its outdated React peer range is allowed through `pnpm.peerDependencyRules` for that package only.
