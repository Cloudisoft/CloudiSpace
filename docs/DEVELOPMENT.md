# Develop and test

Node 22, pnpm 10.

```bash
pnpm install
pnpm --filter @cloudios/shared build
pnpm dev
```

| Check | Command |
| --- | --- |
| Types | `pnpm typecheck` |
| Lint | `pnpm lint` |
| Unit tests | `pnpm --filter @cloudios/backend test` |
| Build | `pnpm build` |

The packages are still named `@cloudios/*`. That name is internal and never shown.

## Tests against a real database

Access rules live in Postgres, so mocks can't prove them. `apps/backend/scripts/local-supabase.mjs` stands in for a Supabase project: real Postgres and [PostgREST](https://github.com/PostgREST/postgrest/releases), with a minimal copy of the sign-in and storage APIs. Never put real data in it.

You need a Postgres 16 server with the `vector` extension, and the PostgREST binary. From `apps/backend`:

```bash
TEST_DB_ADMIN_URL=postgresql://postgres@localhost:5432/postgres scripts/test-db.sh cloudios_test
```

```bash
DB_URL=postgresql://postgres@localhost:5432/cloudios_test POSTGREST_BIN=/path/to/postgrest node scripts/local-supabase.mjs
```

It prints three `SUPABASE_...` variables. With those set:

```bash
E2E=1 NODE_ENV=test npx vitest run src/e2e
```

Without `E2E=1` these tests are skipped.
