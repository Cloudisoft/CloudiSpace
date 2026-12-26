# Set up CloudiSpace

## 1. Database

Create a Supabase project, then apply every file in `supabase/migrations` in order:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

In **Authentication > URL configuration**, set the site URL to the address of the frontend and add `<frontend>/reset-password` to the redirect URLs.

## 2. Backend

Copy `apps/backend/.env.example` to `apps/backend/.env`. These are needed to start:

| Variable | Where it comes from |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase, Project settings > API |
| `FRONTEND_URL` | Address of the frontend |
| `BACKEND_PUBLIC_URL` | Public address of the backend. Call results arrive there. |
| `CREDENTIAL_ENCRYPTION_KEY` | A random key of your own. It encrypts the provider keys saved in the app; if you lose it, they must be entered again. |

The service role key bypasses all access rules. It belongs on the backend only, never in the frontend and never in Git.

These switch features on:

| Variable | Feature |
| --- | --- |
| `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` | Cloudi. Also add a model with its prices under **AI agents > Models and budget**. |
| Vapi key (in the app, or `VAPI_API_KEY`) | AI calls outside India |
| Plivo (in the app, or `PLIVO_AUTH_ID` and `PLIVO_AUTH_TOKEN`) and `apps/pipecat-service` | AI calls in India, see [INDIA_CALLING.md](INDIA_CALLING.md) |
| `APPLY_LINK_URL`, `APPLY_EMAIL_FROM` | The apply-link email. Off until both are set. |
| `TRUSTED_PROXY_HOPS` | Set it to the number of proxies in front of the backend, so rate limits see the real visitor. |

## 3. Frontend

`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_BASE_URL` (`https://<backend>/api/v1`). They are built into the page, so rebuild after a change.

## 4. First steps in the app

1. Sign up. The first account of an organization is its global admin.
2. Under **User accounts**, invite people. Under **HR**, add them as employees with the same email: the two are linked by themselves.
3. Under **User accounts**, choose each person's role. HR and Marketing see their own area only.
4. To let someone work on a client outside their own work, use **Client access** in User accounts, or **Who else has access** on the client.
5. Set who reports to whom. Managers see the work of the people under them.
6. Under **Finance > Revenue targets**, set this month's target.
7. Under **CRM > Forms and plans**, make a follow-up plan and a web form, and put the form's link or code on your website. Bring in existing leads with **CRM > Import**.
8. Add your email account under **Messaging**, so people can email leads.
9. For AI calls, add a phone number and an active voice agent, then use **Call with AI** on a lead.
