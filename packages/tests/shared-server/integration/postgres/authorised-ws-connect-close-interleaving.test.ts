import { describe, expect, it } from 'vitest';

import { toAuthorisedWsClientConnectEnqueue } from '@shared-server/rallar-system/client-state/inbox/authorised-ws-client-app-inbox.ts';

import { toOwnedAppInboxResourceIds } from '../../rallar-system/app-inbox/postgres/read-owned-app-inbox-resource-ids.ts';
import { findSingleRetriedAppInboxAttemptSequence } from './test-support/postgres-app-inbox-attempt-observation.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import { readPostgresHeldGenerations } from './test-support/read-postgres-held-generations.ts';
import {
    readActiveClientSessionGenerations,
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    writeWsCloseInterleavingClientClose,
    writeWsCloseInterleavingConnect,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
/** Far longer than an uncontended close takes. */
const CLOSE_BLOCKED_AFTER_MS = 10_000;

describe('Postgres authorised WebSocket connect and close interleaving', () => {
    postgresIt(
        'rolls back a connect whose close commits between its read and its commit, answers it inactive, and leaves no row under the dead generation',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                expect(await connectPastClose(run, `${run.runId}-dead`)).toBe('inactive');

                expect(await readActiveClientSessionGenerations(run)).toEqual([]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'rolls back a reconnect whose close commits between its read and its commit, and leaves the earlier generation active',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const earlierGenerationId = `${run.runId}-earlier`;
                await connectEarlierGeneration(run, earlierGenerationId);

                expect(await connectPastClose(run, `${run.runId}-dead`)).toBe('inactive');

                expect(await readActiveClientSessionGenerations(run)).toEqual([earlierGenerationId]);
                expect(await readPostgresHeldGenerations(run.setupSql, run.runId)).toEqual([earlierGenerationId]);
            });
        },
        60_000
    );
});

/** The session's earlier socket generation, connected and committed by the closing server's worker. */
async function connectEarlierGeneration(run: WsCloseInterleavingRun, generationId: string): Promise<void> {
    const connection = toWsCloseInterleavingConnection(run, generationId, Date.now() - 500);
    const status = await run.closing.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.closing, run, connection));
    expect(status).toBe('ok');
}

/** The connect reads, its socket's close commits on the other worker, then the connect's transaction runs. */
async function connectPastClose(run: WsCloseInterleavingRun, generationId: string): Promise<string | undefined> {
    const connection = toWsCloseInterleavingConnection(run, generationId, Date.now());
    run.connecting.armBarrier();
    const race = await racePastHeldCommit({
        hold: run.hold,
        startHeld: async () => await run.connecting.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.connecting, run, connection)),
        startRaced: async () => await writeWsCloseInterleavingClientClose(run, connection, Date.now()),
        blockedAfterMs: CLOSE_BLOCKED_AFTER_MS
    });
    expect(race.raced).toBe('finished');
    const { resourceId: connectResourceId } = toAuthorisedWsClientConnectEnqueue({
        authSession: run.authSession,
        generationId,
        ticketDigest: '',
        holderId: run.runId,
        traceId: '',
        input: { ...run.scope, clientInstanceId: connection.clientInstanceId, connectedAtEpochMs: connection.generationStartedAtEpochMs }
    });
    if (connectResourceId === undefined) {
        throw new TypeError('The connect enqueue names no resource id');
    }
    expect(findSingleRetriedAppInboxAttemptSequence({
        traces: [run.connectingTrace],
        ownedResourceIds: toOwnedAppInboxResourceIds([connectResourceId])
    })).toHaveLength(2);
    return race.heldResult;
}
