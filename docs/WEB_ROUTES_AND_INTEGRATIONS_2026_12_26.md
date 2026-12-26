# Web pages and integrations, 26 December 2026

For section 14.1 of the web implementation guide of 21 December 2026: which
pages exist for whom, and which server connections have only been checked
against a stand-in.

## Integrations

The browser tests (tests/e2e) never talk to the real server. Each one answers
the page's requests itself, with data shaped like the backend code
(tests/e2e/mock.ts). A passing test shows that the page behaves correctly for
that answer, not that the live service gives it.

### Checked against the live server

Only addresses that need no account:

- the list of payment providers (GET /payments/providers)
- the check of a referral code (GET /referrals/{code}/validate)
- the list of regions (GET /regions)
- the service categories and their services
- the list of tariff plans

### Checked only with stand-in answers

- **Payments.** Opening Click and ATMOS, returning from them, renewing an
  expired payment, late confirmation, extra payments on an order.
- **Refunds.** The operator's list and the three decisions.
- **SOS.** Calling an operator, urgent documents, consultation and visits, the
  offer to an advocate, refusals and a price that changes during checkout.
- **Duty and practice areas.** Saving, a conflict between two windows, the
  staff review.
- **Remote help.** One-time and session consent, refusal, withdrawal.
- **Reports.** Figures, comparisons, the Excel file, personal cards, saved
  reports, requests to the developer.
- **Expenses and internal documents.** Payments, versions, conflicts,
  approval, document routing.
- **Legal AI agent.** Chat, memory, approvals, tasks, usage. The voice line is
  a stand-in socket.
- **Calls and chats.** Voice message transcripts, call recordings, SOS minutes.
- **CRM and telephony.** Leads, customers, automation, the desk phone.
- **Live updates.** Events of the user's socket, sent by the test itself.
- **MyID, Telegram and app store reports.** The page side only. Store
  downloads and removals have no source yet, and the reports say so.

### What a live check needs

A test server apart from real payments, and people of each role signing in
with their own accounts and codes. Payments, refunds and telephony should be
tried there first.

## Pages

The list is generated: `node scripts/web-routes.mjs`. A page being listed does
not mean everyone in that group sees it; the menu and the server both check
permissions.

## Departments: an address each

`lib/spaces.ts` is the one list. The page files stay in `app/[locale]/admin` and
`app/[locale]/internal`; `middleware.ts` draws them at the department's address
and sends the old address there, `i18n/navigation.ts` writes the links.

- Administration: `/admin`
- CRM (operators, sales): `/crm`, with `/crm/call-center`, `/crm/meetings`, `/crm/call-analytics`, `/crm/b2b`, `/crm/reports`
- Marketing: `/marketing`, with `/marketing/ads`, `/marketing/promotions`, `/marketing/reports`
- HRM: `/hrm`, with `/hrm/reports`
- In-house legal: `/legal-team`, with `/legal-team/reports` (`/legal` is the public legal texts)
- Developers: `/developer` (requests for figures), `/developer/ai-rules`
- Professionals: `/pro` opens the cabinet of the role; clients: `/portal/client`

Hosts. Without settings every department is a path of the one site. Once a
domain is connected, `NEXT_PUBLIC_SPACE_HOSTS` gives a department its host
(both variables are read at build time, so a new deployment is needed):

    NEXT_PUBLIC_SITE_URL=https://www.tezkorhimoya.uz
    NEXT_PUBLIC_SPACE_HOSTS=admin=admin.tezkorhimoya.uz,crm=crm.tezkorhimoya.uz,marketing=marketing.tezkorhimoya.uz,hrm=hrm.tezkorhimoya.uz,legal=legal.tezkorhimoya.uz,developer=developer.tezkorhimoya.uz

The host's root opens the department, the paths stay the same, and an address of
another department moves to its host. A space left out stays on the main site.
The session is kept per host, so each department has its own sign-in. `pro` and
`web` are ready too; before giving them hosts, the MyID callback and the payment
return addresses must be allowed for those hosts on the backend.

<!-- routes:start -->
Pages: 271. Every address also starts with its language: /uz, /ru or /en.

### Administrators and staff (87)

- `/admin`
- `/admin/ads` → shown at `/marketing/ads`
- `/admin/ai-reglaments`
- `/admin/approvals`
- `/admin/audit-trail`
- `/admin/b2b` → shown at `/crm/b2b`
- `/admin/bootstrap`
- `/admin/call-analytics` → shown at `/crm/call-analytics`
- `/admin/call-center` → shown at `/crm/call-center`
- `/admin/call-center/experience/[id]` → shown at `/crm/call-center/experience/[id]`
- `/admin/call-center/sos` → shown at `/crm/call-center/sos`
- `/admin/call-center/support` → shown at `/crm/call-center/support`
- `/admin/call-center/support/[ticketId]` → shown at `/crm/call-center/support/[ticketId]`
- `/admin/ceo`
- `/admin/ceo/agent`
- `/admin/ceo/platform`
- `/admin/crm` → shown at `/crm`
- `/admin/crm/analytics` → shown at `/crm/analytics`
- `/admin/crm/automation` → shown at `/crm/automation`
- `/admin/crm/automation/drafts` → shown at `/crm/automation/drafts`
- `/admin/crm/automation/runs` → shown at `/crm/automation/runs`
- `/admin/crm/calls` → shown at `/crm/calls`
- `/admin/crm/customers` → shown at `/crm/customers`
- `/admin/crm/customers/[id]` → shown at `/crm/customers/[id]`
- `/admin/crm/exports` → shown at `/crm/exports`
- `/admin/crm/kanban` → shown at `/crm/kanban`
- `/admin/crm/leads` → shown at `/crm/leads`
- `/admin/crm/leads/[id]` → shown at `/crm/leads/[id]`
- `/admin/crm/live` → shown at `/crm/live`
- `/admin/crm/me` → shown at `/crm/me`
- `/admin/crm/operators` → shown at `/crm/operators`
- `/admin/crm/scripts` → shown at `/crm/scripts`
- `/admin/crm/sms` → shown at `/crm/sms`
- `/admin/crm/templates` → shown at `/crm/templates`
- `/admin/dashboard`
- `/admin/document-routing`
- `/admin/document-settings`
- `/admin/document-templates/[id]/editor`
- `/admin/expenses`
- `/admin/help`
- `/admin/integrations`
- `/admin/internal-documents` → shown at `/legal-team`
- `/admin/leads`
- `/admin/legal`
- `/admin/legal-aid`
- `/admin/live-office`
- `/admin/marketing-inbox` → shown at `/marketing`
- `/admin/marketplace`
- `/admin/meetings` → shown at `/crm/meetings`
- `/admin/mobile-testing`
- `/admin/mobile-testing/devices/[id]`
- `/admin/mobile-testing/releases`
- `/admin/mobile-testing/reports`
- `/admin/monitoring`
- `/admin/notifications`
- `/admin/otp-delivery`
- `/admin/payments`
- `/admin/payouts`
- `/admin/pipeline` (sends on to another page)
- `/admin/plans` (sends on to another page)
- `/admin/policies`
- `/admin/practice-reviews`
- `/admin/profile`
- `/admin/promotions` → shown at `/marketing/promotions`
- `/admin/register-requests`
- `/admin/remote-assistance`
- `/admin/reports`
- `/admin/retention`
- `/admin/reviews`
- `/admin/roles`
- `/admin/services`
- `/admin/sos-settings`
- `/admin/studio`
- `/admin/studio/ai`
- `/admin/studio/approvals`
- `/admin/studio/c/[code]` (sends on to another page)
- `/admin/studio/create`
- `/admin/studio/create/[id]`
- `/admin/studio/g/[key]`
- `/admin/studio/kit`
- `/admin/studio/monitoring`
- `/admin/studio/o/[id]`
- `/admin/studio/settings`
- `/admin/tariffs`
- `/admin/team-tasks`
- `/admin/templates`
- `/admin/test-otps`

### Staff HRM (37)

- `/internal` → shown at `/hrm`
- `/internal/analytics` → shown at `/hrm/analytics`
- `/internal/department` → shown at `/hrm/department`
- `/internal/documents` → shown at `/hrm/documents`
- `/internal/employees` → shown at `/hrm/employees`
- `/internal/employees/[id]` → shown at `/hrm/employees/[id]`
- `/internal/execution` → shown at `/hrm/execution`
- `/internal/feedback` → shown at `/hrm/feedback`
- `/internal/hr` → shown at `/hrm/hr` (sends on to another page)
- `/internal/hrm` → shown at `/hrm/hrm`
- `/internal/hrm/[domain]` → shown at `/hrm/hrm/[domain]`
- `/internal/it` → shown at `/hrm/it`
- `/internal/kpi` → shown at `/hrm/kpi`
- `/internal/learning` → shown at `/hrm/learning`
- `/internal/leave` → shown at `/hrm/leave`
- `/internal/live-office` → shown at `/hrm/live-office`
- `/internal/me` → shown at `/hrm/me`
- `/internal/me/approvals` → shown at `/hrm/me/approvals`
- `/internal/me/attendance` → shown at `/hrm/me/attendance`
- `/internal/me/messages` → shown at `/hrm/me/messages`
- `/internal/me/notifications` → shown at `/hrm/me/notifications`
- `/internal/me/payslips` → shown at `/hrm/me/payslips`
- `/internal/me/records` → shown at `/hrm/me/records`
- `/internal/me/tasks` → shown at `/hrm/me/tasks`
- `/internal/movements` → shown at `/hrm/movements`
- `/internal/offboarding` → shown at `/hrm/offboarding`
- `/internal/onboarding` → shown at `/hrm/onboarding`
- `/internal/org` → shown at `/hrm/org`
- `/internal/payroll` → shown at `/hrm/payroll`
- `/internal/policies` → shown at `/hrm/policies`
- `/internal/recruiting` → shown at `/hrm/recruiting`
- `/internal/schedules` → shown at `/hrm/schedules`
- `/internal/sections` → shown at `/hrm/sections`
- `/internal/skills` → shown at `/hrm/skills`
- `/internal/time` → shown at `/hrm/time`
- `/internal/today` → shown at `/hrm/today`
- `/internal/travel` → shown at `/hrm/travel`

### Client cabinet (39)

- `/portal/client`
- `/portal/client/academy`
- `/portal/client/ai`
- `/portal/client/ai-help`
- `/portal/client/cases`
- `/portal/client/complaints`
- `/portal/client/doc-analysis`
- `/portal/client/documents`
- `/portal/client/feedback`
- `/portal/client/gifts`
- `/portal/client/intake`
- `/portal/client/lawyers`
- `/portal/client/lawyers/[id]`
- `/portal/client/marketplace`
- `/portal/client/marketplace-orders`
- `/portal/client/marketplace-orders/[id]`
- `/portal/client/matches`
- `/portal/client/messages`
- `/portal/client/notifications`
- `/portal/client/packages`
- `/portal/client/payments`
- `/portal/client/profile`
- `/portal/client/referrals`
- `/portal/client/reviews`
- `/portal/client/services`
- `/portal/client/services/document/[serviceId]`
- `/portal/client/services/document/[serviceId]/view`
- `/portal/client/services/template/[templateId]`
- `/portal/client/sos`
- `/portal/client/sos/[id]`
- `/portal/client/subscription`
- `/portal/client/subscriptions`
- `/portal/client/support`
- `/portal/client/support/[ticketId]`
- `/portal/client/team-tasks`
- `/portal/client/urgent`
- `/portal/client/urgent-advokat`
- `/portal/client/warranty`
- `/portal/client/works`

### Advocate cabinet (33)

- `/portal/advocate`
- `/portal/advocate/agent`
- `/portal/advocate/assistant`
- `/portal/advocate/calendar`
- `/portal/advocate/cases`
- `/portal/advocate/clients`
- `/portal/advocate/document-requests`
- `/portal/advocate/document-requests/[recordId]/editor`
- `/portal/advocate/feedback`
- `/portal/advocate/files`
- `/portal/advocate/lawyer-ai`
- `/portal/advocate/marketplace-orders`
- `/portal/advocate/marketplace-orders/[id]`
- `/portal/advocate/meetings`
- `/portal/advocate/messages`
- `/portal/advocate/notifications`
- `/portal/advocate/opportunities`
- `/portal/advocate/organization`
- `/portal/advocate/organization/[orgId]`
- `/portal/advocate/organization/[orgId]/members/[memberId]`
- `/portal/advocate/organization/[orgId]/members/[memberId]/services`
- `/portal/advocate/organization/[orgId]/members/[memberId]/workload`
- `/portal/advocate/organization/[orgId]/workload`
- `/portal/advocate/profile`
- `/portal/advocate/promotion`
- `/portal/advocate/referrals`
- `/portal/advocate/services`
- `/portal/advocate/subscription`
- `/portal/advocate/support`
- `/portal/advocate/support/[ticketId]`
- `/portal/advocate/tasks`
- `/portal/advocate/team-tasks`
- `/portal/advocate/urgent`

### Lawyer cabinet (29)

- `/portal/lawyer`
- `/portal/lawyer/agent`
- `/portal/lawyer/ai`
- `/portal/lawyer/assistant`
- `/portal/lawyer/calendar`
- `/portal/lawyer/cases`
- `/portal/lawyer/chat`
- `/portal/lawyer/clients`
- `/portal/lawyer/document-requests`
- `/portal/lawyer/document-requests/[recordId]/editor`
- `/portal/lawyer/documents`
- `/portal/lawyer/feedback`
- `/portal/lawyer/files`
- `/portal/lawyer/lawyer-ai`
- `/portal/lawyer/marketplace`
- `/portal/lawyer/marketplace-orders`
- `/portal/lawyer/marketplace-orders/[id]`
- `/portal/lawyer/meetings`
- `/portal/lawyer/notifications`
- `/portal/lawyer/profile`
- `/portal/lawyer/promotion`
- `/portal/lawyer/referrals`
- `/portal/lawyer/services`
- `/portal/lawyer/subscription`
- `/portal/lawyer/support`
- `/portal/lawyer/support/[ticketId]`
- `/portal/lawyer/tasks`
- `/portal/lawyer/team-tasks`
- `/portal/lawyer/urgent`

### Law organization (5)

- `/portal/organization`
- `/portal/organization/[orgId]/dashboard`
- `/portal/organization/[orgId]/members/[memberId]/services`
- `/portal/organization/[orgId]/workload`
- `/portal/organization/members/[memberId]/services`

### Other cabinet pages (12)

- `/portal`
- `/portal/admin`
- `/portal/advokat`
- `/portal/call-center`
- `/portal/call-center/leads`
- `/portal/call-center/support`
- `/portal/call-center/support/[ticketId]`
- `/portal/callcenter`
- `/portal/callcenter/leads`
- `/portal/chat/[roomId]`
- `/portal/yurist`
- `/workspace/pro/agent`

### Sign-in and registration (3)

- `/login`
- `/register`
- `/reset-password`

### Public pages (26)

- `/`
- `/academy`
- `/account/deletion`
- `/ai`
- `/app`
- `/business`
- `/chat`
- `/contact`
- `/faq`
- `/for-lawyers`
- `/gift/[code]`
- `/identity/myid`
- `/lawyers`
- `/lawyers/[id]`
- `/legal`
- `/legal-aid`
- `/legal/[slug]`
- `/legal/account-deletion`
- `/legal/licenses`
- `/marketplace-preview`
- `/pro`
- `/services`
- `/subscription`
- `/support`
- `/tasks`
- `/warranty`
<!-- routes:end -->
