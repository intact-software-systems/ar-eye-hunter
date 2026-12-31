import { describe, expect, it } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationPolicy } from '@shared/al-contracts/publication/al-publication-policy.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { toALPublicationStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import { ALOutboundPublicationStage } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import { RateLimiter } from '@shared/resilience/rate-limiter.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import {
    admitWsQueueBoxServerSend,
    createWsQueueBoxServerSenderCapacityState
} from '@shared/services/ws-queue-box-server/capacity/admit-ws-queue-box-server-send.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

const START_MS = 1_760_000_000_000;
const CADENCE_MS = 100;
const VALUE_BYTES = 100;

interface LiveWorkload {
    readonly streamCount: number;
    /** Every stream publishes one value each time this passes, in the same order every time. */
    readonly publishEveryMs: number;
    readonly ttlMs: number;
    readonly drainMessages: number;
    /** How many streams of one value each, never seen before or after, publish beside the others each time. */
    readonly oneValueStreams: number;
    /**
     * What the carrier takes a second, and at once; the rest it refuses, and the stage is told. Undefined, it takes
     * everything. On `ws-server` the server's own send gate refuses, and the stage is told nothing.
     */
    readonly carrier: { readonly perSecond: number; readonly burst: number; } | 'ws-server' | undefined;
    readonly runMs: number;
}

/** Runs one live channel under the workload and returns how many values of each stream the carrier took. */
async function runLiveChannel(workload: LiveWorkload): Promise<readonly number[]> {
    const clock = { atMs: START_MS };
    const engine = new InboxOutboxEngine({
        nowEpochMs: () => clock.atMs,
        random: () => 0.5,
        reportTaskFailure: (_, error) => {
            throw error;
        }
    });
    const { carrier } = workload;
    const allows = createCarrierGate(carrier);
    const takenCounts = new Map<string, number>();
    const stage = new ALOutboundPublicationStage<string>({
        taskId: 'al-outbound-publication-stage',
        queueEngine: engine,
        clock: { nowMs: () => clock.atMs },
        limits: AL_PUBLICATION_STAGE_LIMITS,
        submit: async (selected) => {
            const taken = selected.filter(({ msg }) => allows(msg, clock.atMs));
            taken.forEach(({ context }) => takenCounts.set(context, (takenCounts.get(context) ?? 0) + 1));
            return carrier === 'ws-server' ? [] : selected.filter((publication) => !taken.includes(publication));
        },
        settle: () => undefined,
        diagnostics: () => undefined
    });
    const policy: ALPublicationPolicy = {
        cadenceMs: CADENCE_MS,
        retainNewest: 1,
        drain: { messages: workload.drainMessages, bytes: 65_536 }
    };
    for (let atMs = 0; atMs < workload.runMs; atMs += CADENCE_MS) {
        clock.atMs = START_MS + atMs;
        if (atMs % workload.publishEveryMs === 0) {
            const oneValueStreamIds = Array.from({ length: workload.oneValueStreams }, (_, index) => `once-${atMs}-${index}`);
            [...oneValueStreamIds, ...toStreamIds(workload)].forEach((streamId) => {
                const msg = createLiveMessage(streamId, clock.atMs + workload.ttlMs);
                const streamKey = toALPublicationStreamKey(msg);
                stage.stage({ msg, streamKey, carrier: 'rtc', policy, bytes: VALUE_BYTES, context: streamId });
            });
        }
        await engine.runOnce();
        await engine.stop();
    }
    return toStreamIds(workload).map((streamId) => takenCounts.get(streamId) ?? 0);
}

/** Whether the workload's carrier takes a message at an instant; the WS server reads one sender's sends under its default limits. */
function createCarrierGate(carrier: LiveWorkload['carrier']): (message: ALMessage, atMs: number) => boolean {
    if (carrier === undefined) {
        return () => true;
    }
    if (carrier !== 'ws-server') {
        const limiter = RateLimiter.initWithTs(carrier.burst * 1_000 / carrier.perSecond, carrier.burst, START_MS);
        return (_, atMs) => limiter.allowAt(atMs);
    }
    const limits = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender;
    const state = createWsQueueBoxServerSenderCapacityState(limits, 3_600_000, START_MS);
    return (message, atMs) =>
        admitWsQueueBoxServerSend({
            limits,
            message,
            effective: normalizeALQosPolicy(message).effective,
            connectionPeerId: message.id.senderId,
            nowEpochMs: atMs,
            durableEffectTtlMs: 1_800_000,
            isExemptSignal: () => false,
            waitsForRoom: false,
            state
        }).right !== undefined;
}

function toStreamIds({ streamCount }: LiveWorkload): readonly string[] {
    return Array.from({ length: streamCount }, (_, index) => `entity-${index}`);
}

function createLiveMessage(streamId: string, expiresAtMs: number): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: START_MS,
        senderId: 'self',
        route: { topicId: 'arena', resourceId: streamId, contextId: 'room-1' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' },
        typeId: 'arena.pose.v1',
        resource: {}
    });
    return { ...message, constraints: { expiresAtMs } };
}

describe('ALOutboundPublicationStage fairness across the streams of one live channel', () => {
    // Ten values leave in each 2 s round, so a turn of all streams takes a round for every ten of them.
    it.each([
        { streamCount: 2, runMs: 20_000, turns: 10 },
        { streamCount: 60, runMs: 60_000, turns: 5 },
        { streamCount: 80, runMs: 80_000, turns: 5 },
        { streamCount: 100, runMs: 100_000, turns: 5 },
        { streamCount: 200, runMs: 120_000, turns: 3 }
    ])(
        'gives each of $streamCount streams its turn when values expire before the drain budget reaches them',
        async ({ streamCount, runMs, turns }) => {
            const counts = await runLiveChannel({
                streamCount,
                publishEveryMs: 2_000,
                ttlMs: 1_000,
                drainMessages: 1,
                oneValueStreams: 0,
                carrier: undefined,
                runMs
            });

            expect(Math.min(...counts), counts.join(' ')).toBeGreaterThanOrEqual(turns - 1);
            expect(Math.max(...counts), counts.join(' ')).toBeLessThanOrEqual(turns + 1);
        }
    );

    it.each([
        { shape: 'the drain budget holds every stream', drainMessages: 64, publishEveryMs: 100, burst: 20 },
        { shape: 'the drain budget holds a part of them', drainMessages: 30, publishEveryMs: 100, burst: 20 },
        { shape: 'the streams publish once a second', drainMessages: 64, publishEveryMs: 1_000, burst: 40 }
    ])('gives every stream a share of a carrier that takes 20 values a second while $shape', async (shape) => {
        const { drainMessages, publishEveryMs, burst } = shape;
        const counts = await runLiveChannel({
            streamCount: 40,
            publishEveryMs,
            ttlMs: 1_000,
            drainMessages,
            oneValueStreams: 0,
            carrier: { perSecond: 20, burst },
            runMs: 60_000
        });

        // The carrier takes about 1,200 values in the minute, 30 for each of the 40 streams.
        expect(Math.min(...counts), counts.join(' ')).toBeGreaterThanOrEqual(29);
        expect(Math.max(...counts), counts.join(' ')).toBeLessThanOrEqual(32);
    });

    // The stage holds 64 streams at once, fewer than publish here.
    it.each([80, 100, 200].flatMap((streamCount) => [
        { streamCount, drainMessages: 1, carrier: undefined, sentPerSecond: 10 },
        { streamCount, drainMessages: 30, carrier: undefined, sentPerSecond: 300 },
        { streamCount, drainMessages: 64, carrier: undefined, sentPerSecond: 640 },
        { streamCount, drainMessages: 1, carrier: { perSecond: 20, burst: 20 }, sentPerSecond: 10 },
        { streamCount, drainMessages: 30, carrier: { perSecond: 20, burst: 20 }, sentPerSecond: 20 },
        { streamCount, drainMessages: 64, carrier: { perSecond: 20, burst: 20 }, sentPerSecond: 20 }
    ]))(
        'gives each of $streamCount streams its share of $sentPerSecond values a second with a drain of $drainMessages and a limit of $carrier.perSecond on the carrier',
        async ({ streamCount, drainMessages, carrier, sentPerSecond }) => {
            const runMs = 60_000;
            const counts = await runLiveChannel({
                streamCount,
                publishEveryMs: CADENCE_MS,
                ttlMs: 1_000,
                drainMessages,
                oneValueStreams: 0,
                carrier,
                runMs
            });

            const share = sentPerSecond * runMs / 1_000 / streamCount;
            expect(Math.min(...counts), counts.join(' ')).toBeGreaterThanOrEqual(Math.floor(share) - 1);
            expect(Math.max(...counts), counts.join(' ')).toBeLessThanOrEqual(Math.ceil(share) + 1);
        }
    );

    // The server takes 20 sends a second of a session and 2 more of its stream floor, and answers the page nothing in time.
    it.each([40, 64, 100].flatMap((streamCount) => [
        { streamCount, drainMessages: 64, publishEveryMs: 1_000 },
        { streamCount, drainMessages: 64, publishEveryMs: 100 },
        { streamCount, drainMessages: 8, publishEveryMs: 1_000 },
        { streamCount, drainMessages: 8, publishEveryMs: 100 }
    ]))(
        'leaves none of $streamCount streams without values the WS server takes, one each $publishEveryMs ms and a drain of $drainMessages',
        async ({ streamCount, drainMessages, publishEveryMs }) => {
            const counts = await runLiveChannel({
                streamCount,
                publishEveryMs,
                ttlMs: 1_000,
                drainMessages,
                oneValueStreams: 0,
                carrier: 'ws-server',
                runMs: 60_000
            });

            const evenShare = counts.reduce((sum, count) => sum + count, 0) / streamCount;
            expect(evenShare).toBeGreaterThan(10);
            expect(Math.min(...counts), counts.join(' ')).toBeGreaterThanOrEqual(evenShare / 4);
        }
    );

    // A lasting stream waits behind at most 50 others while the stage has room, and behind 63 once it is full.
    it.each([
        { oneValueStreams: 5, leastTurns: 20 },
        { oneValueStreams: 20, leastTurns: 18 }
    ])(
        'gives lasting streams their turns beside a flood of $oneValueStreams new streams of one value each an opportunity',
        async ({ oneValueStreams, leastTurns }) => {
            const counts = await runLiveChannel({
                streamCount: 5,
                publishEveryMs: 100,
                ttlMs: 1_000,
                drainMessages: 1,
                oneValueStreams,
                carrier: undefined,
                runMs: 120_000
            });

            expect(Math.min(...counts), counts.join(' ')).toBeGreaterThanOrEqual(leastTurns);
        }
    );
});
