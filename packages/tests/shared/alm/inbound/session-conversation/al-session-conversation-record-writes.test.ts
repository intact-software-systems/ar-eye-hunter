import { describe, expect, it } from 'vitest';

import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { decodeALInboundOrderingSnapshot } from '@shared/alm/inbound/al-inbound-ordering-validation.ts';
import {
    toALSessionArmedConversation,
    toALSessionGapTerms,
    type ALSessionConversation
} from '@shared/alm/inbound/session-conversation/al-session-conversation.ts';
import {
    computeALSessionArrival,
    computeALSessionDue
} from '@shared/alm/inbound/session-conversation/compute-al-session-conversation.ts';
import {
    computeALSessionTelling,
    toALSessionClaimedConversation,
    toALSessionDropped,
    toALSessionToldConversation,
    type ALSessionDropped
} from '@shared/alm/inbound/session-conversation/compute-al-session-telling.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

// Every write a session makes to a conversation's record, applied in seeded random order, must leave a record its own
// decoder reads. RECORD_WRITES_SEEDS=<n> runs n seeds from RECORD_WRITES_FIRST_SEED instead of the committed ones.
const COMMITTED_SEEDS = Array.from({ length: 200 }, (_, index) => index + 1);
const SEEDS = process.env['RECORD_WRITES_SEEDS'] === undefined
    ? COMMITTED_SEEDS
    : Array.from(
        { length: Number(process.env['RECORD_WRITES_SEEDS']) },
        (_, index) => index + Number(process.env['RECORD_WRITES_FIRST_SEED'] ?? 1)
    );
const STEPS = 60;
const NAME = { orderingKey: 'chat', senderId: 'sender', epoch: 1 };
const CARRIERS: readonly ALDeliveryCarrier[] = ['ws', 'rtc'];
const DROP_REASONS: readonly ALSessionDropped['reason'][] = [
    'held-message-replaced',
    'held-message-refused',
    'delivery-unfinished'
];

interface World {
    readonly draw: () => number;
    record: ALSessionConversation | undefined;
    nowMs: number;
    completedThrough: number;
    topSeq: number;
}

describe('a session record under every write a session makes to it', () => {
    it.each(SEEDS)('with seed %i, decodes after each write', (seed) => {
        const world: World = { draw: createSeededRandom(seed), record: undefined, nowMs: 0, completedThrough: 0, topSeq: 0 };
        const trace: string[] = [];
        for (let step = 0; step < STEPS; step += 1) {
            trace.push(applyWrite(world));
            if (world.record !== undefined) {
                const record = JSON.stringify(world.record);
                expect(() => decodeALInboundOrderingSnapshot(JSON.parse(record)), trace.join('\n')).not.toThrow();
            }
        }
    });
});

function applyWrite(world: World): string {
    const choice = world.draw();
    if (choice < 0.35) {
        return arrive(world);
    }
    if (choice < 0.55) {
        return look(world);
    }
    if (choice < 0.7) {
        return drop(world);
    }
    if (choice < 0.85) {
        return tell(world);
    }
    if (choice < 0.92) {
        world.completedThrough = Math.max(world.completedThrough, pick(world, world.record?.lastContiguousSeq ?? 0));
        return `complete through ${world.completedThrough}`;
    }
    world.record = undefined;
    return 'evict';
}

function arrive(world: World): string {
    const seq = 1 + pick(world, world.topSeq + 3);
    // The ordering observation takes a copy at or below the position, or one held already, as a duplicate.
    if (world.record !== undefined && (seq <= world.record.lastContiguousSeq || world.record.bufferedSeqs.includes(seq))) {
        return `arrive ${seq}: duplicate`;
    }
    const priorSeq = world.draw() < 0.2 ? undefined : pick(world, seq - 1);
    const carrier = CARRIERS[pick(world, 1)]!;
    const message = { senderId: 'sender', msgId: `m${seq}-${world.nowMs}` };
    world.nowMs += pick(world, 500);
    world.topSeq = Math.max(world.topSeq, seq);
    const step = computeALSessionArrival({
        conversation: world.record,
        name: NAME,
        copy: {
            seq,
            priorSeq,
            expiresAtMs: world.nowMs + 1 + pick(world, 20_000),
            carrier,
            message,
            stored: world.draw() < 0.8
        },
        completedThrough: world.completedThrough,
        startOwed: world.draw() < 0.3,
        brokenThrough: null,
        liveHeldWaitedSeqs: toLiveHeld(world),
        nowMs: world.nowMs
    });
    if (step.status === 'resync-required') {
        return `arrive ${seq} after ${priorSeq}: resync`;
    }
    const terms = toALSessionGapTerms({ message, carrier, ask: null, nowMs: world.nowMs, stretch: 1 });
    world.record = toALSessionArmedConversation(step.next, step.openedGaps, terms);
    return `arrive ${seq} after ${priorSeq}: ${step.status}`;
}

function look(world: World): string {
    if (world.record === undefined) {
        return 'look: no record';
    }
    world.nowMs += pick(world, 15_000);
    const maySkip = world.draw() < 0.8;
    const step = computeALSessionDue({
        handedUnrecorded: [],
        conversation: world.record,
        liveHeldWaitedSeqs: toLiveHeld(world),
        completedThrough: world.completedThrough,
        carrier: CARRIERS[pick(world, 1)]!,
        maySkip,
        nowMs: world.nowMs
    });
    world.record = step.next;
    return `look at ${world.nowMs}${maySkip ? '' : ', may not skip'}`;
}

function drop(world: World): string {
    // A copy a completion reached has no slot left to drop.
    const seq = world.completedThrough + 1 + pick(world, world.topSeq - world.completedThrough - 1);
    if (world.record === undefined || seq > world.topSeq) {
        return 'drop: nothing to drop';
    }
    const reason = DROP_REASONS[pick(world, DROP_REASONS.length - 1)]!;
    world.record = toALSessionDropped(world.record, {
        dropped: [{ seq, message: { senderId: 'sender', msgId: `m${seq}` } }],
        reason,
        carrier: CARRIERS[pick(world, 1)]!
    });
    return `drop ${seq} ${reason}`;
}

function tell(world: World): string {
    if (world.record === undefined) {
        return 'tell: no record';
    }
    const workerId = `lane-${pick(world, 1)}`;
    const telling = computeALSessionTelling({
        conversation: world.record,
        completedThrough: world.completedThrough,
        buffered: [],
        workerId,
        nowMs: world.nowMs
    });
    if (telling.kind !== 'tell') {
        return `tell: ${telling.kind}`;
    }
    const told = world.draw() < 0.5;
    world.record = told
        ? toALSessionToldConversation(world.record, telling.notices, world.nowMs)
        : toALSessionClaimedConversation(world.record, telling.notices, { workerId, untilMs: world.nowMs + 5_000 });
    return `${told ? 'told' : 'claimed'} ${telling.notices.map((each) => `${each.fromSeq}-${each.throughSeq}`).join(',')}`;
}

/** The held copies whose slot is still live, each waiting on the sequence before it. */
function toLiveHeld(world: World): Readonly<Record<number, number>> {
    const held = (world.record?.bufferedSeqs ?? []).filter(() => world.draw() < 0.7);
    return Object.fromEntries(held.map((seq) => [seq, seq - 1]));
}

/** A whole number from 0 through `most`. */
function pick(world: World, most: number): number {
    return Math.floor(world.draw() * (Math.max(0, most) + 1));
}
