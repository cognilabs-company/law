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

<!-- routes:start -->
Pages: 270. Every address also starts with its language: /uz, /ru or /en.

### Administrators and staff (87)

- `/admin`
- `/admin/ads`
- `/admin/ai-reglaments`
- `/admin/approvals`
- `/admin/audit-trail`
- `/admin/b2b`
- `/admin/bootstrap`
- `/admin/call-analytics`
- `/admin/call-center`
- `/admin/call-center/experience/[id]`
- `/admin/call-center/sos`
- `/admin/call-center/support`
- `/admin/call-center/support/[ticketId]`
- `/admin/ceo`
- `/admin/ceo/agent`
- `/admin/ceo/platform`
- `/admin/crm`
- `/admin/crm/analytics`
- `/admin/crm/automation`
- `/admin/crm/automation/drafts`
- `/admin/crm/automation/runs`
- `/admin/crm/calls`
- `/admin/crm/customers`
- `/admin/crm/customers/[id]`
- `/admin/crm/exports`
- `/admin/crm/kanban`
- `/admin/crm/leads`
- `/admin/crm/leads/[id]`
- `/admin/crm/live`
- `/admin/crm/me`
- `/admin/crm/operators`
- `/admin/crm/scripts`
- `/admin/crm/sms`
- `/admin/crm/templates`
- `/admin/dashboard`
- `/admin/document-routing`
- `/admin/document-settings`
- `/admin/document-templates/[id]/editor`
- `/admin/expenses`
- `/admin/help`
- `/admin/integrations`
- `/admin/internal-documents`
- `/admin/leads`
- `/admin/legal`
- `/admin/legal-aid`
- `/admin/live-office`
- `/admin/marketing-inbox`
- `/admin/marketplace`
- `/admin/meetings`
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
- `/admin/promotions`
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

- `/internal`
- `/internal/analytics`
- `/internal/department`
- `/internal/documents`
- `/internal/employees`
- `/internal/employees/[id]`
- `/internal/execution`
- `/internal/feedback`
- `/internal/hr` (sends on to another page)
- `/internal/hrm`
- `/internal/hrm/[domain]`
- `/internal/it`
- `/internal/kpi`
- `/internal/learning`
- `/internal/leave`
- `/internal/live-office`
- `/internal/me`
- `/internal/me/approvals`
- `/internal/me/attendance`
- `/internal/me/messages`
- `/internal/me/notifications`
- `/internal/me/payslips`
- `/internal/me/records`
- `/internal/me/tasks`
- `/internal/movements`
- `/internal/offboarding`
- `/internal/onboarding`
- `/internal/org`
- `/internal/payroll`
- `/internal/policies`
- `/internal/recruiting`
- `/internal/schedules`
- `/internal/sections`
- `/internal/skills`
- `/internal/time`
- `/internal/today`
- `/internal/travel`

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

### Public pages (25)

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
- `/services`
- `/subscription`
- `/support`
- `/tasks`
- `/warranty`
<!-- routes:end -->
