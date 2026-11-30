# LearnHere Phase 1 Server (Local)

Zero-dependency Node.js 24 server (`node:sqlite`, `crypto`, `http`, `fetch`) providing:
- Learner accounts (sign up, sign in, sign out, password reset) with salted `scrypt` hashes and `HttpOnly` session cookies
- My Courses portal & server-side lesson progress
- Stripe Checkout in CAD (`CA$189` retail) + verified HMAC-SHA256 Stripe webhook handler + local test-mode simulator (`LEARNHERE_DEV_MODE=1` when `STRIPE_SECRET_KEY` is unset)
- Server-side final exam grading (answer keys never sent to browser) + real persisted, HMAC-signed verifiable certificates (`LH-2026-XXXXXX`)

## Local Run (QA / Dev Test Mode)

```bash
LEARNHERE_DEV_MODE=1 PORT=4173 node learnhere-server/server.mjs
```

Then open `http://127.0.0.1:4173/`.

## Production Configuration (when Matthew approves Stripe & hosting)

Copy `learnhere-server/.env.example` to `.env` (never commit `.env`), set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `LEARNHERE_SESSION_SECRET`, `LEARNHERE_BASE_URL=https://learnhere.ca`, and `LEARNHERE_DEV_MODE=0`.

## Tests

```bash
node learnhere-server/test.mjs
```
