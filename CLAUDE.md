@AGENTS.md

## Project notes (LexGo / Tezkor Himoya web)
- Next.js 16 (App Router) + next-intl (uz/ru/en in `messages/*.json`, keep the three in sync). Backend = FastAPI repo `cognilabs-company/LexGO`, reached through `app/api/backend/[...path]/route.ts`.
- Commands: `npm run lint`, `npm run typecheck` (slow), `npm test` (Vitest, `tests/unit`), `npm run e2e` (Playwright vs mocked backend `tests/e2e/mock.ts`, port 3120). On this machine run next/playwright inside `systemd-run --user --scope -p MemoryMax=…`.
- No machine text in the UI: a backend code/JSON/id never renders. Look codes up with `codeLabel()` / pass values through `humanText()` (`lib/humanText.ts`); `statusLabel`/`labelOf` already fall back safely.
- Status UI: `components/ui/StatusNote.tsx` (state callout) and `components/ui/StatusTimeline.tsx` (history). Dialogs use `components/admin/Modal.tsx`.
- Prices: never computed in the browser; a tariff's price for a period comes from `lib/planPrice.ts` (backend numbers only). Tariff choice in dialogs: `components/portal/PlanPicker.tsx`.
- `listMarketplace()` (lib/services/marketplace.ts) dedupes and caches `/marketplace/lawyers` (backend takes ~4–6 s per call).
- Services/orders for a client: `lib/services/serviceSelection.ts` + `components/checkout/ServiceCheckout.tsx` (specialist level, answer time and price all from the backend quote). Public lawyer lists sit behind `components/services/DirectoryGate.tsx` (`/service-options`); a browser test that needs them calls `openDirectory(page)` from `tests/e2e/mock.ts`.
- SOS (2026-12-28 guides): the server opens the consultation's call and the web only joins it (`lib/sosCall.ts`, `CallRoom` with `sos`); a document is written in `components/sos/DocDesk.tsx` (sample, TH AI draft, own text, Word); `SosContact` is the call + voice note of a case. `trial: true` comes from the server and never opens a payment page. The client's SOS page has no operator form. When the advocate's side of the call ends, `sosCallOver()` opens the decision (`components/sos/SosDecision.tsx`, same `DecideForm` as the work panel) over any cabinet page; an undecided case stays in the corner card.
- The offer after login (`ConsentGate`) asks for the sign-up documents that are still missing (`lib/useOutstandingDocs.ts`), same list and reader as registration.
- MyID identity: `useAuth().identity` (from `/auth/me`, in memory only) decides everything; the badge and its private details are `components/identity/VerifiedBadge.tsx`, a verified name is `LockedName`, and an advocate's/lawyer's professional setup sits behind `components/identity/MyIdGate.tsx`. A write refused with `myid_verification_required` is said by `MyIdRequiredHost`; never retry it.
- The help number is only ever rendered by `components/support/SupportPhone.tsx` (from `/service-options`).
- Each section is also a project of its own (`apps/<name>`, generated): after adding or removing a page run `npm run apps`; see `docs/SECTION_PROJECTS.md`.
- Icons in colour tiles, portraits and rings come from `components/ui/fresh.tsx` (tones in `fresh.css`). CRM and HRM keep their own look: don't restyle them, nor a shared component in a way that changes them.
