@AGENTS.md

## Project notes (LexGo / Tezkor Himoya web)
- Next.js 16 (App Router) + next-intl (uz/ru/en in `messages/*.json`, keep the three in sync). Backend = FastAPI repo `cognilabs-company/LexGO`, reached through `app/api/backend/[...path]/route.ts`.
- Commands: `npm run lint`, `npm run typecheck` (slow), `npm test` (Vitest, `tests/unit`), `npm run e2e` (Playwright vs mocked backend `tests/e2e/mock.ts`, port 3120). On this machine run next/playwright inside `systemd-run --user --scope -p MemoryMax=…`.
- No machine text in the UI: a backend code/JSON/id never renders. Look codes up with `codeLabel()` / pass values through `humanText()` (`lib/humanText.ts`); `statusLabel`/`labelOf` already fall back safely.
- Status UI: `components/ui/StatusNote.tsx` (state callout) and `components/ui/StatusTimeline.tsx` (history). Dialogs use `components/admin/Modal.tsx`.
- Prices: never computed in the browser; a tariff's price for a period comes from `lib/planPrice.ts` (backend numbers only). Tariff choice in dialogs: `components/portal/PlanPicker.tsx`.
- `listMarketplace()` (lib/services/marketplace.ts) dedupes and caches `/marketplace/lawyers` (backend takes ~4–6 s per call).
- Services/orders for a client: `lib/services/serviceSelection.ts` + `components/checkout/ServiceCheckout.tsx` (specialist level, answer time and price all from the backend quote). Public lawyer lists sit behind `components/services/DirectoryGate.tsx` (`/service-options`); a browser test that needs them calls `openDirectory(page)` from `tests/e2e/mock.ts`.
- The help number is only ever rendered by `components/support/SupportPhone.tsx` (from `/service-options`).
