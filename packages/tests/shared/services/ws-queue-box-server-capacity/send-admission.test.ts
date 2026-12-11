import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { toALSendStreamKey } from '@shared/al-contracts/publication/to-al-publication-stream-key.ts';
import {
    admitWsQueueBoxServerSend,
    createWsQueueBoxServerSenderCapacityState,
    type WsQueueBoxServerSenderCapacityState
} from '@shared/services/ws-queue-box-server/capacity/admit-ws-queue-box-server-send.ts';
import {
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS,
    type WsQueueBoxServerSenderCapacityLimits
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerSenderTracks } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-sender-tracks.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const T0 = 1_791_883_286_000;
const CONNECTION_PEER_ID = 'connection-peer';
const SIGNAL_TOPIC = 'test.signal';
const ORDERING_TTL_MS = 60 * 60_000;
const THIRTY_MINUTES_MS = 30 * 60_000;
const DATA_HORIZON_MS = THIRTY_MINUTES_MS + 30_000;
const SIGNAL_HORIZON_MS = 60_000;
/** 20 sends a second with a burst of 40: one token every 50 ms. */
const SEND_REFILL_MS = 50;
const KIB = 1024;
const DEFAULTS = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.sender;
const HORIZON_REFUSAL = {
    code: 'capacity',
    limit: 'deadline-horizon',
    message: 'The message names a deadline past the horizon the server keeps a message for.'
};

interface SendInput {
    readonly msgId?: string;
    readonly senderId?: string;
    readonly topicId?: string;
    readonly typeId?: string;
    readonly text?: string;
    readonly createdAtMs?: number;
}

interface AdmitInput {
    readonly message: ALMessage;
    readonly state: WsQueueBoxServerSenderCapacityState;
    readonly nowEpochMs?: number;
    readonly limits?: WsQueueBoxServerSenderCapacityLimits;
}

describe('the WS server sender gate: the three kinds of frame', () => {
    it('passes a control untouched, judging none of its ids and spending nothing', () => {
        const state = createState();
        const control = newALNackControlMessage(
            { v: 4, msgId: 'c'.repeat(200), senderId: 'claimed', ts: T0, traceId: 'trace-sender-gate' },
            toTestALNackPayload({ msgId: 'm'.repeat(200), fromPeerId: 'claimed', toPeerId: 'origin', reason: 'overloaded' })
        );

        expect(admit({ message: control, state }).right).toEqual({ kind: 'control' });
        expect(countSpendableSends(state)).toBe(44);
    });

    it('exempts a signal the predicate accepts and that names no ordering section from the rates, the ledger and the tracks', () => {
        const state = createState();
        const signal = toSend({ topicId: SIGNAL_TOPIC, deadlineAtMs: T0 + 30_000 });

        expect(admit({ message: signal, state }).right).toEqual({ kind: 'exempt-signal', deadlineAtMs: T0 + 30_000 });
        expect(countSpendableSends(state)).toBe(44);
        expect(state.ledger.readReport(T0).usage.admissions).toBe(0);
    });

    it('takes a frame labelled as a signal for a data message when the predicate refuses it or it names an ordering key', () => {
        const refusedByPredicate = createState();
        const labelled = toSend({ topicId: 'test.signal-lookalike', deadlineAtMs: T0 + 30_000 });
        expect(admit({ message: labelled, state: refusedByPredicate }).right?.kind).toBe('data');
        expect(refusedByPredicate.ledger.readReport(T0).usage.admissions).toBe(1);

        const ordered = createState();
        const orderedSignal: ALMessage = {
            ...toSend({ topicId: SIGNAL_TOPIC, deadlineAtMs: T0 + 30_000 }),
            ordering: { orderingKey: 'signal-track', seq: 1 }
        };
        expect(admit({ message: orderedSignal, state: ordered }).right?.kind).toBe('data');
        expect(ordered.tracks.getCountAt(T0)).toBe(1);
    });
});

describe('the WS server sender gate: ids and deadlines', () => {
    it('passes a message id or ordering key of 128 characters and refuses one of 129 naming its field, for a data message and an exempt signal', () => {
        for (const topicId of ['room.chat', SIGNAL_TOPIC]) {
            const atLimit = toSend({ topicId, msgId: 'm'.repeat(128), deadlineAtMs: T0 + 30_000 });
            expect(admit({ message: atLimit, state: createState() }).left).toBeUndefined();
            expect(admit({ message: { ...atLimit, id: { ...atLimit.id, msgId: 'm'.repeat(129) } }, state: createState() }).left)
                .toEqual({
                    code: 'capacity',
                    limit: 'id-length',
                    message: 'The message-id is 129 characters, over the limit of 128.'
                });
        }
        const longKey: ALMessage = {
            ...toSend({ deadlineAtMs: T0 + 30_000 }),
            ordering: { orderingKey: 'k'.repeat(129), seq: 1 }
        };
        expect(admit({ message: longKey, state: createState() }).left?.message)
            .toBe('The ordering-key is 129 characters, over the limit of 128.');
    });

    it('counts two ids that differ only in their last character as two live messages', () => {
        const state = createState();
        admit({ message: toSend({ msgId: `${'m'.repeat(127)}a`, deadlineAtMs: T0 + 30_000 }), state });
        admit({ message: toSend({ msgId: `${'m'.repeat(127)}b`, deadlineAtMs: T0 + 30_000 }), state });

        expect(state.ledger.readReport(T0).usage.admissions).toBe(2);
    });

    it('refuses a data message whose deadline lies past 30 minutes and 30 seconds, from each of the three places it may name one', () => {
        const base = toSend({});
        const horizonAtMs = T0 + DATA_HORIZON_MS;
        const named = (deadlineAtMs: number): readonly ALMessage[] => [
            { ...base, constraints: { expiresAtMs: deadlineAtMs } },
            { ...base, qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: deadlineAtMs } } } },
            { ...base, qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: deadlineAtMs - T0 } } } }
        ];

        for (const message of named(horizonAtMs)) {
            expect(admit({ message, state: createState() }).right).toMatchObject({ kind: 'data', deadlineAtMs: horizonAtMs });
        }
        for (const message of named(horizonAtMs + 1)) {
            expect(admit({ message, state: createState() }).left)
                .toEqual(HORIZON_REFUSAL);
        }
    });

    it('refuses a deadline past the date range as a value, throwing nothing and spending nothing', () => {
        const state = createState();
        const message: ALMessage = { ...toSend({}), constraints: { expiresAtMs: 8_640_000_000_000_001 } };

        expect(admit({ message, state }).left).toEqual(HORIZON_REFUSAL);
        expect(countSpendableSends(state)).toBe(44);
    });

    it('holds an exempt signal to 60 seconds, and refuses one that names no deadline, which would live 30 minutes', () => {
        const horizonAtMs = T0 + SIGNAL_HORIZON_MS;

        expect(admit({ message: toSend({ topicId: SIGNAL_TOPIC, deadlineAtMs: horizonAtMs }), state: createState() }).right)
            .toEqual({ kind: 'exempt-signal', deadlineAtMs: horizonAtMs });
        expect(admit({ message: toSend({ topicId: SIGNAL_TOPIC, deadlineAtMs: horizonAtMs + 1 }), state: createState() }).left)
            .toEqual(HORIZON_REFUSAL);
        expect(admit({ message: toSend({ topicId: SIGNAL_TOPIC }), state: createState() }).left)
            .toEqual(HORIZON_REFUSAL);
    });
});

describe('the WS server sender gate: rates and the ledger', () => {
    it('refuses the send that passes 512 KiB of envelope bytes in a burst', () => {
        const state = createState();
        const large = (): ALMessage => toSend({ text: 'x'.repeat(60 * KIB), deadlineAtMs: T0 + 30_000 });
        const admittable = Math.floor(512 * KIB / toUtf8Bytes(large()));

        for (let send = 0; send < admittable; send++) {
            expect(admit({ message: large(), state }).left).toBeUndefined();
        }
        expect(admit({ message: large(), state }).left).toMatchObject({ code: 'capacity', limit: 'send-bytes' });
    });

    it('spends the send rate on a retried copy under the same dedup key and charges the ledger once', () => {
        const state = createState();
        const message = toSend({ deadlineAtMs: T0 + 30_000 });

        admit({ message, state });
        admit({ message, state });

        expect(countSpendableSends(state)).toBe(42);
        expect(state.ledger.readReport(T0).usage.admissions).toBe(1);
    });

    // Ruled 2026-11-29 (caps S7): the admission answers a copy of a live id and sender as a duplicate whatever dedup
    // key, deadline or size it names, and stores nothing for it.
    it('counts copies of a live id under other dedup keys as one live message, at the largest copy\'s bytes', () => {
        const state = createState();
        const withDedup = (dedup: NonNullable<ALMessage['qos']>['dedup'], text: string, deadlineAtMs: number): ALMessage => ({
            ...toSend({ msgId: 'm-1', text, deadlineAtMs }),
            qos: { dedup }
        });
        const first = withDedup({ algo: 'msg-id', opts: { windowMs: 60_000 } }, 'hello', T0 + 1_000);
        const copies = [
            withDedup({ algo: 'msg-id+sender', opts: { windowMs: 60_000 } }, 'hello', T0 + 1_000),
            withDedup({ algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: 'K1' } }, 'hello', T0 + 1_000),
            withDedup({ algo: 'semantic-key', opts: { windowMs: 0, semanticKey: 'K2' } }, 'hello', T0 + 1_000)
        ];

        for (const message of [first, ...copies]) {
            expect(admit({ message, state }).left).toBeUndefined();
        }

        expect(state.ledger.readReport(T0).usage)
            .toMatchObject({ admissions: 1, bytes: Math.max(...[first, ...copies].map(toUtf8Bytes)) });
        expect(countSpendableSends(state)).toBe(40);
        expect(state.ledger.readReport(T0 + 1_000).usage.admissions).toBe(0);
    });

    // A message that names no deadline resolves a later one at each copy, so a later copy of the id raises its charge's
    // deadline though the admission answers it as a duplicate past the sender's dedup window.
    it('charges a later copy of an id that names no deadline once, until its own later deadline', () => {
        const state = createState();
        const copy: ALMessage = { ...toSend({ msgId: 'm-1', text: 'hello' }), qos: { dedup: { algo: 'msg-id', opts: { windowMs: 0 } } } };

        expect(admit({ message: copy, state }).left).toBeUndefined();
        expect(admit({ message: copy, state, nowEpochMs: T0 + 1_000 }).left).toBeUndefined();

        expect(state.ledger.readReport(T0 + THIRTY_MINUTES_MS).usage).toMatchObject({ admissions: 1, bytes: toUtf8Bytes(copy) });
        expect(state.ledger.readReport(T0 + 1_000 + THIRTY_MINUTES_MS).usage.admissions).toBe(0);
    });

    // The gate charges as it decides, before any check past it. A copy that a later check refuses without storing it
    // leaves its charge, so a later copy of that id that is larger or lives longer raises the charge to its own bytes
    // and deadline: the store may hold that copy.
    it('raises the charge of a charged id to a later copy\'s larger bytes and later deadline', () => {
        const copy = (text: string, deadlineAtMs: number): ALMessage => ({
            ...toSend({ msgId: 'm-1', text, deadlineAtMs }),
            qos: { dedup: { algo: 'msg-id', opts: { windowMs: 60_000 } } }
        });
        const state = createState();
        const later = copy('x'.repeat(50 * KIB), T0 + THIRTY_MINUTES_MS);

        expect(admit({ message: copy('hello', T0 + 1_000), state }).left).toBeUndefined();
        expect(admit({ message: later, state, nowEpochMs: T0 + 100 }).left).toBeUndefined();

        expect(state.ledger.readReport(T0 + 100).usage).toMatchObject({ admissions: 1, bytes: toUtf8Bytes(later) });
        expect(state.ledger.readReport(T0 + THIRTY_MINUTES_MS - 1).usage).toMatchObject({ admissions: 1, bytes: toUtf8Bytes(later) });
        expect(state.ledger.readReport(T0 + THIRTY_MINUTES_MS).usage.admissions).toBe(0);
    });

    it('refuses a raise past the live bytes, spending nothing, and keeps the first charge', () => {
        const limits: WsQueueBoxServerSenderCapacityLimits = { ...DEFAULTS, liveBytes: 16 * KIB };
        const state = createState(limits);
        const small = toSend({ msgId: 'm-1', deadlineAtMs: T0 + 30_000 });

        expect(admit({ message: small, state, limits }).left).toBeUndefined();
        expect(admit({ message: toSend({ msgId: 'm-1', text: 'x'.repeat(20 * KIB), deadlineAtMs: T0 + 30_000 }), state, limits }).left)
            .toMatchObject({ code: 'capacity', limit: 'live-bytes' });
        expect(countSpendableSends(state)).toBe(43);
        expect(state.ledger.readReport(T0).usage).toMatchObject({ admissions: 1, bytes: toUtf8Bytes(small) });
    });

    it('charges two ids under one named semantic key as two live messages', () => {
        const state = createState();
        for (const msgId of ['m-1', 'm-2']) {
            admit({
                message: {
                    ...toSend({ msgId, deadlineAtMs: T0 + 30_000 }),
                    qos: { dedup: { algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: 'shared-key' } } }
                },
                state
            });
        }

        expect(state.ledger.readReport(T0).usage.admissions).toBe(2);
    });

    it('charges a data message whose claimed sender id is of any length once, under every dedup mode', () => {
        const claimed = 'c'.repeat(20_000);
        const dedups: readonly NonNullable<ALMessage['qos']>['dedup'][] = [
            { algo: 'msg-id', opts: { windowMs: 60_000 } },
            { algo: 'msg-id+sender', opts: { windowMs: 60_000 } },
            { algo: 'semantic-key', opts: { windowMs: 60_000 } }
        ];

        for (const dedup of dedups) {
            const state = createState();
            const message: ALMessage = { ...toSend({ senderId: claimed, deadlineAtMs: T0 + 30_000 }), qos: { dedup } };

            expect(admit({ message, state }).right?.kind).toBe('data');
            expect(state.ledger.readReport(T0).usage.admissions).toBe(1);
        }
    });

    it('refuses past the live messages, spends no token on that refusal, and admits again at the first message\'s deadline', () => {
        const limits: WsQueueBoxServerSenderCapacityLimits = { ...DEFAULTS, liveMessages: 3 };
        const state = createState(limits);
        for (let send = 0; send < 3; send++) {
            admit({ message: toSend({ deadlineAtMs: T0 + 30_000 + send }), state, limits });
        }
        const sendRateWaitMs = state.sendRate.computeWaitMsAt(T0, 40);
        const sendBytesWaitMs = state.sendBytes.computeWaitMsAt(T0, 512 * KIB);

        expect(admit({ message: toSend({ deadlineAtMs: T0 + 30_000 }), state, limits }).left)
            .toMatchObject({ code: 'capacity', limit: 'live-messages' });
        expect(state.sendRate.computeWaitMsAt(T0, 40)).toBe(sendRateWaitMs);
        expect(state.sendBytes.computeWaitMsAt(T0, 512 * KIB)).toBe(sendBytesWaitMs);

        expect(admit({ message: toSend({ deadlineAtMs: T0 + 60_000 }), state, limits, nowEpochMs: T0 + 29_999 }).left?.limit)
            .toBe('live-messages');
        expect(admit({ message: toSend({ deadlineAtMs: T0 + 60_000 }), state, limits, nowEpochMs: T0 + 30_000 }).left)
            .toBeUndefined();
    });

    it('refuses past the live bytes', () => {
        const limits: WsQueueBoxServerSenderCapacityLimits = { ...DEFAULTS, liveBytes: 128 * KIB };
        const state = createState(limits);
        const large = (): ALMessage => toSend({ text: 'x'.repeat(60 * KIB), deadlineAtMs: T0 + 30_000 });

        expect(admit({ message: large(), state, limits }).left).toBeUndefined();
        expect(admit({ message: large(), state, limits }).left).toBeUndefined();
        expect(admit({ message: large(), state, limits }).left).toMatchObject({ code: 'capacity', limit: 'live-bytes' });
    });
});

describe('the WS server sender gate: stream floors', () => {
    it('admits a send of another stream on its own floor while the session\'s send-rate bucket is empty', () => {
        const state = createState();
        spendSession(state, 'busy.v1');

        expect(admit({ message: toSend({ typeId: 'busy.v1', deadlineAtMs: T0 + 30_000 }), state }).left?.limit).toBe('send-rate');
        expect(admit({ message: toSend({ typeId: 'heartbeat.v1', deadlineAtMs: T0 + 30_000 }), state }).right)
            .toMatchObject({ kind: 'data', path: 'stream' });
    });

    it('admits a send of another stream on its own floor while the session\'s send-bytes bucket is empty', () => {
        const state = createState();
        const large = (): ALMessage => toSend({ typeId: 'bulk.v1', text: 'x'.repeat(60 * KIB), deadlineAtMs: T0 + 30_000 });
        while (admit({ message: large(), state }).left === undefined) {
            // A 60 KiB send is past the stream floor's 32 KiB burst, so each takes the session's buckets until they refuse.
        }

        expect(admit({ message: large(), state }).left?.limit).toBe('send-bytes');
        expect(admit({ message: toSend({ typeId: 'heartbeat.v1', deadlineAtMs: T0 + 30_000 }), state }).right)
            .toMatchObject({ kind: 'data', path: 'stream' });
    });

    it('spends a stream\'s floor first, then the session\'s buckets, and refuses a send neither holds, naming the shorter wait', () => {
        const state = createState();
        const paths = Array.from({ length: 44 }, () => admit({ message: toSend({ deadlineAtMs: T0 + 30_000 }), state }).right);

        expect(paths.map((admission) => admission?.kind === 'data' ? admission.path : undefined))
            .toEqual([...Array<string>(4).fill('stream'), ...Array<string>(40).fill('session')]);
        expect(admit({ message: toSend({ deadlineAtMs: T0 + 30_000 }), state }).left).toEqual({
            code: 'capacity',
            limit: 'send-rate',
            message: `The send-rate limit does not hold a cost of 1 now; it does in ${SEND_REFILL_MS} ms.`
        });
        expect(admit({ message: toSend({ deadlineAtMs: T0 + 30_000 }), state, nowEpochMs: T0 + SEND_REFILL_MS }).right)
            .toMatchObject({ path: 'session' });
    });

    it('takes one path whole: a send the floor\'s bytes cannot hold spends the session\'s two buckets and no floor token', () => {
        const state = createState();
        const large = toSend({ text: 'x'.repeat(40 * KIB), deadlineAtMs: T0 + 30_000 });

        expect(admit({ message: large, state }).right).toMatchObject({ kind: 'data', path: 'session' });
        expect(state.streamSendRate.computeWaitMsAt(toALSendStreamKey(large), T0, 4)).toBe(0);
        expect(state.sendBytes.computeWaitMsAt(T0, 512 * KIB)).toBeGreaterThan(0);
    });

    it('gives the seventeenth live stream no floor and admits it from the session\'s buckets as floorless', () => {
        const state = createState();
        for (let stream = 0; stream < 16; stream++) {
            expect(admit({ message: toSend({ typeId: `stream-${stream}.v1`, deadlineAtMs: T0 + 30_000 }), state }).right)
                .toMatchObject({ path: 'stream' });
        }

        expect(admit({ message: toSend({ typeId: 'stream-16.v1', deadlineAtMs: T0 + 30_000 }), state }).right)
            .toMatchObject({ kind: 'data', path: 'floorless' });
        expect(admit({ message: toSend({ typeId: 'stream-16.v1', deadlineAtMs: T0 + 30_000 }), state, nowEpochMs: T0 + 500 }).right)
            .toMatchObject({ path: 'stream' });
    });

    it('spends neither path for a refused send', () => {
        const state = createState();
        spendSession(state, 'busy.v1');
        const floorWaitMs = state.streamSendRate.computeWaitMsAt(toALSendStreamKey(toSend({ typeId: 'busy.v1' })), T0, 1);

        expect(admit({ message: toSend({ typeId: 'busy.v1', deadlineAtMs: T0 + 30_000 }), state }).left?.limit).toBe('send-rate');
        expect(state.streamSendRate.computeWaitMsAt(toALSendStreamKey(toSend({ typeId: 'busy.v1' })), T0, 1)).toBe(floorWaitMs);
        expect(state.sendRate.computeWaitMsAt(T0, 1)).toBe(SEND_REFILL_MS);
    });

    it('charges floor sends to the unchanged ledger, so 1,000 live messages refuse the last four sends of a run the session bucket alone admits whole', () => {
        // The session bucket alone refuses 4 of the 44 sends at T0, then admits one send each refill to 1,000 live.
        const state = createState();
        const refusals = Array.from({ length: 44 + 960 }, (_, index) =>
            admit({
                message: toSend({ deadlineAtMs: T0 + THIRTY_MINUTES_MS }),
                state,
                nowEpochMs: T0 + Math.max(0, index - 43) * SEND_REFILL_MS
            }).left?.limit);

        expect(refusals.slice(0, 1_000)).toEqual(Array<undefined>(1_000).fill(undefined));
        expect(refusals.slice(1_000)).toEqual(Array<string>(4).fill('live-messages'));
    });

    it('admits the same total as the session bucket alone, but at a bucket edge refuses a different single send', () => {
        // From 0: the session bucket alone is a fraction short of a token for send 43, refuses it, and admits 44.
        const state = createState();
        const sentAtMs = [...Array<number>(4).fill(0), ...Array<number>(40).fill(190), 200];
        const refusals = sentAtMs.map((atMs) => admit({ message: toSend({ deadlineAtMs: T0 + atMs + 1_000 }), state, nowEpochMs: T0 + atMs }).left?.limit);

        expect(refusals).toEqual([...Array<undefined>(44).fill(undefined), 'send-rate']);
    });

    it('lets floor sends fill the ledger with long deadlines, so a sender admits fewer in total than the session bucket alone', () => {
        // The session bucket alone admits 639 sends live 30 minutes, keeps 361 ledger slots, and admits all 1,200 1 s sends.
        const state = createState();
        const longAdmitted = Array.from({ length: 3_000 }, (_, index) =>
            admit({
                message: toSend({ typeId: `stream-${index % 17}.v1`, deadlineAtMs: T0 + index * 10 + THIRTY_MINUTES_MS }),
                state,
                nowEpochMs: T0 + index * 10
            }).left === undefined).filter(Boolean).length;
        const shortRefusals = Array.from({ length: 1_200 }, (_, index) =>
            admit({
                message: toSend({ typeId: 'short.v1', deadlineAtMs: T0 + 30_000 + index * SEND_REFILL_MS + 1_000 }),
                state,
                nowEpochMs: T0 + 30_000 + index * SEND_REFILL_MS
            }).left?.limit);

        expect(longAdmitted).toBe(1_000);
        expect(shortRefusals).toEqual(Array<string>(1_200).fill('live-messages'));
    });

    it('lets a byte-bound sender admit fewer, larger sends than the session bucket alone', () => {
        // The session bucket alone refuses the eighth 63,500-character send and admits the three 16,500-character ones.
        const state = createState();
        const textLengths = [16_000, ...Array<number>(8).fill(63_500), ...Array<number>(3).fill(16_500)];
        const refusals = textLengths.map((length) =>
            admit({ message: toSend({ typeId: 'one.v1', text: 'x'.repeat(length), deadlineAtMs: T0 + 1_000 }), state }).left?.limit
        );

        expect(refusals).toEqual([...Array<undefined>(9).fill(undefined), ...Array<string>(3).fill('send-bytes')]);
    });
});

describe('the WS server sender gate: ordering tracks', () => {
    it('counts 300 ordering keys as 300 tracks and refuses the 257th', () => {
        const state = createState();

        const refused = sendOrdered(state, Array.from({ length: 300 }, (_, index) => ({ orderingKey: `key-${index}`, epoch: 0 })));

        expect(refused.indexOf('tracks')).toBe(256);
        expect(refused.filter((limit) => limit === 'tracks')).toHaveLength(44);
        expect(state.tracks.getCountAt(T0 + 300 * SEND_REFILL_MS)).toBe(256);
    });

    it('counts 300 epochs of one ordering key as 300 tracks and refuses the 257th', () => {
        // One key's epochs share the key's rate track, as in the browser's own check, so 20 a second needs a raised rate.
        const state = createState({ ...DEFAULTS, trackSendRate: { perSecond: 1_000, burst: 1_000 } });

        const refused = sendOrdered(state, Array.from({ length: 300 }, (_, epoch) => ({ orderingKey: 'one-key', epoch })));

        expect(refused.indexOf('tracks')).toBe(256);
        expect(refused.filter((limit) => limit !== undefined)).toHaveLength(44);
    });

    it('forgets a track an hour after its last message, and admits a new track then', () => {
        const state = createState();
        sendOrdered(state, Array.from({ length: 256 }, (_, index) => ({ orderingKey: `key-${index}`, epoch: 0 })));
        const lastSendMs = T0 + 255 * SEND_REFILL_MS;

        expect(admit({ message: toOrderedSend('new-key', 0), state, nowEpochMs: lastSendMs + 1 }).left?.limit).toBe('tracks');
        expect(state.tracks.getCountAt(T0 + ORDERING_TTL_MS)).toBe(255);
        const afterAnHour: ALMessage = { ...toOrderedSend('new-key', 0), constraints: { expiresAtMs: T0 + ORDERING_TTL_MS + 30_000 } };
        expect(admit({ message: afterAnHour, state, nowEpochMs: T0 + ORDERING_TTL_MS }).left).toBeUndefined();
    });

    it('admits a message on a track the sender already holds while it holds its limit of tracks', () => {
        const state = createState();
        sendOrdered(state, Array.from({ length: 256 }, (_, index) => ({ orderingKey: `key-${index}`, epoch: 0 })));
        const nextMs = T0 + 256 * SEND_REFILL_MS;

        expect(admit({ message: toOrderedSend('key-0', 0), state, nowEpochMs: nextMs }).left).toBeUndefined();
        expect(admit({ message: toOrderedSend('key-256', 0), state, nowEpochMs: nextMs + SEND_REFILL_MS }).left?.limit)
            .toBe('tracks');
    });

    it('holds a track used again for an hour from that use, and not one millisecond longer', () => {
        const tracks = new WsQueueBoxServerSenderTracks(ORDERING_TTL_MS);
        const reusedAtMs = T0 + 59 * 60_000;
        tracks.hold('track', T0);
        tracks.hold('track', reusedAtMs);

        expect(tracks.isHeldAt('track', T0 + ORDERING_TTL_MS)).toBe(true);
        expect(tracks.isHeldAt('track', reusedAtMs + ORDERING_TTL_MS - 1)).toBe(true);
        expect(tracks.getCountAt(reusedAtMs + ORDERING_TTL_MS - 1)).toBe(1);
        expect(tracks.isHeldAt('track', reusedAtMs + ORDERING_TTL_MS)).toBe(false);
        expect(tracks.getCountAt(reusedAtMs + ORDERING_TTL_MS)).toBe(0);
    });

    it('holds a track used on a clock that stepped back from the latest use stamped', () => {
        const tracks = new WsQueueBoxServerSenderTracks(ORDERING_TTL_MS);
        tracks.hold('later', T0 + 10_000);
        tracks.hold('stepped-back', T0);

        expect(tracks.isHeldAt('stepped-back', T0 + 10_000 + ORDERING_TTL_MS - 1)).toBe(true);
        expect(tracks.getCountAt(T0 + 10_000 + ORDERING_TTL_MS - 1)).toBe(2);
        expect(tracks.getCountAt(T0 + 10_000 + ORDERING_TTL_MS)).toBe(0);
    });

    it('keys a track on the ordering key, the connection\'s peer id and the epoch, never on the claimed sender id', () => {
        const state = createState();

        admit({ message: toOrderedSend('shared-key', 2, 'claimed-a'), state });
        admit({ message: toOrderedSend('shared-key', 2, 'claimed-b'), state });

        expect(state.tracks.getCountAt(T0)).toBe(1);
        expect(state.tracks.isHeldAt(`shared-key:${CONNECTION_PEER_ID}:2`, T0)).toBe(true);
    });
});

function admit(input: AdmitInput): ReturnType<typeof admitWsQueueBoxServerSend> {
    return admitWsQueueBoxServerSend({
        limits: input.limits ?? DEFAULTS,
        message: input.message,
        effective: normalizeALQosPolicy(input.message).effective,
        connectionPeerId: CONNECTION_PEER_ID,
        nowEpochMs: input.nowEpochMs ?? T0,
        durableEffectTtlMs: THIRTY_MINUTES_MS,
        isExemptSignal: (message) => message.route.topicId === SIGNAL_TOPIC,
        state: input.state
    });
}

function createState(limits: WsQueueBoxServerSenderCapacityLimits = DEFAULTS): WsQueueBoxServerSenderCapacityState {
    return createWsQueueBoxServerSenderCapacityState(limits, ORDERING_TTL_MS, T0);
}

/** Sends one ordered message a track every 50 ms from T0, the send rate's refill, and answers each refusal's limit. */
function sendOrdered(
    state: WsQueueBoxServerSenderCapacityState,
    tracks: readonly { readonly orderingKey: string; readonly epoch: number; }[]
): readonly (string | undefined)[] {
    return tracks.map(({ orderingKey, epoch }, index) =>
        admit({ message: toOrderedSend(orderingKey, epoch), state, nowEpochMs: T0 + index * SEND_REFILL_MS }).left?.limit
    );
}

/** Spends one stream's floor and then the session's whole send-rate burst, at T0. */
function spendSession(state: WsQueueBoxServerSenderCapacityState, typeId: string): void {
    for (let send = 0; send < 44; send++) {
        expect(admit({ message: toSend({ typeId, deadlineAtMs: T0 + 30_000 }), state }).left).toBeUndefined();
    }
}

/** How many sends of the default stream its floor and the session's send-rate bucket would still admit at T0, read without spending. */
function countSpendableSends(state: WsQueueBoxServerSenderCapacityState): number {
    const streamKey = toALSendStreamKey(toSend({}));
    const countHeld = (computeWaitMsAt: (tokens: number) => number): number =>
        Array.from({ length: 41 }, (_, tokens) => tokens).filter((tokens) => computeWaitMsAt(tokens) === 0).length - 1;
    return countHeld((tokens) => state.streamSendRate.computeWaitMsAt(streamKey, T0, tokens)) +
        countHeld((tokens) => state.sendRate.computeWaitMsAt(T0, tokens));
}

function toOrderedSend(orderingKey: string, epoch: number, senderId = 'claimed-sender'): ALMessage {
    return {
        ...toSend({ senderId, deadlineAtMs: T0 + 30_000 }),
        ordering: { orderingKey, epoch, seq: 1 }
    };
}

function toSend(input: SendInput & { readonly deadlineAtMs?: number; }): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: input.createdAtMs ?? T0,
        senderId: input.senderId ?? 'claimed-sender',
        route: { topicId: input.topicId ?? 'room.chat', resourceId: 'resource-1', contextId: 'room' },
        scope: 'room',
        typeId: input.typeId ?? input.topicId ?? 'chat.message.v1',
        resource: { text: input.text ?? 'hello' },
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
    const withId = input.msgId === undefined ? message : { ...message, id: { ...message.id, msgId: input.msgId } };
    return input.deadlineAtMs === undefined ? withId : { ...withId, constraints: { expiresAtMs: input.deadlineAtMs } };
}

function toUtf8Bytes(message: ALMessage): number {
    return new TextEncoder().encode(JSON.stringify(message)).length;
}
