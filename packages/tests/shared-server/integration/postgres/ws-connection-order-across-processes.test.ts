import { describe, expect, it } from 'vitest';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';

import { putNumberedAuthorisedWsTestTicket } from '../../rallar-system/client-state/authorised-ws-test-ticket.ts';
import type { PostgresAppInboxWorkerRuntime } from './test-support/postgres-app-inbox-worker-runtime.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import {
    CLOSE_BLOCKED_AFTER_MS,
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresDescribe = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? describe : describe.skip;

// One session opens connection A, then B: A's ticket was issued by inbox row 11 and B's by the later row 12. Each
// connection's instants come from the clock of the process its browser reached.
const GENERATION_VERSION = { a: 11, b: 12 } as const;

type ConnectionName = keyof typeof GENERATION_VERSION;
type Operation = `connect-${ConnectionName}` | `close-${ConnectionName}`;

interface Clocks {
    readonly clocks: string;
    /** How far each connection's process clock is from the test's, and the id its process minted. */
    readonly a: { readonly offsetMs: number; readonly idPrefix: string; };
    readonly b: { readonly offsetMs: number; readonly idPrefix: string; };
}

interface NumberedConnection {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly generationVersion: number;
    readonly ticketDigest: string;
}

interface OrderRun {
    readonly run: WsCloseInterleavingRun;
    readonly connections: Readonly<Record<ConnectionName, NumberedConnection>>;
}

interface StoredSession {
    readonly generation_id: string;
    readonly generation_version: string;
    readonly status: string;
}

const CLOCKS: readonly Clocks[] = [
    { clocks: 'A\'s clock 2 s ahead of B\'s', a: { offsetMs: 1_000, idPrefix: 'aaaa' }, b: { offsetMs: -1_000, idPrefix: 'bbbb' } },
    { clocks: 'equal starts, B\'s id sorting first', a: { offsetMs: 0, idPrefix: 'ffff' }, b: { offsetMs: 0, idPrefix: '0000' } }
];

const CONNECTS_AND_CLOSE_OF_A = toOrders(['connect-a', 'connect-b', 'close-a']);
const CONNECTS_AND_BOTH_CLOSES = toOrders(['connect-a', 'connect-b', 'close-a', 'close-b']);

postgresDescribe.each(CLOCKS)('two connections of one session on two database connections, $clocks', (clocks) => {
    it.each(CONNECTS_AND_CLOSE_OF_A)('ends with B active when they commit as %s, %s, %s', async (...order) => {
        await withOrderRun(clocks, async (orderRun) => {
            const statuses = await runInOrder(orderRun, order);

            await expectOnlyBActive(orderRun, order, statuses);
        });
    }, 60_000);

    it.each(CONNECTS_AND_CLOSE_OF_A)('ends with B active when %s reads first and commits after %s, %s', async (held, ...raced) => {
        await withOrderRun(clocks, async (orderRun) => {
            const { run } = orderRun;
            run.connecting.armBarrier();
            const race = await racePastHeldCommit({
                hold: run.hold,
                startHeld: async () => await runOperation(orderRun, run.connecting, held),
                startRaced: async () => await runInOrder(orderRun, raced),
                blockedAfterMs: CLOSE_BLOCKED_AFTER_MS
            });

            expect(race.raced).toBe('finished');
            await expectOnlyBActive(orderRun, [...raced, held], [...race.racedResult, race.heldResult]);
        });
    }, 60_000);

    it.each(CONNECTS_AND_BOTH_CLOSES)('ends with none active when both close, as %s, %s, %s, %s', async (...order) => {
        await withOrderRun(clocks, async (orderRun) => {
            await runInOrder(orderRun, order);

            expect((await readStoredSessions(orderRun.run)).filter((session) => session.status === 'active')).toEqual([]);
        });
    }, 60_000);
});

async function withOrderRun(clocks: Clocks, test: (orderRun: OrderRun) => Promise<void>): Promise<void> {
    await withWsCloseInterleavingRun(async (run) => {
        const nowEpochMs = Date.now();
        const connections = {
            a: await putNumberedConnection(run, 'a', { ...clocks.a, nowEpochMs }),
            b: await putNumberedConnection(run, 'b', { ...clocks.b, nowEpochMs })
        };
        await test({ run, connections });
    });
}

async function putNumberedConnection(
    run: WsCloseInterleavingRun,
    name: ConnectionName,
    process: Clocks[ConnectionName] & { readonly nowEpochMs: number; }
): Promise<NumberedConnection> {
    const generationId = `${process.idPrefix}-${run.runId}`;
    const generationVersion = GENERATION_VERSION[name];
    return {
        connection: toWsCloseInterleavingConnection(run, generationId, process.nowEpochMs + process.offsetMs),
        generationVersion,
        ticketDigest: await putNumberedAuthorisedWsTestTicket(run.closing.authSessions, {
            session: run.authSession,
            ticket: `${generationId}-ticket`,
            generationVersion
        })
    };
}

/** A's commands run on one process's worker and B's on the other's, one after another. */
async function runInOrder(orderRun: OrderRun, order: readonly Operation[]): Promise<readonly (string | undefined)[]> {
    const statuses: (string | undefined)[] = [];
    for (const operation of order) {
        statuses.push(await runOperation(orderRun, orderRun.run.closing, operation));
    }
    return statuses;
}

/** Commits the operation on the given worker, answering a connect's status and `closed` for a close. */
async function runOperation(
    { run, connections }: OrderRun,
    worker: PostgresAppInboxWorkerRuntime,
    operation: Operation
): Promise<string | undefined> {
    const numbered = connections[operation.endsWith('-a') ? 'a' : 'b'];
    if (operation.startsWith('connect-')) {
        return await worker.runUntilCompletion(async () => await writeConnect(worker, run, numbered));
    }
    const disconnect = await worker.client.enqueueAuthorisedWsClientDisconnect({
        connection: numbered.connection,
        generationVersion: numbered.generationVersion,
        disconnectedAtEpochMs: numbered.connection.generationStartedAtEpochMs + 100,
        reason: 'socket-closed'
    });
    return await worker.dequeueUntilSettled(waitForCompleted(run, disconnect.key.resourceId));
}

async function writeConnect(
    worker: PostgresAppInboxWorkerRuntime,
    run: WsCloseInterleavingRun,
    { connection, ticketDigest }: NumberedConnection
): Promise<string | undefined> {
    const result = await worker.client.writeAuthorisedWsClientConnect({
        authSession: run.authSession,
        generationId: connection.generationId,
        ticketDigest,
        holderId: run.runId,
        traceId: 'trace-ws-connection-order',
        input: {
            ...run.scope,
            clientInstanceId: connection.clientInstanceId,
            connectedAtEpochMs: connection.generationStartedAtEpochMs
        }
    });
    return result.right?.status;
}

async function waitForCompleted(run: WsCloseInterleavingRun, resourceId: string): Promise<string> {
    for (let attempt = 0; attempt < 2_000; attempt += 1) {
        const [row] = await run.setupSql<Array<{ status: string; }>>`
            select ri_status as status from resource_inbox where ri_resource_id = ${resourceId}
        `;
        if (row?.status === 'COMPLETED') {
            return 'closed';
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`The disconnect ${resourceId} never completed`);
}

/** B is the session's one active connection; A opened only where its connect came before B's and before its own close. */
async function expectOnlyBActive(
    { run, connections }: OrderRun,
    committed: readonly Operation[],
    statuses: readonly (string | undefined)[]
): Promise<void> {
    expect(statuses[committed.indexOf('connect-b')]).toBe('ok');
    expect(statuses[committed.indexOf('connect-a')]).toBe(committed[0] === 'connect-a' ? 'ok' : 'inactive');
    expect(await readStoredSessions(run)).toEqual([{
        generation_id: connections.b.connection.generationId,
        generation_version: String(GENERATION_VERSION.b),
        status: 'active'
    }]);
}

async function readStoredSessions(run: WsCloseInterleavingRun): Promise<readonly StoredSession[]> {
    const rows = await run.setupSql<StoredSession[]>`
        select store_value::jsonb ->> 'generationId' as generation_id,
               store_value::jsonb ->> 'generationVersion' as generation_version,
               store_value::jsonb ->> 'status' as status
        from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE} and store_key like ${`%${run.runId}%`}
    `;
    return [...rows];
}

type Orders<Name extends Operation> = readonly [Name, ...Name[]][];

function toOrders<Name extends Operation>(operations: readonly Name[]): Orders<Name> {
    if (operations.length === 1) {
        return [[operations[0]!]];
    }
    return operations.flatMap((first) => toOrders(operations.filter((operation) => operation !== first)).map((rest): [Name, ...Name[]] => [first, ...rest]));
}
