import { describe, expect, it, vi } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import {
    DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS,
    startLostWsConnectionHolderReconciliation,
    type LostWsConnectionHolderCloseServices,
    type LostWsConnectionHolderReconciliationInput
} from '@shared-server/rallar-system/client-state/connection-holder/start-lost-ws-connection-holder-reconciliation.ts';
import type { WsConnectionHolderLeaseReader } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-lease.ts';
import {
    createWsConnectionHolderRecordReader,
    type WsConnectionHolderRecordReader
} from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record-reader.ts';
import type { WsConnectionHolderRecord } from '@shared-server/rallar-system/client-state/connection-holder/ws-connection-holder-record.ts';
import type { GroupPresenceSessionCleanupAppInboxPayload } from '@shared-server/rallar-system/group-state/presence/group-presence-session-cleanup-app-inbox-payload.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { createApiV1WsConnectionHolderLeases } from '../../../../../../apps/api-v1/src/composition/create-api-v1-ws-connection-holder-leases.ts';
import { createApiV1SchemaPGliteSql, initApiV1SchemaPGliteTemplate } from '../../../../api-v1/create-api-v1-schema-pglite-sql.ts';
import { createManualTimers, type ManualTimers } from '../../../../shared/resilience/manual-timers.ts';
import {
    lapseTestRtcTopologyDeliveryStream,
    registerTestRtcTopologyDeliveryStreams
} from '../../topology/replay/delivery/test-support/rtc-topology-delivery-stream-lease-contract.ts';
import {
    toTestWsConnectionHolderLease,
    toTestWsConnectionHolderRecord,
    writeTestWsConnectionHolderRecord
} from './test-support/test-ws-connection-holder.ts';

const INTERVAL_MS = DEFAULT_LOST_WS_CONNECTION_HOLDER_POLL_INTERVAL_MSECS;
/** Past the 1 s lapse margin, so the holder reads lapsed rather than lapsing. */
const LAPSED_SECONDS_AGO = 120;

type CloseCommand = 'cleanup' | 'disconnect';

interface CapturedClose {
    /** A cleanup is captured once its enqueue has stored it, a disconnect as its enqueue is called. */
    readonly command: CloseCommand;
    readonly close: GroupPresenceSessionCleanupAppInboxPayload;
}

interface PollFixture {
    readonly sql: PSqlSql;
    readonly ownHolderId: string;
    readonly expireAtEpochMs: number;
    readonly captured: CapturedClose[];
    readonly failures: Error[];
    readonly absentHolderIds: string[];
    readonly records: WsConnectionHolderRecordReader;
}

interface StartPollInput {
    readonly leases?: WsConnectionHolderLeaseReader;
    /** Runs before each cleanup enqueue stores its command; a rejection is that enqueue's failure. */
    readonly beforeCleanupStored?: (close: GroupPresenceSessionCleanupAppInboxPayload) => Promise<void>;
}

interface RunningPoll {
    readonly timers: ManualTimers;
    /** Runs and awaits the pass the interval schedules. */
    nextPass(): Promise<void>;
    stop(): Promise<void>;
}

describe('the poll that closes a lost holder\'s WebSocket generations', () => {
    initApiV1SchemaPGliteTemplate();

    it('closes each of a lapsed holder\'s 120 generations once, every cleanup stored before its disconnect', async () => {
        await withPollFixture(async (fixture) => {
            const lost = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, lost]);
            const lapsedAtEpochMs = await lapseTestRtcTopologyDeliveryStream(fixture.sql, lost, LAPSED_SECONDS_AGO);
            const records = await writeHolderRecords(fixture, lost, 120);

            const poll = await startPoll(fixture);
            const expected = records.map((stored) => ({
                connection: stored.connection,
                generationVersion: stored.generationVersion,
                disconnectedAtEpochMs: lapsedAtEpochMs,
                reason: 'server-lost'
            }));

            expect(toSessionOrder(capturedOf(fixture, 'cleanup'))).toEqual(expected);
            expect(toSessionOrder(capturedOf(fixture, 'disconnect'))).toEqual(expected);
            for (const stored of records) {
                const sessionId = stored.connection.authSession.sessionId;
                expect(indexOfCaptured(fixture, 'cleanup', sessionId))
                    .toBeLessThan(indexOfCaptured(fixture, 'disconnect', sessionId));
            }
            expect(fixture.failures).toEqual([]);

            await poll.nextPass();

            expect(fixture.captured).toHaveLength(240);
            await poll.stop();
        });
    });

    it('leaves the generations of a live or lapsing holder, and of its own, to them', async () => {
        await withPollFixture(async (fixture) => {
            const live = crypto.randomUUID();
            const lapsing = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, live]);
            for (const holderId of [fixture.ownHolderId, live, lapsing]) {
                await writeHolderRecords(fixture, holderId, 2);
            }
            const databaseLeases = createApiV1WsConnectionHolderLeases(fixture.sql);
            // A real lease lapses past the 1 s margin within a slow pass, so the lapsing lease is named, not stored.
            const leases: WsConnectionHolderLeaseReader = {
                readHolderLeases: async (holderIds) =>
                    (await databaseLeases.readHolderLeases(holderIds)).map((lease) =>
                        lease.holderId === lapsing ? toTestWsConnectionHolderLease(lapsing, 'lapsing') : lease
                    )
            };

            const poll = await startPoll(fixture, { leases });

            expect(fixture.captured).toEqual([]);
            expect(fixture.absentHolderIds).toEqual([]);
            expect(fixture.failures).toEqual([]);
            await poll.stop();
        });
    });

    it('closes nothing while its own lease has lapsed', async () => {
        await withPollFixture(async (fixture) => {
            const lost = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, lost]);
            await lapseTestRtcTopologyDeliveryStream(fixture.sql, fixture.ownHolderId, LAPSED_SECONDS_AGO);
            await lapseTestRtcTopologyDeliveryStream(fixture.sql, lost, LAPSED_SECONDS_AGO);
            await writeHolderRecords(fixture, lost, 2);

            const poll = await startPoll(fixture);
            await poll.nextPass();

            expect(fixture.captured).toEqual([]);
            expect(fixture.failures).toEqual([]);
            await poll.stop();
        });
    });

    it('sends no disconnect after a failed cleanup enqueue, and both for that record on the next pass', async () => {
        await withPollFixture(async (fixture) => {
            const lost = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, lost]);
            await lapseTestRtcTopologyDeliveryStream(fixture.sql, lost, LAPSED_SECONDS_AGO);
            const [failing, closing] = await writeHolderRecords(fixture, lost, 2);
            const failingSessionId = failing!.connection.authSession.sessionId;
            const closingSessionId = closing!.connection.authSession.sessionId;
            const failure = new Error('cleanup enqueue unavailable');
            let failed = false;

            const poll = await startPoll(fixture, {
                beforeCleanupStored: async (close) => {
                    if (!failed && close.connection.authSession.sessionId === failingSessionId) {
                        failed = true;
                        throw failure;
                    }
                }
            });

            expect(toCapturedSessions(fixture)).toEqual([['cleanup', closingSessionId], ['disconnect', closingSessionId]]);
            expect(fixture.failures).toEqual([failure]);
            expect(await readHolderSessionIds(fixture, lost)).toEqual([failingSessionId, closingSessionId]);

            await poll.nextPass();

            expect(toCapturedSessions(fixture)).toEqual([
                ['cleanup', closingSessionId],
                ['disconnect', closingSessionId],
                ['cleanup', failingSessionId],
                ['disconnect', failingSessionId]
            ]);
            expect(fixture.failures).toEqual([failure]);
            await poll.stop();
        });
    });

    it('reports a holder with records and no lease once over three passes, and closes none of them', async () => {
        await withPollFixture(async (fixture) => {
            const absent = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId]);
            await writeHolderRecords(fixture, absent, 2);

            const poll = await startPoll(fixture);
            await poll.nextPass();
            await poll.nextPass();

            expect(fixture.absentHolderIds).toEqual([absent]);
            expect(fixture.captured).toEqual([]);
            expect(fixture.failures).toEqual([]);
            await poll.stop();
        });
    });

    it('reports a holder id no stream can have once, and still closes a lapsed holder\'s generations', async () => {
        await withPollFixture(async (fixture) => {
            const malformed = 'not-a-stream-id';
            const lost = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, lost]);
            await lapseTestRtcTopologyDeliveryStream(fixture.sql, lost, LAPSED_SECONDS_AGO);
            await writeHolderRecords(fixture, malformed, 1);
            const [stored] = await writeHolderRecords(fixture, lost, 1);
            const sessionId = stored!.connection.authSession.sessionId;

            const poll = await startPoll(fixture);
            await poll.nextPass();
            await poll.nextPass();

            expect(fixture.absentHolderIds).toEqual([malformed]);
            expect(toCapturedSessions(fixture)).toEqual([['cleanup', sessionId], ['disconnect', sessionId]]);
            expect(fixture.failures).toEqual([]);
            await poll.stop();
        });
    });

    it('stops only after the pass in flight has stored both commands, and runs no further pass', async () => {
        await withPollFixture(async (fixture) => {
            const lost = crypto.randomUUID();
            await registerTestRtcTopologyDeliveryStreams(fixture.sql, [fixture.ownHolderId, lost]);
            await lapseTestRtcTopologyDeliveryStream(fixture.sql, lost, LAPSED_SECONDS_AGO);
            const [stored] = await writeHolderRecords(fixture, lost, 1);
            const sessionId = stored!.connection.authSession.sessionId;
            const cleanupHeld = Promise.withResolvers<void>();
            const cleanupStarted = Promise.withResolvers<void>();
            const timers = createManualTimers(0);
            const stop = startLostWsConnectionHolderReconciliation(toPollInput(fixture, timers, {
                beforeCleanupStored: async () => {
                    cleanupStarted.resolve();
                    await cleanupHeld.promise;
                }
            }));
            await cleanupStarted.promise;

            let stopped = false;
            const stopping = stop().then(() => {
                stopped = true;
            });
            await new Promise((resolve) => setTimeout(resolve, 10));
            expect(stopped).toBe(false);
            cleanupHeld.resolve();
            await stopping;

            expect(toCapturedSessions(fixture)).toEqual([['cleanup', sessionId], ['disconnect', sessionId]]);
            expect(timers.pendingCount()).toBe(0);
        });
    });
});

async function withPollFixture(test: (fixture: PollFixture) => Promise<void>): Promise<void> {
    const sql = await createApiV1SchemaPGliteSql();
    try {
        await test({
            sql,
            ownHolderId: crypto.randomUUID(),
            expireAtEpochMs: Date.now() + 600_000,
            captured: [],
            failures: [],
            absentHolderIds: [],
            records: createWsConnectionHolderRecordReader({
                repository: new PSqlRuntimeStateRepository(sql),
                nowMs: () => Date.now()
            })
        });
    }
    finally {
        await sql.close();
    }
}

/** Starts the poll and awaits its first pass, which runs at start. */
async function startPoll(fixture: PollFixture, input: StartPollInput = {}): Promise<RunningPoll> {
    const timers = createManualTimers(0);
    const stop = startLostWsConnectionHolderReconciliation(toPollInput(fixture, timers, input));
    await vi.waitFor(() => expect(timers.pendingCount()).toBe(1));
    return { timers, nextPass: async () => await timers.advance(INTERVAL_MS), stop };
}

function toPollInput(
    fixture: PollFixture,
    timers: ManualTimers,
    input: StartPollInput
): LostWsConnectionHolderReconciliationInput {
    return {
        records: fixture.records,
        leases: input.leases ?? createApiV1WsConnectionHolderLeases(fixture.sql),
        ownHolderId: fixture.ownHolderId,
        closes: createCapturedCloses(fixture.captured, input.beforeCleanupStored ?? (async () => {})),
        timers,
        intervalMs: INTERVAL_MS,
        onAbsentHolder: (holderId) => fixture.absentHolderIds.push(holderId),
        onFailure: (error) => fixture.failures.push(error)
    };
}

/** The two enqueue entry points a clean close calls, capturing what each stores. */
function createCapturedCloses(
    captured: CapturedClose[],
    beforeCleanupStored: (close: GroupPresenceSessionCleanupAppInboxPayload) => Promise<void>
): LostWsConnectionHolderCloseServices {
    return {
        groupStateInboxService: {
            enqueueGroupSessionCleanup: async (close) => {
                await beforeCleanupStored(close);
                captured.push({ command: 'cleanup', close });
                return 1;
            }
        },
        appClientInboxService: {
            enqueueAuthorisedWsClientDisconnect: async (close) => {
                captured.push({ command: 'disconnect', close });
                return toResourceEntry('client.disconnect', close);
            }
        }
    };
}

/** Records of distinct sessions, in the key order their zero-padded session ids sort in. */
async function writeHolderRecords(
    fixture: PollFixture,
    holderId: string,
    count: number
): Promise<readonly WsConnectionHolderRecord[]> {
    const records = Array.from({ length: count }, (_, index) =>
        toTestWsConnectionHolderRecord(
            { holderId, sessionId: `session-${String(index).padStart(3, '0')}`, generationId: 'generation-1' },
            fixture.expireAtEpochMs
        ));
    for (const stored of records) {
        await writeTestWsConnectionHolderRecord(fixture.sql, stored);
    }
    return records;
}

async function readHolderSessionIds(fixture: PollFixture, holderId: string): Promise<readonly string[]> {
    const page = await fixture.records.readHolderPage({ holderId, afterKey: null, limit: 100 });
    return page.records.map((entry) => entry.record.connection.authSession.sessionId);
}

function capturedOf(fixture: PollFixture, command: CloseCommand): readonly GroupPresenceSessionCleanupAppInboxPayload[] {
    return fixture.captured.filter((entry) => entry.command === command).map((entry) => entry.close);
}

function toSessionOrder(
    closes: readonly GroupPresenceSessionCleanupAppInboxPayload[]
): readonly GroupPresenceSessionCleanupAppInboxPayload[] {
    return closes.toSorted((left, right) => left.connection.authSession.sessionId.localeCompare(right.connection.authSession.sessionId));
}

function indexOfCaptured(fixture: PollFixture, command: CloseCommand, sessionId: string): number {
    return fixture.captured.findIndex((entry) => entry.command === command && entry.close.connection.authSession.sessionId === sessionId);
}

function toCapturedSessions(fixture: PollFixture): readonly (readonly [CloseCommand, string])[] {
    return fixture.captured.map((entry) => [entry.command, entry.close.connection.authSession.sessionId]);
}
