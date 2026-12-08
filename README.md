# YYH Archive

Use Node.js 24.22.3 and pnpm 10.31.0.

Copy `.env.example` to `.env` and supply distinct random values for
`PAYLOAD_SECRET` and `PREVIEW_SECRET`, each at least 32 characters long.
Then install dependencies and apply the SQLite migrations.

```sh
pnpm install --frozen-lockfile
mkdir -p data/media
pnpm payload migrate
```

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in your local environment, then run
`pnpm create:admin`. Start the app with `pnpm dev` and sign in at
`http://localhost:3000/admin`.

```sh
pnpm exec playwright install chromium --only-shell
pnpm test:unit
pnpm test:int
pnpm test:e2e:admin
```
