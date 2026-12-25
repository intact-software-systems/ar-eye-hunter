import { describe, expect, it } from 'vitest';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';

import { toOwnedAppInboxResourceIds } from '../../rallar-system/app-inbox/postgres/read-owned-app-inbox-resource-ids.ts';
import { findSingleRetriedAppInboxAttemptSequence } from './test-support/postgres-app-inbox-attempt-observation.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import {
    CLOSE_BLOCKED_AFTER_MS,
    connectWsCloseInterleavingSocket,
    readActiveClientSessionGenerations,
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    writeWsCloseInterleavingClientClose,
    writeWsCloseInterleavingConnect,
    writeWsCloseInterleavingConnectAbandon,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;

describe('Postgres authorised WebSocket connect and close interleaving', () => {
    postgresIt(
        'rolls back a connect whose abandon commits between its read and its commit, answers its ticket rejected, and leaves no row under the dead generation',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                expect(await connectPastAbandon(run, `${run.runId}-dead`)).toBe('ticket-rejected');

                expect(await readActiveClientSessionGenerations(run)).toEqual([]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'rolls back a reconnect whose abandon commits between its read and its commit, and leaves the earlier generation active',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const earlierGenerationId = `${run.runId}-earlier`;
                // The session's earlier socket generation, connected and committed by the closing server's worker.
                await connectWsCloseInterleavingSocket(
                    run,
                    toWsCloseInterleavingConnection(run, earlierGenerationId, Date.now() - 500)
                );

                expect(await connectPastAbandon(run, `${run.runId}-dead`)).toBe('ticket-rejected');

                expect(await readActiveClientSessionGenerations(run)).toEqual([earlierGenerationId]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([earlierGenerationId]);
            });
        },
        60_000
    );

    postgresIt(
        'retries a reconnect past the disconnect of the socket that connected before it, and ends only that socket',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const earlier = toWsCloseInterleavingConnection(run, `${run.runId}-earlier`, Date.now() - 500);
                await connectWsCloseInterleavingSocket(run, earlier);

                const reconnected = await connectPastCommit(
                    run,
                    `${run.runId}-later`,
                    async () => await writeWsCloseInterleavingClientClose(run, earlier, Date.now())
                );

                expect(reconnected).toBe('ok');
                expect(await readActiveClientSessionGenerations(run)).toEqual([`${run.runId}-later`]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([`${run.runId}-later`]);
            });
        },
        60_000
    );

    postgresIt(
        'answers a connect inactive when a newer one commits between its read and its commit, and records no holder for it',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const newer = toWsCloseInterleavingConnection(run, `${run.runId}-newer`, Date.now());

                const overtaken = await connectPastCommit(
                    run,
                    `${run.runId}-older`,
                    async () => await connectWsCloseInterleavingSocket(run, newer)
                );

                expect(overtaken).toBe('inactive');
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([`${run.runId}-newer`]);
            });
        },
        60_000
    );
});

/** The connect reads, its route's abandon commits on the other worker, then the connect's transaction runs. */
async function connectPastAbandon(run: WsCloseInterleavingRun, generationId: string): Promise<string | undefined> {
    return await connectPastCommit(
        run,
        generationId,
        async (connection) => await writeWsCloseInterleavingConnectAbandon(run, connection)
    );
}

/** The connect reads, another command of its session commits on the other worker, then the connect's transaction runs. */
async function connectPastCommit(
    run: WsCloseInterleavingRun,
    generationId: string,
    writeRaced: (connection: ClientAuthorisedWsSessionConnectAppInboxPayload) => Promise<void>
): Promise<string | undefined> {
    const connection = toWsCloseInterleavingConnection(run, generationId, Date.now());
    run.connecting.armBarrier();
    const race = await racePastHeldCommit({
        hold: run.hold,
        startHeld: async () => await run.connecting.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.connecting, run, connection)),
        startRaced: async () => await writeRaced(connection),
        blockedAfterMs: CLOSE_BLOCKED_AFTER_MS
    });
    expect(race.raced).toBe('finished');
    expect(findSingleRetriedAppInboxAttemptSequence({
        traces: [run.connectingTrace],
        ownedResourceIds: toOwnedAppInboxResourceIds([race.heldResult.resourceId])
    })).toHaveLength(2);
    return race.heldResult.status;
}
