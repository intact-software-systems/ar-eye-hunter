# Rallar Documentation

Start with the product, then the architecture, then the guide for the job.
Package and app notes stay next to the code they describe. This index links to
them. It does not copy them.

Historical implementation plans are not product documentation.
[plans/README.md](../plans/README.md) says where a written plan belongs. ALM's
delivery roadmap, `playground/alm/alm-improvement-plan.md`, records Releases 1
to 16 as delivered and holds the decision record, which later work still
extends. The ALM design that continues is the publication QoS and pub/sub
addendum, `playground/alm/alm-publication-qos-addendum.md`, and the product
contract is `playground/alm/alm-complete-product-description.md`. Those three
are temporary until ALM is feature complete. What an application and an
operator rely on is in the four ALM documents below: the guide, the limits
page, the operations runbook and the upgrade rule.

## Product

- [Rallar](./product.md) — what the platform is, what each subproduct owns, and
  which kinds of multiplayer it fits.
- [Architecture](./architecture.md) — choices in the current tree, and the
  alternatives those choices refuse.
- [Convergent State And RTC Topology](./rallar-convergent-state-and-rtc-topology.md)
  — durable causal revisions, optimistic snapshot reads, and cross-server
  topology delivery.
- [Group Formation Architecture](./rallar-group-formation-architecture.md) —
  lifecycle policy, admission, activation, and the recipes that pin each
  behavior.
- [Group Lifecycle Cutover Runbook](./rallar-group-lifecycle-cutover-runbook.md)
  — stop, drain, reset, deploy, and rollback for the formation cutover.

## Use

- [Quickstart And Recipes](./rallar-quickstart-and-recipes.md)
- [API Reference](./rallar-api-reference.md)
- [Examples](../examples/README.md)
- [ALM Developer Guide](./rallar-alm-guide.md) — what an application can rely
  on in each ALM 1.0 mode, at-least-once delivery, and the preview capabilities.
- [ALM Limits](./rallar-alm-limits.md) — every stated ALM limit with its
  source, its state, and what removes it.
- [CRDT Guide](./rallar-crdt-guide.md)
- [CRDT Production Hardening Runbook](./rallar-crdt-production-hardening-runbook.md)
- [Motion Guide](./rallar-motion-guide.md)
- [Game Guide](./rallar-game-guide.md)
- [RallarAI Recipes](./rallar-ai-recipes.md)
- [RallarAI Governance And Evaluation](./rallar-ai-governance-and-evaluation.md)
- [Rallar AI Skill Guide](./rallar-ai-skill.md) — operating notes for a coding
  agent that implements Rallar usage. It is not about RallarAI.
- [Rallar AI Prompting Guide](./rallar-ai-prompting-guide.md) — prompts for
  asking a coding agent to build with Rallar.

## Operate

- [Server handbook](./server-handbook.md): something is wrong on the live servers, what now? One page, also for a phone.
- [Production Deployment And Branch Controls](./production-deployment.md)
- [Database Backup And Restore Runbook](./database-backup-runbook.md): the off-server copy, its status, and a restore
  onto a new server or to a moment in time.
- [Environment Variables](./environment-variables.md)
- [Accounts on the hosted servers](./hosted-accounts.md)
- [Hosted Server Alerts Runbook](./hosted-server-alerts-runbook.md) — what each alert means for players, and what to do
  first.
- [Production Env Hardening Checklist](./production-env-hardening-checklist.md)
- [Troubleshooting Checklist](./rallar-troubleshooting-checklist.md)
- [ALM Operations Runbook](./rallar-alm-operations-runbook.md) — the admin
  realtime read's ALM counters and what to do for each.
- [ALM Upgrade Rule](./rallar-alm-upgrade-rule.md) — web and API deploy
  together, and what a version skew costs.
- [API-v1 In-Memory Performance Mode](./rallar-api-v1-in-memory-performance-mode.md)
- [RTC RTT Reporting](./rallar-rtc-rtt-reporting.md)
- [Hetzner Distributed Recipes](./rallar-hetzner-distributed-recipes.md)
- [GitHub Free Headless Runbook](./github-actions-black-box-headless-runbook.md)
- [Upgrade Verification Matrix](./upgrade-verification-matrix.md)

## Repo rules

The coding standard lives in
[repo-code-style.md](../.agents/skills/rallar-code-writing/references/repo-code-style.md).
Agents load it through the `rallar-code-writing` skill. Humans review with:

- [Repo Human Style Review Guide](./repo-human-style-guide.md)
- [Repo Code-Style Exception Registry](./repo-code-style-exceptions.md)
- [Production Legacy Exception Registry](./production-legacy-exceptions.md)
- [Test Structure Coupling Exceptions](./test-structure-coupling-exceptions.md)
- [Decision Records](./decisions/README.md): the architecture, contract and design decisions that code cites by id,
  one index per area, ALM first
- [AppInbox Direct-Write Registry](./app-inbox-direct-write-registry.md): the direct database write surfaces the check
  computes; an entry is a record that the write exists, not an approval

Agent orientation is `AGENTS.md`. Skills live under `.agents/skills/**`.

## Beside the code

- Browser runtime: `packages/shared-web/browser/README.md`
- Server runtime and persistence: `packages/shared-server/README.md`,
  `packages/shared-server/docs/runtime-navigation.md`,
  `packages/shared-server/docs/persistence-and-replay.md`
- Relic Hunters: `apps/relic-hunters-v1/docs/README.md`
- Black Box: `apps/rallar-black-box/docs/README.md`
- Black-box runner: `packages/shared-test/black-box-runner/README.md`
- RTC measurements and acceptance policy: `packages/shared-rtc-bench/README.md`

## Run environment notes

- `npm run test:e2e` and `npm run test:full-stack` start local HTTP servers via
  Playwright (`127.0.0.1` plus local ports).
- In sandboxed environments that block loopback binds, these commands can fail
  with `listen EPERM` even when the code is healthy.
- In normal local or CI environments with loopback bind allowed, both suites
  pass.
