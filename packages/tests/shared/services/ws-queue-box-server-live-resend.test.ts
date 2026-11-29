import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WsQueueBoxServerLiveResendRepublication } from '@shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-tick.ts';
import { WsQueueBoxServerLiveResend } from '@shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts';
import type { WsDeliveryDiagnosticsEvent } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { WsQueueBoxServerDeliveryReporting } from '@shared/services/ws-queue-box-server/ws-queue-box-server-delivery-reporting.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const START_MS = 1_800_000_000_000;
const LIFETIME_MS = 10_000;
/** The default ACK timeout, which is the interval between resends. */
const INTERVAL_MS = 2_000;
const ORIGIN = 'origin';
const SOURCE: ALInboundMessageRuntime.Source = {
    kind: 'ws-client',
    peerId: ORIGIN,
    authenticatedScope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
    groupRecipientPeerIds: [ORIGIN, 'r1', 'r2']
};

interface Republication {
    readonly msgId: string;
    readonly atMs: number;
    readonly recipientPeerIds: readonly string[] | undefined;
}

/** The owner on a real engine, schedule, limiter and delivery reporting, its ports recording what they were asked. */
interface ResendHarness {
    readonly clock: { nowMs: number; };
    readonly engine: InboxOutboxEngine;
    readonly owner: WsQueueBoxServerLiveResend;
    readonly republications: Republication[];
    /** Each event the service's diagnostics sink received, in order. */
    readonly diagnostics: WsDeliveryDiagnosticsEvent[];
    /** Each failure the engine reported for a task, as `task: message`: a runnable that rejected lands here. */
    readonly taskFailures: string[];
    readonly receiptReads: string[];
    readonly storedSendReads: string[];
    /** The msgIds whose policy resolution throws once, whose next receipt read rejects once, or next republication. */
    readonly failNextPolicy: Set<string>;
    readonly failNextReceiptRead: Set<string>;
    readonly failNextRepublication: Set<string>;
    /** What every republication of a msgId answers, when it is not a copy published to every recipient it names. */
    readonly republicationAnswerByMsgId: Map<string, WsQueueBoxServerLiveResendRepublication>;
    /** The msgIds the inbound store no longer holds, and those whose receipt record holds no head. */
    readonly storedSendGone: Set<string>;
    readonly receiptGone: Set<string>;
    /** The source each stored send was admitted from, when it is not the room send's. */
    readonly sourceByMsgId: Map<string, ALInboundMessageRuntime.Source>;
    /** When each scheduled send was sent, so its stored copy and receipt carry its own times. */
    readonly sentAtByMsgId: Map<string, number>;
}

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** A receipted room broadcast from the origin, sent at `sentAtMs` and living `LIFETIME_MS`. */
function roomSend(msgId: string, sentAtMs: number): ALMessage {
    return {
        id: { v: 4, msgId, ts: sentAtMs, senderId: ORIGIN, traceId: 'trace-live-resend-owner' },
        route: { topicId: 'room.notification', resourceId: 'resource', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: sentAtMs + LIFETIME_MS },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' }
    };
}

/** A receipt still open that expects r1 and r2 and has counted neither, ending with the send's lifetime. */
function openReceipt(msgId: string, sentAtMs: number): ALReceiptRecord.View {
    return {
        head: {
            phase: 'open',
            opening: {
                originPeerId: ORIGIN,
                msgId,
                traceId: 'trace-live-resend-owner',
                expectedRecipientPeerIds: ['r1', 'r2'],
                neverSentRecipientPeerIds: [],
                snapshotVersion: 7,
                deadlineAtMs: sentAtMs + LIFETIME_MS
            }
        },
        tally: { confirmedRecipientPeerIds: [], outsideAudienceRecipientPeerIds: [], complete: false }
    };
}

function createHarness(nowMs: () => number, clock: { nowMs: number; }, registersRepublication = true): ResendHarness {
    const taskFailures: string[] = [];
    const engine = new InboxOutboxEngine({
        nowEpochMs: nowMs,
        random: () => 0.5,
        reportTaskFailure: (taskId, error) => {
            taskFailures.push(`${taskId}: ${error.message}`);
            return undefined;
        }
    });
    const harness: ResendHarness = {
        clock,
        engine,
        owner: new WsQueueBoxServerLiveResend({
            engine,
            clock: { nowMs },
            deliveryReporting: new WsQueueBoxServerDeliveryReporting({
                diagnostics: (event) => harness.diagnostics.push(event)
            }),
            resolvePolicy: (message) => {
                if (harness.failNextPolicy.delete(message.id.msgId)) {
                    throw new Error('policy provider failed');
                }
                return normalizeALQosPolicy(message).effective;
            },
            readReceipt: async (ref) => {
                harness.receiptReads.push(ref.msgId);
                if (harness.failNextReceiptRead.delete(ref.msgId)) {
                    throw new Error('receipt read failed');
                }
                if (harness.receiptGone.has(ref.msgId)) {
                    return undefined;
                }
                return openReceipt(ref.msgId, harness.sentAtByMsgId.get(ref.msgId) ?? START_MS);
            },
            readStoredSend: async (reference) => {
                harness.storedSendReads.push(reference.msgId);
                return harness.storedSendGone.has(reference.msgId) ? undefined : {
                    msg: roomSend(reference.msgId, harness.sentAtByMsgId.get(reference.msgId) ?? START_MS),
                    source: harness.sourceByMsgId.get(reference.msgId) ?? SOURCE
                };
            }
        }),
        republications: [],
        diagnostics: [],
        taskFailures,
        receiptReads: [],
        storedSendReads: [],
        failNextPolicy: new Set(),
        failNextReceiptRead: new Set(),
        failNextRepublication: new Set(),
        republicationAnswerByMsgId: new Map(),
        storedSendGone: new Set(),
        receiptGone: new Set(),
        sourceByMsgId: new Map(),
        sentAtByMsgId: new Map()
    };
    if (registersRepublication) {
        harness.owner.onResendDueDo(async (resend) => {
            harness.republications.push({
                msgId: resend.message.id.msgId,
                atMs: nowMs(),
                recipientPeerIds: resend.recipientPeerIds
            });
            if (harness.failNextRepublication.delete(resend.message.id.msgId)) {
                throw new Error('republication failed');
            }
            return harness.republicationAnswerByMsgId.get(resend.message.id.msgId) ??
                { outcome: 'published', recipientCount: resend.recipientPeerIds?.length ?? 0 };
        });
    }
    return harness;
}

/** An owner on a hand clock that starts at `START_MS`; its engine is never started, so only `executeOnce` passes. */
function createHandClockHarness(registersRepublication = true): ResendHarness {
    const clock = { nowMs: START_MS };
    return createHarness(() => clock.nowMs, clock, registersRepublication);
}

/** Schedules the receipted send `msgId`, sent and published now, as the router reports its first publication. */
function scheduleSend(harness: ResendHarness, msgId: string, sentAtMs: number) {
    harness.sentAtByMsgId.set(msgId, sentAtMs);
    return harness.owner.schedule({
        message: roomSend(msgId, sentAtMs),
        source: SOURCE,
        senderPrincipalId: ORIGIN,
        notice: 'published'
    });
}

/** Schedules the unreceipted send `msgId` from `source`, sent now, as the router reports a first NOTIFY that threw. */
function scheduleUnpublishedSend(harness: ResendHarness, msgId: string, source: ALInboundMessageRuntime.Source) {
    harness.sentAtByMsgId.set(msgId, START_MS);
    harness.sourceByMsgId.set(msgId, source);
    return harness.owner.schedule({
        message: { ...roomSend(msgId, START_MS), delivery: { reliability: 'at-least-once', ack: 'none' } },
        source,
        senderPrincipalId: ORIGIN,
        notice: 'transport-failed'
    });
}

/**
 * Schedules the receipted send `msgId` from `originPeerId`, sent and published now, to fill the schedule's capacity.
 * The schedule keys and bounds an entry by its message's sender, not by its source.
 */
function scheduleFrom(harness: ResendHarness, originPeerId: string, msgId: string) {
    const message = roomSend(msgId, START_MS);
    return harness.owner.schedule({
        message: { ...message, id: { ...message.id, senderId: originPeerId } },
        source: SOURCE,
        senderPrincipalId: originPeerId,
        notice: 'published'
    });
}

/** One engine pass at the clock's time, and the macrotask after it, so the runnable it started drains. */
async function runPass(harness: ResendHarness): Promise<boolean> {
    const started = await harness.engine.executeOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return started;
}

/** Moves the hand clock to `atMs` and runs passes until one starts nothing. */
async function settleAt(harness: ResendHarness, atMs: number): Promise<void> {
    harness.clock.nowMs = atMs;
    let started = true;
    for (let pass = 0; started && pass < 10; pass += 1) {
        started = await runPass(harness);
    }
}

function republishedAt(harness: ResendHarness, msgId: string): readonly number[] {
    return harness.republications.filter((republication) => republication.msgId === msgId).map(({ atMs }) => atMs);
}

/** How many live-resend events of each outcome the diagnostics sink received. */
function liveResendOutcomeCounts(harness: ResendHarness): Readonly<Record<string, number>> {
    const counts: Record<string, number> = {};
    for (const event of harness.diagnostics) {
        if (event.kind === 'live-resend') {
            counts[event.outcome] = (counts[event.outcome] ?? 0) + 1;
        }
    }
    return counts;
}

describe('the live resend owner on its engine', () => {
    it('republishes nothing before an entry is due, and once at its due time to the recipients the receipt owes', async () => {
        const harness = createHandClockHarness();
        expect(scheduleSend(harness, 'm-1', START_MS)).toBe('scheduled');

        await settleAt(harness, START_MS + INTERVAL_MS - 1);
        expect(harness.republications).toEqual([]);

        await settleAt(harness, START_MS + INTERVAL_MS);
        expect(harness.republications).toEqual([
            { msgId: 'm-1', atMs: START_MS + INTERVAL_MS, recipientPeerIds: ['r1', 'r2'] }
        ]);
    });

    it('republishes every entry due at once in one pass, in the order they were scheduled', async () => {
        // Pins a pass that takes one entry and then waits the engine's 100 ms before the next.
        const harness = createHandClockHarness();
        for (const msgId of ['m-1', 'm-2', 'm-3']) {
            scheduleSend(harness, msgId, START_MS);
        }
        harness.clock.nowMs = START_MS + INTERVAL_MS;

        expect(await runPass(harness)).toBe(true);
        expect(harness.republications.map(({ msgId }) => msgId)).toEqual(['m-1', 'm-2', 'm-3']);
    });

    it('publishes a send whose NOTIFY failed again once, one interval on, to the audience it was admitted to, reading no receipt', async () => {
        // Pins ruling M7 and D16 (a): the room's admitted audience, which the republication cuts, or none with no room.
        const harness = createHandClockHarness();
        expect([
            scheduleUnpublishedSend(harness, 'm-room', SOURCE),
            scheduleUnpublishedSend(harness, 'm-no-room', { ...SOURCE, groupRecipientPeerIds: undefined })
        ]).toEqual(['scheduled', 'scheduled']);

        for (let atMs = START_MS + INTERVAL_MS; atMs < START_MS + LIFETIME_MS; atMs += INTERVAL_MS) {
            await settleAt(harness, atMs);
        }

        expect(harness.republications).toEqual([
            { msgId: 'm-room', atMs: START_MS + INTERVAL_MS, recipientPeerIds: [ORIGIN, 'r1', 'r2'] },
            { msgId: 'm-no-room', atMs: START_MS + INTERVAL_MS, recipientPeerIds: undefined }
        ]);
        expect(harness.receiptReads).toEqual([]);
    });

    it('publishes a send whose NOTIFY failed again while its notice\'s transport keeps throwing, three times', async () => {
        const harness = createHandClockHarness();
        scheduleUnpublishedSend(harness, 'm-1', SOURCE);
        harness.republicationAnswerByMsgId.set('m-1', { outcome: 'transport-failed' });

        for (let atMs = START_MS + INTERVAL_MS; atMs < START_MS + LIFETIME_MS; atMs += INTERVAL_MS) {
            await settleAt(harness, atMs);
        }

        expect(republishedAt(harness, 'm-1')).toEqual([START_MS + 2_000, START_MS + 4_000, START_MS + 6_000]);
    });

    it('schedules a resend refused or owed to nobody live again, and ends an unpublished send at either answer', async () => {
        // Pins the honest counters changing when an entry is scheduled again: only a transport that threw keeps an
        // unpublished send, and a resend reads its receipt afresh whatever its republication answered.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'receipted-refused', START_MS);
        scheduleSend(harness, 'receipted-owed-to-nobody', START_MS);
        scheduleUnpublishedSend(harness, 'unpublished-refused', SOURCE);
        scheduleUnpublishedSend(harness, 'unpublished-owed-to-nobody', SOURCE);
        for (const msgId of ['receipted-refused', 'unpublished-refused']) {
            harness.republicationAnswerByMsgId.set(msgId, { outcome: 'refused' });
        }
        for (const msgId of ['receipted-owed-to-nobody', 'unpublished-owed-to-nobody']) {
            harness.republicationAnswerByMsgId.set(msgId, { outcome: 'owed-to-nobody' });
        }

        for (let atMs = START_MS + INTERVAL_MS; atMs < START_MS + LIFETIME_MS; atMs += INTERVAL_MS) {
            await settleAt(harness, atMs);
        }

        const everyInterval = [START_MS + 2_000, START_MS + 4_000, START_MS + 6_000];
        expect(Object.fromEntries([...harness.republicationAnswerByMsgId.keys()].map((msgId) => [msgId, republishedAt(harness, msgId)])))
            .toEqual({
                'receipted-refused': everyInterval,
                'receipted-owed-to-nobody': everyInterval,
                'unpublished-refused': [START_MS + 2_000],
                'unpublished-owed-to-nobody': [START_MS + 2_000]
            });
    });

    it('refuses a send scheduled before any republication is registered, without throwing', () => {
        const harness = createHandClockHarness(false);
        expect(scheduleSend(harness, 'm-1', START_MS)).toBe('no-republication');
    });

    it('schedules nothing for a path the router does not report, nor for a send whose policy throws, and never throws', async () => {
        // Pins a throw into the router's delivery work, which would fail it and run the topic's handlers again.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const harness = createHandClockHarness();
        harness.failNextPolicy.add('m-1');

        expect([harness.owner.schedule(undefined), scheduleSend(harness, 'm-1', START_MS)]).toEqual(['not-covered', 'failed']);
        await settleAt(harness, START_MS + INTERVAL_MS);
        expect(harness.republications).toEqual([]);
    });

    it('republishes nothing for a send the inbound store no longer holds, and does not schedule it again', async () => {
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-1', START_MS);
        harness.storedSendGone.add('m-1');

        await settleAt(harness, START_MS + INTERVAL_MS);
        await settleAt(harness, START_MS + 2 * INTERVAL_MS);

        expect([harness.republications, harness.receiptReads]).toEqual([[], ['m-1']]);
    });

    it('spends the attempt of a tick whose receipt read or republication rejects, runs the rest of the pass, and stops cleanly', async () => {
        // Pins a failed tick retried at once, dropped, or rejecting the runnable, which would fail the engine's stop.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const harness = createHandClockHarness();
        for (const msgId of ['read-fails', 'republish-fails', 'ok']) {
            scheduleSend(harness, msgId, START_MS);
        }
        harness.failNextReceiptRead.add('read-fails');
        harness.failNextRepublication.add('republish-fails');

        for (let atMs = START_MS + INTERVAL_MS; atMs < START_MS + LIFETIME_MS; atMs += INTERVAL_MS) {
            await settleAt(harness, atMs);
        }

        const ticks = [START_MS + 2_000, START_MS + 4_000, START_MS + 6_000];
        expect({
            'read-fails': republishedAt(harness, 'read-fails'),
            'republish-fails': republishedAt(harness, 'republish-fails'),
            ok: republishedAt(harness, 'ok')
        }).toEqual({ 'read-fails': ticks.slice(1), 'republish-fails': ticks, ok: ticks });
        expect(harness.taskFailures).toEqual([]);
        await expect(harness.engine.stop()).resolves.toBeUndefined();
    });

    it('holds the 51st entry due at one instant without reading anything for it, and republishes it 20 ms later with its attempts intact', async () => {
        // Pins any resend rate but C3's 50 a second, and the reads a tick the limiter holds would otherwise pay for.
        const harness = createHandClockHarness();
        const msgIds = Array.from({ length: 51 }, (_, index) => `m-${index + 1}`);
        for (const msgId of msgIds) {
            scheduleSend(harness, msgId, START_MS);
        }

        await settleAt(harness, START_MS + INTERVAL_MS);
        expect([harness.republications.length, harness.receiptReads.length, harness.storedSendReads.length])
            .toEqual([50, 50, 50]);
        expect(harness.receiptReads).not.toContain('m-51');
        expect(await runPass(harness)).toBe(false);

        await settleAt(harness, START_MS + INTERVAL_MS + 20);
        for (const atMs of [START_MS + 4_000, START_MS + 4_020, START_MS + 6_000, START_MS + 6_020]) {
            await settleAt(harness, atMs);
        }
        expect(republishedAt(harness, 'm-51')).toEqual([START_MS + 2_020, START_MS + 4_020, START_MS + 6_020]);
    });

    it('runs no tick once disposed and schedules nothing more', async () => {
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-1', START_MS);

        harness.owner.dispose();
        await settleAt(harness, START_MS + INTERVAL_MS);

        expect([harness.republications, harness.receiptReads, scheduleSend(harness, 'm-2', START_MS)]).toEqual([[], [], 'disposed']);
    });

    it('wakes an engine that has idled to its longest wait as soon as an entry it schedules is due', async () => {
        // Pins a schedule that does not tell the engine: after 10 s idle the engine's next pass is at 12.1 s, past the
        // entry's due time of 12 s.
        vi.useFakeTimers();
        vi.setSystemTime(START_MS);
        const harness = createHarness(() => Date.now(), { nowMs: START_MS });
        harness.engine.start();
        await vi.advanceTimersByTimeAsync(10_000);

        scheduleSend(harness, 'm-1', Date.now());
        await vi.advanceTimersByTimeAsync(INTERVAL_MS + 5);

        expect(republishedAt(harness, 'm-1')).toEqual([START_MS + 12_000]);
        await harness.engine.stop();
    });

    it('wakes a started engine for the entry the limiter held as soon as the next token is due', async () => {
        // Pins a held pass that tells nobody: the engine's next pass after one that started work is 100 ms on.
        vi.useFakeTimers();
        vi.setSystemTime(START_MS);
        const harness = createHarness(() => Date.now(), { nowMs: START_MS });
        harness.engine.start();
        for (let index = 1; index <= 51; index += 1) {
            scheduleSend(harness, `m-${index}`, START_MS);
        }

        await vi.advanceTimersByTimeAsync(INTERVAL_MS + 25);

        expect([harness.republications.length, republishedAt(harness, 'm-51')]).toEqual([51, [START_MS + 2_020]]);
        await harness.engine.stop();
    });
});

describe('what the live resend owner reports at the diagnostics sink', () => {
    it('reports each copy published, with the recipients the republication published it to, of both entry kinds', async () => {
        // Pins a republication counted without its recipients, or one of the two entry kinds left uncounted.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-receipted', START_MS);
        scheduleUnpublishedSend(harness, 'm-room', SOURCE);
        scheduleUnpublishedSend(harness, 'm-no-room', { ...SOURCE, groupRecipientPeerIds: undefined });

        await settleAt(harness, START_MS + INTERVAL_MS);

        expect(harness.diagnostics).toEqual([
            { kind: 'live-resend', outcome: 'republished', recipientCount: 2 },
            { kind: 'live-resend', outcome: 'republished', recipientCount: 3 },
            { kind: 'live-resend', outcome: 'republished', recipientCount: 0 }
        ]);
    });

    it('reports a republication with the recipients the router published it to, not those the tick named', async () => {
        // Pins a copy counted for a recipient whose session went away, whom the router cut and wrote nothing.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-1', START_MS);
        harness.republicationAnswerByMsgId.set('m-1', { outcome: 'published', recipientCount: 1 });

        await settleAt(harness, START_MS + INTERVAL_MS);

        expect([harness.republications.map(({ recipientPeerIds }) => recipientPeerIds), harness.diagnostics]).toEqual([
            [['r1', 'r2']],
            [{ kind: 'live-resend', outcome: 'republished', recipientCount: 1 }]
        ]);
    });

    it('reports nothing for a republication refused at authorization or owed to nobody live, of both entry kinds', async () => {
        // Pins a resend that wrote nobody a copy counted as a republication, or as a failure.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'receipted-refused', START_MS);
        scheduleSend(harness, 'receipted-owed-to-nobody', START_MS);
        scheduleUnpublishedSend(harness, 'unpublished-refused', SOURCE);
        scheduleUnpublishedSend(harness, 'unpublished-owed-to-nobody', SOURCE);
        harness.republicationAnswerByMsgId.set('receipted-refused', { outcome: 'refused' });
        harness.republicationAnswerByMsgId.set('unpublished-refused', { outcome: 'refused' });
        harness.republicationAnswerByMsgId.set('receipted-owed-to-nobody', { outcome: 'owed-to-nobody' });
        harness.republicationAnswerByMsgId.set('unpublished-owed-to-nobody', { outcome: 'owed-to-nobody' });

        await settleAt(harness, START_MS + INTERVAL_MS);

        expect([harness.republications.length, harness.diagnostics]).toEqual([4, []]);
    });

    it('reports a tick whose read or republication threw, or whose notice\'s transport threw again, as failed', async () => {
        // Pins a copy nobody was written counted as republished, or a failed tick reported as nothing.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const harness = createHandClockHarness();
        scheduleSend(harness, 'read-fails', START_MS);
        scheduleSend(harness, 'receipted-transport-fails', START_MS);
        scheduleUnpublishedSend(harness, 'republish-fails', SOURCE);
        scheduleUnpublishedSend(harness, 'unpublished-transport-fails', SOURCE);
        harness.failNextReceiptRead.add('read-fails');
        harness.failNextRepublication.add('republish-fails');
        harness.republicationAnswerByMsgId.set('receipted-transport-fails', { outcome: 'transport-failed' });
        harness.republicationAnswerByMsgId.set('unpublished-transport-fails', { outcome: 'transport-failed' });

        await settleAt(harness, START_MS + INTERVAL_MS);

        expect(liveResendOutcomeCounts(harness)).toEqual({ failed: 4 });
    });

    it('reports each pass the rate limiter held with an entry due, once', async () => {
        // Pins a held pass that reports nothing, or one reported per entry it left waiting.
        const harness = createHandClockHarness();
        for (let index = 1; index <= 51; index += 1) {
            scheduleSend(harness, `m-${index}`, START_MS);
        }

        await settleAt(harness, START_MS + INTERVAL_MS);
        await settleAt(harness, START_MS + INTERVAL_MS + 20);

        expect(liveResendOutcomeCounts(harness)).toEqual({ republished: 51, 'held-pass': 1 });
    });

    it('reports a tick taken more than 1,000 ms after its due time as late, of both entry kinds, and one at 1,000 ms as on time', async () => {
        // Pins the late threshold at another bound, or a late tick of either kind left unreported.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-late', START_MS);
        scheduleUnpublishedSend(harness, 'm-unpublished-late', SOURCE);
        harness.clock.nowMs = START_MS + 1;
        scheduleSend(harness, 'm-on-time', START_MS + 1);

        await settleAt(harness, START_MS + INTERVAL_MS + 1_001);

        expect(liveResendOutcomeCounts(harness)).toEqual({ 'late-resend': 2, republished: 3 });
    });

    it('reports a tick dropped at its entry\'s own deadline, of both entry kinds, and not one dropped for its absent receipt', async () => {
        // Pins every drop counted as one at the deadline, or a deadline drop left unreported.
        const harness = createHandClockHarness();
        scheduleSend(harness, 'm-receipted', START_MS);
        scheduleUnpublishedSend(harness, 'm-unpublished', SOURCE);
        harness.clock.nowMs = START_MS + LIFETIME_MS - INTERVAL_MS;
        scheduleSend(harness, 'm-no-receipt', START_MS + LIFETIME_MS - INTERVAL_MS);
        harness.receiptGone.add('m-no-receipt');

        await settleAt(harness, START_MS + LIFETIME_MS);

        expect([harness.republications, liveResendOutcomeCounts(harness)]).toEqual([
            [],
            { 'late-resend': 2, 'dropped-at-deadline': 2 }
        ]);
    });

    it('reports each send it refused to schedule for a full schedule or bound, or a policy that threw, with the reason', () => {
        // Pins a refused send that reports nothing, or a refusal reported under another reason.
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const harness = createHandClockHarness();
        for (let index = 0; index < 129; index += 1) {
            scheduleSend(harness, `m-${index}`, START_MS);
        }
        harness.failNextPolicy.add('m-policy-fails');
        const refused = [
            scheduleSend(harness, 'm-policy-fails', START_MS),
            scheduleUnpublishedSend(harness, 'm'.repeat(257 - ORIGIN.length), SOURCE),
            harness.owner.schedule({
                message: roomSend('m-member', START_MS),
                source: SOURCE,
                senderPrincipalId: 'p'.repeat(129),
                notice: 'published'
            })
        ];
        for (let origin = 1; origin < 32; origin += 1) {
            for (let index = 0; index < 128; index += 1) {
                scheduleFrom(harness, `origin-${origin}`, `m-${index}`);
            }
        }
        refused.push(scheduleFrom(harness, 'origin-32', 'm-0'));

        expect(refused).toEqual(['failed', 'reference-too-long', 'member-id-too-long', 'full']);
        expect(harness.diagnostics).toEqual([
            { kind: 'live-resend', outcome: 'not-scheduled', reason: 'owner-full' },
            { kind: 'live-resend', outcome: 'not-scheduled', reason: 'failed' },
            { kind: 'live-resend', outcome: 'not-scheduled', reason: 'reference-too-long' },
            { kind: 'live-resend', outcome: 'not-scheduled', reason: 'member-id-too-long' },
            { kind: 'live-resend', outcome: 'not-scheduled', reason: 'full' }
        ]);
    });

    it('reports nothing for a send it schedules, holds already, does not serve, or meets unregistered or disposed', () => {
        // Pins a refusal that is no fault of the schedule, or a schedule that succeeded, reported as not scheduled.
        const harness = createHandClockHarness();
        const unregistered = createHandClockHarness(false);
        const results = [
            scheduleSend(harness, 'm-1', START_MS),
            scheduleSend(harness, 'm-1', START_MS),
            harness.owner.schedule(undefined),
            scheduleSend(unregistered, 'm-1', START_MS)
        ];
        harness.owner.dispose();
        results.push(scheduleSend(harness, 'm-2', START_MS));

        expect(results).toEqual(['scheduled', 'already-scheduled', 'not-covered', 'no-republication', 'disposed']);
        expect([harness.diagnostics, unregistered.diagnostics]).toEqual([[], []]);
    });
});
