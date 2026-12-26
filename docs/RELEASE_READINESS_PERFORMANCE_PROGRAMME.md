# FUASK Connect Release Readiness and Performance Programme

**Status:** Active planning and baseline instrumentation  
**Owner:** FUASK Connect engineering  
**Scope:** Frontend, API, database, security, hosting, operations and release validation  
**Production changes:** None authorised by this programme document

## 1. Release objective

Establish evidence that FUASK Connect can support its intended campus usage without unacceptable latency, errors, data leakage, data loss or prolonged recovery. A successful release requires verified user journeys and operational readiness, not merely a successful build.

Do not describe the platform as load-tested or production-ready until test results, environment, workload, build SHA, time window and limitations are recorded.

## 2. Current architecture facts to validate

The current backend source shows:

- Express 5 API, Mongoose/MongoDB, JWT authentication and multiple route modules.
- A global IP rate limiter of 100 requests per 15 minutes, mounted before every API route.
- Authentication-specific rate limiters in addition to the global limiter.
- JSON request body limit of 10 MB.
- MongoDB connection is established at server startup; the current connection helper does not explicitly document a tuned pool size, server-selection timeout or readiness/liveness split.
- The API process currently starts listening independently of an explicit readiness endpoint.
- Announcement reads are authenticated, sorted newest-first and limited to 30 records.
- Student-directory queries are scoped by staff role and limited to 100 records.

These are source observations, not measured bottlenecks. Confirm current deployed commit and environment configuration before drawing production conclusions.

## 3. Workstreams

| Workstream | Scope | Required evidence |
|---|---|---|
| Release coordination | Build inventory, owners, blockers, change freeze, release gates | Signed release checklist and known-issues register |
| Frontend quality | Android, web and supported device widths; navigation, session, offline and retry behavior | Device/browser matrix, crash/error logs, task completion |
| API reliability | Endpoint correctness, latency, concurrency, rate limiting, payload size | k6 results by endpoint and workload |
| Database | Query plans, indexes, connection pool, slow queries, storage headroom, backup/restore | Explain plans, DB metrics, restore drill |
| Security | Authentication, authorization, abuse controls, secrets, upload validation, privacy | Regression suite and security review |
| Operations | Health/readiness, structured logs, metrics, alerting, incident and rollback | Dashboard, alert test, recovery exercise |
| Accessibility and low bandwidth | Keyboard/screen reader basics, small screens, payload and image weight | Accessibility checks and constrained-network test |

Each workstream must record: owner, environment, commit SHA, test data, procedure, result, evidence, severity, remediation and retest status.

## 4. Traffic test safety and stages

### Stage 0 — establish a safe test environment
- Use a dedicated staging API and staging database, isolated from production data and credentials.
- Create synthetic test accounts and synthetic data only.
- Confirm hosting plan, instance limits, database limits, egress limits and rate-limit behavior.
- Confirm that test traffic cannot send real OTP, push or transactional email to students.
- Set a test window, named operator, stop conditions and monitoring coverage.
- Do not run a load test against production until the owner approves a specific window and hosting-provider constraints are understood.

### Stage 1 — smoke and baseline
- Verify health, authentication, announcements, timetable, learning materials, messaging and marketplace reads using test accounts.
- Start with a small, bounded workload.
- Capture p50/p90/p95/p99 latency, throughput, HTTP status distribution, timeouts, CPU, memory, event-loop delay, database connections, query latency and storage.
- Establish actual baseline before changing thresholds.

### Stage 2 — step load
Increase concurrency gradually (for example 5, 10, 20, 40, 60 virtual users) only after the previous step is stable and the environment owner approves the next step. Hold each step long enough to observe resource saturation and database behavior. These are proposed test steps, not a claim that the current hosting tier can support them.

### Stage 3 — stress, spike and soak
- Stress: find the first sustained degradation point; do not chase a maximum at the cost of data integrity.
- Spike: controlled sudden arrival-rate increase, only after step-load safety.
- Soak: sustained representative traffic to reveal leaks, pool exhaustion and resource drift.
- Recovery: stop traffic and verify service, queues, database and error rates return to baseline.

### Stop conditions
Immediately stop if any of the following occurs:
- Production is receiving unintended test traffic.
- Sustained 5xx/timeout increase or unexpected 429s obscure the result.
- Database connections, CPU, memory, storage or provider quotas approach the configured safety ceiling.
- Real users report degradation.
- Any duplicate, corrupted or lost write is observed.
- Monitoring is unavailable or the operator loses control of the test.

## 5. Workload model

Do not guess campus peak concurrency from total student population. Obtain an agreed estimate of active users, peak arrival rate, read/write mix, session duration and peak academic events.

Build separate workload profiles:
1. Normal weekday: dashboard, announcements, timetable and learning hub reads.
2. Peak announcement: burst of announcement and notification reads after a campus-wide notice.
3. Academic peak: timetable, course materials and examination information.
4. Messaging: authenticated conversation list and message reads; writes tested only with isolated synthetic accounts.
5. Registration/OTP: low-volume functional and abuse tests; never generate uncontrolled email/SMS.
6. Marketplace/community: browse-heavy traffic, pagination and image metadata.

Avoid unrealistic loops that call every endpoint at equal frequency. Derive request mix from observed test-team usage and product analytics, with privacy-safe aggregation.

## 6. Initial performance objectives

The following are provisional investigation thresholds, not approved service-level objectives:

- API read p95: under 1.5 seconds at the agreed normal workload.
- API read p99: under 3 seconds at the agreed normal workload.
- 5xx and timeout rate: under 1% at the agreed normal workload.
- No unexpected 429s during the agreed normal workload.
- No cross-user or cross-scope data exposure.
- No lost or duplicated successful writes.
- Recovery to baseline after traffic stops.

Set final objectives only after the team agrees the workload, hosting plan and user experience requirements. Report p50/p90/p95/p99 and status-code distribution; averages alone are insufficient.

## 7. Immediate source-level risks to investigate

| Priority | Observation | Why it matters | Required action |
|---|---|---|---|
| P0 | Global limiter is 100 requests/IP/15 minutes across all routes | Shared campus NATs, schools or a single load generator may hit the limit before the service reaches capacity | Model real client request frequency and shared-IP behavior; distinguish expected throttling from saturation; design a distributed store before horizontal scaling |
| P1 | JSON body limit is 10 MB | Large bodies increase memory pressure; uploads should use dedicated upload paths and limits | Inventory JSON payload sizes and tighten per-route limits where safe |
| P1 | No explicit readiness/liveness split is visible in server entry point | Deployments and orchestrators need to know whether the process can serve traffic and whether DB is ready | Add separate health and readiness checks with safe dependency status |
| P1 | MongoDB connection pool and timeout policy are not explicit in the connection helper | Pool exhaustion and slow server selection can amplify latency under load | Inspect Atlas tier and driver defaults; set measured, plan-compatible pool and timeout options |
| P1 | Announcement fan-out PR #25 documents synchronous per-student batch writes | Large audience publication may create request latency and partial delivery | Keep out of release until durable background delivery, retries and operational visibility are reviewed |
| P2 | Directory search uses case-insensitive regex across several fields | Search may become expensive without suitable indexes and bounded query plans | Inspect indexes and explain plans using representative synthetic data |
| P2 | No backend observability baseline is established in this source review | Failures cannot be diagnosed from latency alone | Add request IDs, structured logs, endpoint metrics and DB telemetry without logging secrets or personal data |

Do not change rate limits, database settings, indexes or fan-out behavior solely from these observations. Measure and test the proposed changes first.

## 8. Release gates

A release candidate is blocked until:
- All critical and high-severity security findings are resolved or formally accepted by the owner.
- All core student journeys pass on supported Android and web targets.
- Backend and frontend CI pass on the exact release candidate SHAs.
- No known P0/P1 data-integrity or authorization defect remains.
- Staging baseline, step-load and recovery tests have recorded evidence.
- Database backup and restore are verified for the actual hosting plan.
- Rate limits and shared-IP behavior are documented and tested.
- Monitoring, incident contact, rollback artifact and rollback procedure are ready.
- Feature dependencies between frontend and backend PRs are released in a compatible order.
- Known limitations and unsupported workflows are visible to testers.

## 9. Test result record

For every run record:
- Run ID and UTC start/end time.
- Environment and exact base URL (never credentials).
- Frontend and backend commit SHAs.
- Test script version and workload profile.
- Virtual users / arrival rate / duration.
- Test account and data fixture identifiers (no personal data).
- p50/p90/p95/p99, throughput, status-code counts, timeouts.
- API instance CPU/memory/restarts and event-loop delay.
- MongoDB connections, operation latency, slow queries and storage.
- Provider quotas, throttling and email/push side effects.
- Findings, decision, owner and retest link.

## 10. Render infrastructure audit (read-only, 2026-12-26)

The connected Render workspace currently lists two separate free web services connected to the same backend repository and `main` branch. Both are configured for one instance in Virginia with automatic deploys:

| Service | Render URL | Latest observed deployment/log state |
|---|---|---|
| `fuask-connect-backend` (`srv-d9ee5d3rjlhs73c8t0kg`) | `https://fuask-connect-backend.onrender.com` | Deployment of backend commit `3b56785e2459e00ea3bb1084904e70a7a056ab86` is live. Logs on 2026-12-26 show Firebase Admin initialised and MongoDB connected. |
| `fuask-connect-backend-1` (`srv-dc93b37avr4c73bu3lcg`) | `https://fuask-connect-backend-1.onrender.com` | Latest deployment update recorded as failed. Logs on 2026-12-24 show MongoDB authentication failure (`bad auth`) followed by repeated process restarts. |

The second service's environment-variable *names* did not include `FIREBASE_SERVICE_ACCOUNT`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `ALLOWED_ORIGINS` or Cloudinary/Resend configuration at audit time; its `MONGODB_URI` key was present but its connection failed authentication. No secret values were read. The first service had the Firebase, JWT, MongoDB, allowed-origin and provider variable names, and its latest logs showed successful Firebase and MongoDB initialisation.

**Required resolution:** confirm which Render service owns the production custom domain and is the intended release target; confirm whether the second service is obsolete, staging, or intentionally retained. Do not delete, suspend, reconfigure or redeploy either service until that ownership and domain mapping are verified.

Render metrics returned no HTTP request-count or latency series for either service in the inspected query. Only a very small CPU/memory sample was returned for the live service, which is not sufficient to establish capacity or performance. Obtain an observability source that records request volume and latency before any capacity claim.

This audit was read-only. No service settings, environment values, deployments or data were changed.

## 11. Current status

- Release readiness programme created on an isolated branch.
- A guarded, low-volume k6 baseline script is provided separately.
- No load has been generated by this programme.
- No production code, production data, hosting configuration or deployment has been changed.
- Staging URL, staging database, approved workload and test window are not yet established.
