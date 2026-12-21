import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it } from 'vitest';

import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { isScratchOrderedConnectClosed } from '@shared-server/rallar-system/websocket/scratch-ws-session-order-close.ts';
import { isWsSessionGenerationClosed } from '@shared-server/rallar-system/websocket/ws-session-generation-computation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { getScratchConnectOrder, setScratchConnectOrder, type ScratchConnectOrder } from '@shared/queuebox/scratch-connect-order.ts';

import { putAuthorisedWsTestTicket } from '../client-state/authorised-ws-test-ticket.ts';
import { TEST_WS_CONNECTION_HOLDER_ID } from '../client-state/connection-holder/test-support/test-ws-connection-holder.ts';
import { delayEntry, dequeueNext, releaseEntry } from './test-support/app-inbox-queue-entry-test-helpers.ts';
import {
    createAppInboxWsCloseHarness,
    createAuthorisedWsCloseFacts,
    type AppInboxWsCloseHarness,
    type AuthorisedWsCloseFacts
} from './test-support/app-inbox-ws-close-test-harness.ts';
import { enqueueClientClose } from './test-support/app-inbox-ws-close-test-steps.ts';

// SCRATCH evidence, never merged. Session S's connect A is enqueued but its row waits in RETRY (a first attempt that
// failed transiently, or a claim held past the route's wait), so the route gives up and enqueues A's disconnect
// ('websocket-connect-failed'). The browser reconnects: connect B is enqueued. Then the three rows run in one of three
// orders. Correct end state: the session's current generation is B, active, and no row marks B closed.
// B is enqueued by a second process (the reconnect lands on another server), whose clock in 'skew' is 200 ms behind.
//
// Assertion (c), the close record does not close B:
// - clock: main's rule, B is closed when the row is closed and B's (start, id) is not after the closed generation's.
// - every other mode, the order-value rule: B is closed when B's id is among the row's closed ids, or the row's closed
//   generation is B, or the row's closed generation has an order value above B's. B's order value is the one B's own
//   connect committed with (the session row's generationVersion right after B's connect). This is the same rule that
//   refuses a connect, so B passing it means B's late repeat and anything reading the row admit B.

const SCOPE: StateScope = { applicationId: 'ar-eye-hunter', workspaceId: 'default' };

type Step = 'b-connect' | 'a-connect' | 'a-disconnect';

const ORDERINGS: readonly { name: string; steps: readonly Step[]; }[] = [
    { name: 'B connects, late A connects, A disconnect runs', steps: ['b-connect', 'a-connect', 'a-disconnect'] },
    { name: 'B connects, A disconnect runs, late A connects', steps: ['b-connect', 'a-disconnect', 'a-connect'] },
    { name: 'A disconnect runs, B connects, late A connects', steps: ['a-disconnect', 'b-connect', 'a-connect'] }
];

// Offsets into the harness clock. 'agree': B's process minted a later start than A's. 'skew': B's process clock is
// 200 ms behind A's, so B's start reads earlier although B was minted later.
const CLOCKS = {
    agree: { a: 100, b: 300 },
    skew: { a: 300, b: 100 }
} as const;

interface RaceOutcome {
    readonly bConnectStatus: string | undefined;
    readonly bOrder: number | null;
    readonly sessionGenerationId: string | undefined;
    readonly sessionStatus: string | undefined;
    readonly activeGenerations: readonly string[];
    readonly bClosedByLifecycleRow: boolean;
    readonly lifecycleState: unknown;
}

describe.each<{ order: ScratchConnectOrder; label: string; }>([
    { order: 'clock', label: '(i) main clock order' },
    { order: 'counter', label: '(ii) per-session counter prototype' },
    { order: 'queue', label: '(iii) queue row order prototype' },
    { order: 'queued-process', label: '(iv-a) queued instant, created_ts from the enqueuing process clock' },
    { order: 'queued-store', label: '(iv-b) queued instant stamped by the store clock at insert' },
    { order: 'queued-store-connect-only', label: '(iv-b, connect only) only the connect row stamped by the store clock' }
])('SCRATCH late connect race: $label', ({ order }) => {
    afterEach(() => setScratchConnectOrder('clock'));

    describe.each(['agree', 'skew'] as const)('clocks %s', (clocks) => {
        it.each(ORDERINGS)('SCRATCH $name: B stays current and active', async ({ steps }) => {
            setScratchConnectOrder(order);
            const outcome = await runRace(steps, clocks);
            console.log(`[SCRATCH ${order}/${clocks}/${steps.join('>')}]`, JSON.stringify(outcome));

            expect.soft(outcome.bConnectStatus, 'B connect result').not.toBe('inactive');
            expect.soft(
                { generationId: outcome.sessionGenerationId, status: outcome.sessionStatus },
                'session row'
            ).toEqual({ generationId: 'gen-b', status: 'active' });
            expect.soft(outcome.bClosedByLifecycleRow, 'close record closes B').toBe(false);
        });
    });
});

const SKEW_MS = 200;

async function runRace(steps: readonly Step[], clocks: keyof typeof CLOCKS): Promise<RaceOutcome> {
    const harness = await createAppInboxWsCloseHarness({
        secondCreationNow: clocks === 'skew'
            ? () => Temporal.Now.instant().subtract({ milliseconds: SKEW_MS })
            : undefined
    });
    const a = createAuthorisedWsCloseFacts(harness.authSession, 'gen-a', CLOCKS[clocks].a);
    const b = createAuthorisedWsCloseFacts(harness.authSession, 'gen-b', CLOCKS[clocks].b);
    const aFailed = { ...a, reason: 'websocket-connect-failed', disconnectedAtEpochMs: a.input.connectedAtEpochMs + 1 };

    const aConnect = await startConnect(harness, harness.client, a);
    await delayEntry(harness.queue, aConnect.entry);
    const aDisconnect = await enqueueClientClose(harness.client, aFailed);
    await delayEntry(harness.queue, aDisconnect);
    const bConnect = await startConnect(harness, harness.secondClient, b);
    await delayEntry(harness.queue, bConnect.entry);

    const rows: Record<Step, ResourceEntry> = {
        'a-connect': aConnect.entry,
        'a-disconnect': aDisconnect,
        'b-connect': bConnect.entry
    };
    let bOrder: number | null = null;
    for (const step of steps) {
        await releaseEntry(harness.queue, rows[step]);
        await dequeueNext(harness.reader);
        if (step === 'b-connect') {
            const session = await readSession(harness);
            bOrder = session?.generationId === b.generationId ? session.generationVersion : null;
        }
    }
    const bResult = await bConnect.result;
    return await readOutcome(harness, b, { bConnectStatus: bResult.right?.status, bOrder });
}

interface StartedConnect {
    readonly entry: ResourceEntry;
    readonly result: ReturnType<AppInboxWsCloseHarness['client']['writeAuthorisedWsClientConnect']>;
}

async function startConnect(
    harness: AppInboxWsCloseHarness,
    client: AppInboxWsCloseHarness['client'],
    facts: AuthorisedWsCloseFacts
): Promise<StartedConnect> {
    const authSessions = new AuthSessionRepository(harness.runtimeRepository);
    const ticketDigest = await putAuthorisedWsTestTicket(authSessions, facts.authSession, `${facts.generationId}-ticket`);
    const known = new Set((await harness.queue.readEntries()).map((entry) => JSON.stringify(entry.key)));
    const result = client.writeAuthorisedWsClientConnect({
        authSession: facts.authSession,
        generationId: facts.generationId,
        input: facts.input,
        ticketDigest,
        holderId: TEST_WS_CONNECTION_HOLDER_ID,
        traceId: 'trace-scratch-late-connect-race'
    });
    void result.catch(() => undefined);
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const entry = (await harness.queue.readEntries()).find((candidate) => !known.has(JSON.stringify(candidate.key)));
        if (entry !== undefined) {
            return { entry, result };
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('connect was not queued');
}

async function readSession(harness: AppInboxWsCloseHarness) {
    const principalId = harness.authSession.clientId;
    return await harness.clients.findSession({
        ...SCOPE,
        principalId,
        clientInstanceId: principalId,
        sessionId: harness.authSession.sessionId
    });
}

async function readOutcome(
    harness: AppInboxWsCloseHarness,
    b: AuthorisedWsCloseFacts,
    observed: Readonly<{ bConnectStatus: string | undefined; bOrder: number | null; }>
): Promise<RaceOutcome> {
    const principalId = harness.authSession.clientId;
    const snapshot = await harness.clients.readSnapshot({ ...SCOPE, principalId });
    const session = await readSession(harness);
    const bFacts = {
        scope: { kind: 'client' as const, ...SCOPE, principalId, clientInstanceId: principalId },
        sessionId: harness.authSession.sessionId,
        generationId: b.generationId,
        generationStartedAtEpochMs: b.input.connectedAtEpochMs
    };
    const lifecycle = await harness.clientState.sessionGenerationLifecycle.read(bFacts);
    const bClosedByLifecycleRow = getScratchConnectOrder() === 'clock'
        ? isWsSessionGenerationClosed(bFacts, lifecycle)
        // B never committed: no order value of its own, so only an id or a recorded close of B can close it.
        : isScratchOrderedConnectClosed(b.generationId, observed.bOrder ?? Number.POSITIVE_INFINITY, lifecycle);
    return {
        bConnectStatus: observed.bConnectStatus,
        bOrder: observed.bOrder,
        sessionGenerationId: session?.generationId,
        sessionStatus: session?.status,
        activeGenerations: (snapshot?.activeSessions ?? []).map((active) => active.generationId),
        bClosedByLifecycleRow,
        lifecycleState: lifecycle.state
    };
}
