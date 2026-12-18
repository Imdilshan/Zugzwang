# Engineering rules

## Stack and boundaries

Use the [architecture stack](Architecture.md) exclusively. Fastify and passport-jwt are optional. Avoid alternate ORMs, Redis clients, queues, validators, rating libraries and UI frameworks. Ask before adding any dependency or changing the stack.

Use strict TypeScript, descriptive names, lean relational models and small feature modules. Comments explain unusual constraints. Validate HTTP, socket, job and provider inputs with bounded Zod schemas at entry. Keep authorization and business invariants in services. Pass time and data explicitly to framework-free scoring and rating functions. Use functional React, feature slices and [design tokens](design.md).

## Errors

Throw typed domain errors. One global exception filter maps errors to HTTP and preserves known statuses. Use the same fields in socket acknowledgments. Example response follows.

```json
{"status":409,"code":"REPORT_EXPIRED","message":"This report has expired.","requestId":"req-42"}
```

Use 400 for invalid input, 401 for invalid credentials, 403 for denied access, 404 for missing resources, 409 for state conflicts and 429 for throttling. Return a safe 500 for unexpected faults. Catch only to recover, translate a known failure or add context and rethrow. Never swallow errors or blanket-rewrite status codes.

## Security and integrity

- Load and validate configuration before creating clients. Only the config module reads `process.env`. Name time units explicitly and verify throttle expiry against a clock.
- Default to protected routes. Check role, resource ownership, membership and active session server-side. Verify JWT algorithm, signature, issuer, audience and expiry. Rotate refresh credentials atomically, revoke on reuse and protect cookie flows against CSRF.
- Restrict origins, enforce TLS in production, bound payloads and pagination, and parameterize SQL. Keep credentials and evidence private. Verify provider identity and reject replayed deliveries.
- Commit domain data and outbox together. Derive rankings from verified history. Never use Redis KEYS or blindly replace a best score with the last submission. Enforce public visibility before serialization.
- Log request ID, route template, status and latency through Pino. Omit bodies and raw URLs. Redact passwords, tokens, cookies and authorization headers, including nested errors. Audit privileged actions by actor, target, time and outcome. Keep personal identifiers out of metric labels.

## Boundaries for AI

Read memory and the active phase first. Restate each phase and wait for confirmation. Modify only task files, avoid unrelated refactors, never touch .env or secrets, and ask before dependency or stack changes. Verify unknown rules with primary sources or ask. Show each changed path and full file inline. Update [memory](memory.md) after every task before replying.
