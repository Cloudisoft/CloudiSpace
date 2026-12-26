# How CloudiSpace is built

```
Browser (React)  ->  Backend (Fastify)  ->  Supabase (Postgres, auth, storage)
                        |-> AI provider (Cloudi)
                        |-> Vapi (calls outside India)
                        |-> pipecat-service + Plivo (calls in India)
```

| Path | What it holds |
| --- | --- |
| `apps/frontend` | The app. Business pages in `pages/business`, Cloudi in `pages/cloudi`. |
| `apps/backend` | API. `routes/business.ts` for CRM, HR, projects and finance; `cloudi/` for the AI; `services/` for the dialer. |
| `apps/pipecat-service` | Self-hosted voice engine (Python). |
| `packages/shared` | Types and lists of stages used on both sides. |
| `supabase/migrations` | The whole schema, in order. |

## Who may see what

Each customer is an organization, and every row belongs to one. Business data is read and written **as the signed-in person** (`lib/userDb.ts`), so Postgres row level security decides, even if a check in the backend were forgotten. The menu only hides what would be empty.

Rights are `<module>.view` (own), `.view_team` (people they manage) and `.view_all`.

| Role | Gets |
| --- | --- |
| Global admin (`SUPER_ADMIN`) | Everything |
| Admin | Everything except salaries, payroll and giving access to single clients |
| Manager | The work of their team. No salaries, finance or private documents. |
| Employee (`AGENT`) | Own work, own HR record |

Nobody can hand out a right they don't have; a database trigger enforces it.

### Access to a single client

On top of the role, the global admin can give one person access to one client (`client_access`, right `crm.share`):

| Level | Opens |
| --- | --- |
| View | The client, its leads, projects and tasks |
| Edit | Also changing them, as far as the role allows |
| Full | Also the client's invoices and payments, read only |

It ends the moment it is removed, and every change is in the audit log. The role still sets the limits: an employee with Edit can change the client, but not manage its projects.

## Rules kept in the database

Stage changes and their timeline, required reasons, overlapping leave, open checklists and dependencies, payment limits and payroll steps are triggers. They hold for the app, the AI and direct access alike. `reject('...')` raises a message the person sees.

Money is kept per currency and never added across. Pipeline, booked, invoiced and collected are separate figures.

## Cloudi

An agent is a stored configuration with versions: instructions, tools, model, autonomy and limits for cost, steps and time. Changing one adds a version; going back is choosing an older one.

- Tools are typed functions that run with the rights of the person asking. There is no free database query.
- Autonomy: 0 and 1 read, 2 adds drafts, 3 adds actions that wait for approval, 4 lets low-risk actions run alone.
- An approved action runs once, with the rights of the person who approved it.
- Every step, its cost and its result is stored. A monthly budget stops all runs when it is used up.
- Nothing is sent or published by an agent.
