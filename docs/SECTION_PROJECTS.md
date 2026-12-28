# Section projects

One repository, six sites. The main site (repository root) holds every page.
Each section can also be deployed alone on a domain of its own:

| Project | Carries | Opens at |
| --- | --- | --- |
| `apps/admin` | administration, legal department, developer | `/admin` |
| `apps/crm` | CRM, call center | `/crm` |
| `apps/hrm` | HRM | `/hrm` |
| `apps/marketing` | marketing | `/marketing` |
| `apps/pro` | advocates, lawyers, organizations | `/pro` |

`lib/spaces.ts` (`APPS`) says which pages a project carries. The files in
`apps/<name>` are written by `scripts/gen-apps.mjs` and only point at the pages
in `app/`, so code is never copied. After adding or removing a page run
`npm run apps`; `node scripts/gen-apps.mjs --check` fails when they are stale.

## Working on one

```
cd apps/crm && npm run dev        # or npm run build && npm start
APP=crm npm run e2e:app           # browser test of that project alone
```

## Connecting a domain

One Vercel project per section, from this repository:

1. Root Directory `apps/<name>`, with "Include files outside the root
   directory" on. `vercel.json` there already holds the commands.
2. Environment: `BACKEND_ORIGIN` and the other values of the main project,
   plus these two, the same in every project **and in the main one**:
   - `NEXT_PUBLIC_SITE_URL=https://www.tezkorhimoya.uz`
   - `NEXT_PUBLIC_SPACE_HOSTS=admin=<domain>,legal=<admin domain>,developer=<admin domain>,crm=<domain>,hrm=<domain>,marketing=<domain>,pro=<domain>`

   `pro` also needs `MYID_WEB_PROXY_HMAC_KEY`.
3. Add the domain to the project, then redeploy the main site.

Until `NEXT_PUBLIC_SPACE_HOSTS` is set, the main site keeps every section where
it is now. List only domains that already answer: links go there at once.

## What to know

- Sign-in is per domain: a session on one does not open another.
- A person without rights in a section sees the no-access page there.
- An address of another section leads to that section's domain.
- `apps/pro` needs the backend to allow its domain for payment returns
  (`payment_return_url_allowed_prefixes`, `atmos_return_url`) and MyID
  (`myid_redirect_uri`). Both name only tezkorhimoya.uz today.
