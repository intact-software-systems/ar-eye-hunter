import { describe, expect, it } from 'vitest';

import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { authTicketDigestKey, WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';
import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';

import { awaitHoldArrival } from './test-support/race-past-held-commit.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import {
    connectWsCloseInterleavingSocket,
    readActiveClientSessionGenerations,
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    writeWsCloseInterleavingConnect,
    writeWsCloseInterleavingConnectAbandon,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresDescribe = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? describe : describe.skip;

type TicketState = 'live' | 'expired' | 'swept';
type Committer = 'connect' | 'abandon';

interface AbandonCase {
    /** What became of the ticket row after the connect read it live. */
    readonly ticket: TicketState;
    readonly commitsFirst: Committer;
    /** A connect whose ticket row is still stored when it commits opens; any other spends nothing and opens nothing. */
    readonly connectStatus: 'ok' | 'ticket-rejected';
}

const CASES: readonly AbandonCase[] = [
    { ticket: 'live', commitsFirst: 'connect', connectStatus: 'ok' },
    { ticket: 'live', commitsFirst: 'abandon', connectStatus: 'ticket-rejected' },
    { ticket: 'expired', commitsFirst: 'connect', connectStatus: 'ok' },
    { ticket: 'expired', commitsFirst: 'abandon', connectStatus: 'ticket-rejected' },
    { ticket: 'swept', commitsFirst: 'connect', connectStatus: 'ticket-rejected' },
    { ticket: 'swept', commitsFirst: 'abandon', connectStatus: 'ticket-rejected' }
];

// The upgrade route gave up on a connect that another server's worker still runs. The connect read its ticket live; both
// commands have read before either commits, each on its own database connection.
postgresDescribe('an abandon racing the connect it abandons', () => {
    it.each(CASES)('leaves no open session when the ticket is $ticket and the $commitsFirst commits first', async (abandonCase) => {
        await withWsCloseInterleavingRun(async (run) => {
            const connection = toWsCloseInterleavingConnection(run, `${run.runId}-abandoned`, Date.now());

            expect(await raceAbandon(run, connection, abandonCase)).toBe(abandonCase.connectStatus);

            expect(await readActiveClientSessionGenerations(run)).toEqual([]);
            expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([]);
            expect(await readTicketRowCount(run, connection)).toBe(0);
        });
    }, 60_000);

    it.each(CASES)('leaves the session free for its next connection when the ticket is $ticket and the $commitsFirst commits first', async (abandonCase) => {
        await withWsCloseInterleavingRun(async (run) => {
            const abandoned = toWsCloseInterleavingConnection(run, `${run.runId}-abandoned`, Date.now());
            const next = toWsCloseInterleavingConnection(run, `${run.runId}-next`, Date.now() - 500);

            await raceAbandon(run, abandoned, abandonCase);
            await connectWsCloseInterleavingSocket(run, next);

            expect(await readActiveClientSessionGenerations(run)).toEqual([next.generationId]);
            expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([next.generationId]);
        });
    }, 60_000);
});

/** Both commands read, the ticket's state set between their reads, then they commit in the case's order. */
async function raceAbandon(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    { ticket, commitsFirst }: AbandonCase
): Promise<string | undefined> {
    run.connecting.armBarrier();
    run.closing.armBarrier();
    const connecting = run.connecting.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.connecting, run, connection));
    await awaitHoldArrival(run.hold, connecting);
    await setTicketState(run, connection, ticket);
    const abandoning = writeWsCloseInterleavingConnectAbandon(run, connection);
    await awaitHoldArrival(run.closingHold, abandoning);
    if (commitsFirst === 'connect') {
        run.hold.release();
        await connecting;
        run.closingHold.release();
        await abandoning;
    }
    else {
        run.closingHold.release();
        await abandoning;
        run.hold.release();
    }
    return (await connecting).status;
}

/** Time passing over the ticket row: its expiry goes by without a new revision, then the expiry worker removes it. */
async function setTicketState(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload,
    ticket: TicketState
): Promise<void> {
    const key = await toTicketKey(connection);
    if (ticket === 'expired') {
        await run.setupSql`
            update runtime_state_store set expire_at_ts = now() - interval '1 second'
            where store_namespace = ${WS_AUTH_TICKETS_NAMESPACE} and store_key = ${key}
        `;
    }
    if (ticket === 'swept') {
        await run.setupSql`
            delete from runtime_state_store where store_namespace = ${WS_AUTH_TICKETS_NAMESPACE} and store_key = ${key}
        `;
    }
    expect(await readTicketRowCount(run, connection)).toBe(ticket === 'swept' ? 0 : 1);
}

async function readTicketRowCount(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<number> {
    const rows = await run.setupSql<Array<{ store_key: string; }>>`
        select store_key from runtime_state_store
        where store_namespace = ${WS_AUTH_TICKETS_NAMESPACE} and store_key = ${await toTicketKey(connection)}
    `;
    return rows.length;
}

async function toTicketKey(connection: ClientAuthorisedWsSessionConnectAppInboxPayload): Promise<string> {
    return authTicketDigestKey(await hashAuthSecret(connection.generationId));
}
