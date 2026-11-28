import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALQosPolicyRequest } from '@shared/al-contracts/al-policy.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/normalize-al-qos-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type { ALReceiptRecordOpening } from '@shared/alm/receipt-record/al-receipt-record-rows.ts';
import type { ALReceiptRecord } from '@shared/alm/receipt-record/al-receipt-record.ts';
import {
    computeWsQueueBoxServerLiveResendEntry,
    type WsQueueBoxServerLiveResendEntry
} from '@shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-entry.ts';
import { computeWsQueueBoxServerLiveResendTick } from '@shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-tick.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const PUBLISHED_AT_MS = 1_800_000_000_000;
const LIFETIME_MS = 10_000;
const ORIGIN = 'origin';
const SOURCE: ALInboundMessageRuntime.Source = {
    kind: 'ws-client',
    peerId: ORIGIN,
    authenticatedScope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId },
    groupRecipientPeerIds: [ORIGIN, 'r1', 'r2']
};

/** A receipted at-least-once room broadcast from the origin, published now and living `LIFETIME_MS`. */
function roomSend(overrides: Partial<ALMessage> = {}): ALMessage {
    return {
        id: { v: 4, msgId: 'm-1', ts: PUBLISHED_AT_MS, senderId: ORIGIN, traceId: 'trace-live-resend' },
        route: { topicId: 'room.notification', resourceId: 'resource', contextId: ROOM.groupId },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM },
        constraints: { expiresAtMs: PUBLISHED_AT_MS + LIFETIME_MS },
        delivery: { reliability: 'at-least-once', ack: 'receiver' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' },
        ...overrides
    };
}

/** A receipted room send that asks its own QoS on the wire, as a sender may. */
function roomSendAsking(qos: ALQosPolicyRequest): ALMessage {
    return roomSend({ qos });
}

/** The entry the server schedules for `message` from `source`, under the policy it normalises for it, or why none. */
function scheduleFrom(source: ALInboundMessageRuntime.Source | undefined, message: ALMessage, senderPrincipalId = ORIGIN) {
    return computeWsQueueBoxServerLiveResendEntry(
        { message, source, senderPrincipalId },
        normalizeALQosPolicy(message).effective,
        PUBLISHED_AT_MS
    );
}

function scheduleFor(message: ALMessage) {
    return scheduleFrom(SOURCE, message);
}

function entry(overrides: Partial<WsQueueBoxServerLiveResendEntry> = {}): WsQueueBoxServerLiveResendEntry {
    return {
        ref: { originPeerId: ORIGIN, msgId: 'm-1' },
        senderPrincipalId: ORIGIN,
        dueAtMs: PUBLISHED_AT_MS + 2_000,
        intervalMs: 2_000,
        attemptsLeft: 3,
        deadlineAtMs: PUBLISHED_AT_MS + LIFETIME_MS,
        ...overrides
    };
}

function opening(overrides: Partial<ALReceiptRecordOpening> = {}): ALReceiptRecordOpening {
    return {
        originPeerId: ORIGIN,
        msgId: 'm-1',
        traceId: 'trace-live-resend',
        expectedRecipientPeerIds: ['r1', 'r2'],
        neverSentRecipientPeerIds: [],
        snapshotVersion: 7,
        deadlineAtMs: PUBLISHED_AT_MS + LIFETIME_MS,
        ...overrides
    };
}

function openView(
    headOpening: ALReceiptRecordOpening,
    tally: Partial<ALReceiptRecord.View['tally']> = {}
): ALReceiptRecord.View {
    return {
        head: { phase: 'open', opening: headOpening },
        tally: { confirmedRecipientPeerIds: [], outsideAudienceRecipientPeerIds: [], complete: false, ...tally }
    };
}

describe('which first live publication the server schedules a resend for', () => {
    it('schedules a receipted send with the default policy one ACK timeout after its publication, three times', () => {
        expect(scheduleFor(roomSend()).right).toEqual({
            ref: { originPeerId: ORIGIN, msgId: 'm-1' },
            senderPrincipalId: ORIGIN,
            dueAtMs: PUBLISHED_AT_MS + 2_000,
            intervalMs: 2_000,
            attemptsLeft: 3,
            deadlineAtMs: PUBLISHED_AT_MS + LIFETIME_MS
        });
    });

    it('never resends sooner than 2 s apart nor more than three times, whatever the sender asks', () => {
        // Pins D14: a sender asking 1 ms and 8 retries would have the server resend it nine times in a few ms.
        const asked = roomSendAsking({
            ack: { algo: 'receiver', opts: { timeoutMs: 1 } },
            retry: { algo: 'exp-backoff', opts: { maxAttempts: 8 } }
        });
        expect(scheduleFor(asked).right).toMatchObject({ dueAtMs: PUBLISHED_AT_MS + 2_000, intervalMs: 2_000, attemptsLeft: 3 });
    });

    it('keeps a longer ACK timeout and fewer retries that the sender asks', () => {
        const asked = roomSend({
            constraints: { expiresAtMs: PUBLISHED_AT_MS + 30_000 },
            qos: {
                ack: { algo: 'receiver', opts: { timeoutMs: 10_000 } },
                retry: { algo: 'exp-backoff', opts: { maxAttempts: 1 } }
            }
        });
        expect(scheduleFor(asked).right).toMatchObject({ dueAtMs: PUBLISHED_AT_MS + 10_000, intervalMs: 10_000, attemptsLeft: 1 });
    });

    it('counts the interval in whole milliseconds when a server topic\'s timeout has a fraction', () => {
        // Pins a fractional due time, which the engine refuses as a wake time and would throw into the router.
        const message = roomSend();
        const effective = normalizeALQosPolicy(message).effective;
        const fractional = { ...effective, ack: { ...effective.ack, opts: { timeoutMs: 2_500.5 } } };
        expect(computeWsQueueBoxServerLiveResendEntry({ message, source: SOURCE, senderPrincipalId: ORIGIN }, fractional, PUBLISHED_AT_MS).right)
            .toMatchObject({ dueAtMs: PUBLISHED_AT_MS + 2_501, intervalMs: 2_501 });
    });

    it('schedules nothing for a send the resend does not cover', () => {
        // Pins a best-effort, unreceipted or hop-receipted send, or one whose own wait is off, being resent.
        const uncovered = {
            'best-effort': roomSend({ delivery: { reliability: 'best-effort', ack: 'none' } }),
            'no receipt': roomSend({ delivery: { reliability: 'at-least-once', ack: 'none' } }),
            'hop receipt': roomSendAsking({ ack: { algo: 'hop' } }),
            'no ACK timeout': roomSendAsking({ ack: { algo: 'receiver', opts: { timeoutMs: 0 } } }),
            'no retry algorithm': roomSendAsking({ retry: { algo: 'none' } }),
            'no retries': roomSendAsking({ retry: { algo: 'exp-backoff', opts: { maxAttempts: 0 } } }),
            'first resend at the deadline': roomSend({ constraints: { expiresAtMs: PUBLISHED_AT_MS + 2_000 } })
        };
        const results = Object.fromEntries(
            Object.entries(uncovered).map(([name, message]) => [name, scheduleFor(message).left])
        );
        expect(results).toEqual({
            'best-effort': 'not-covered',
            'no receipt': 'not-covered',
            'hop receipt': 'not-covered',
            'no ACK timeout': 'not-covered',
            'no retry algorithm': 'not-covered',
            'no retries': 'not-covered',
            'first resend at the deadline': 'not-covered'
        });
    });

    it('schedules nothing for a send whose source captured no room audience or is not a WS client', () => {
        // Pins a send with no room, which part B republishes only after a failed NOTIFY, being resent here.
        const noRoom: ALInboundMessageRuntime.Source = { ...SOURCE, groupRecipientPeerIds: undefined };
        const rtcPeer: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: ORIGIN, groupRecipientPeerIds: ['r1'] };
        expect([noRoom, rtcPeer, undefined].map((source) => scheduleFrom(source, roomSend()).left))
            .toEqual(['not-covered', 'not-covered', 'not-covered']);
    });

    it('refuses a reference longer than 256 UTF-16 code units and schedules one of 256', () => {
        // Pins the memory bound: a message id is the sender's string, and 4,096 unbounded keys could hold megabytes.
        const withMsgIdOf = (length: number) => roomSend({ id: { ...roomSend().id, msgId: 'm'.repeat(length) } });
        const longest = 256 - ORIGIN.length;
        expect([scheduleFor(withMsgIdOf(longest)).left, scheduleFor(withMsgIdOf(longest + 1)).left])
            .toEqual([undefined, 'reference-too-long']);
    });

    it('refuses a sender\'s member id longer than 128 UTF-16 code units and schedules one of 128', () => {
        // Pins the memory bound on the member each entry carries for D1's check.
        expect([scheduleFrom(SOURCE, roomSend(), 'p'.repeat(128)).left, scheduleFrom(SOURCE, roomSend(), 'p'.repeat(129)).left])
            .toEqual([undefined, 'member-id-too-long']);
    });
});

describe('one tick of a scheduled resend', () => {
    const TICK_AT_MS = PUBLISHED_AT_MS + 2_000;

    it('drops an entry whose receipt has ended or is absent', () => {
        const ended: ALReceiptRecord.View = {
            head: {
                phase: 'timed-out',
                opening: opening(),
                confirmedRecipientPeerIds: ['r1'],
                outsideAudienceRecipientPeerIds: [],
                endedAtEpochMs: TICK_AT_MS
            },
            tally: { confirmedRecipientPeerIds: ['r1'], outsideAudienceRecipientPeerIds: [], complete: false }
        };
        expect([
            computeWsQueueBoxServerLiveResendTick(entry(), ended, TICK_AT_MS),
            computeWsQueueBoxServerLiveResendTick(entry(), undefined, TICK_AT_MS)
        ]).toEqual([{ kind: 'drop' }, { kind: 'drop' }]);
    });

    it('resends to the expected recipients the receipt has not confirmed, and schedules the next one interval on', () => {
        const view = openView(opening(), { confirmedRecipientPeerIds: ['r1'] });
        expect(computeWsQueueBoxServerLiveResendTick(entry(), view, TICK_AT_MS)).toEqual({
            kind: 'resend',
            recipientPeerIds: ['r2'],
            next: entry({ dueAtMs: TICK_AT_MS + 2_000, attemptsLeft: 2 })
        });
    });

    it('counts the next resend from a late tick\'s own time', () => {
        // Pins two resends closer than one interval after a tick that a backlog or the rate limit held.
        const lateAtMs = TICK_AT_MS + 700;
        const view = openView(opening(), { confirmedRecipientPeerIds: ['r1'] });
        expect(computeWsQueueBoxServerLiveResendTick(entry(), view, lateAtMs)).toMatchObject({
            next: { dueAtMs: lateAtMs + 2_000, attemptsLeft: 2 }
        });
    });

    it('owes nothing to a recipient the record names never sent or counted outside', () => {
        const view = openView(
            opening({ expectedRecipientPeerIds: ['r1', 'r2', 'r3', 'r4'], neverSentRecipientPeerIds: ['r3'] }),
            { confirmedRecipientPeerIds: ['r1'], outsideAudienceRecipientPeerIds: ['r4'] }
        );
        expect(computeWsQueueBoxServerLiveResendTick(entry(), view, TICK_AT_MS)).toMatchObject({
            kind: 'resend',
            recipientPeerIds: ['r2']
        });
    });

    it('drops an entry whose every recipient answered under a head still open', () => {
        // Pins D11: the tick does not end that receipt, and it does not resend to recipients that have the message.
        const view = openView(opening(), { confirmedRecipientPeerIds: ['r1'], outsideAudienceRecipientPeerIds: ['r2'], complete: true });
        expect(computeWsQueueBoxServerLiveResendTick(entry(), view, TICK_AT_MS)).toEqual({ kind: 'drop' });
    });

    it('resends on its last attempt and when the next would reach the deadline, with no next entry either time', () => {
        const view = openView(opening());
        expect([
            computeWsQueueBoxServerLiveResendTick(entry({ attemptsLeft: 1 }), view, TICK_AT_MS),
            computeWsQueueBoxServerLiveResendTick(entry({ deadlineAtMs: TICK_AT_MS + 2_000 }), view, TICK_AT_MS)
        ]).toEqual([
            { kind: 'resend', recipientPeerIds: ['r1', 'r2'], next: undefined },
            { kind: 'resend', recipientPeerIds: ['r1', 'r2'], next: undefined }
        ]);
    });

    it('drops an entry whose own deadline has passed while it waited', () => {
        expect(computeWsQueueBoxServerLiveResendTick(entry({ deadlineAtMs: TICK_AT_MS }), openView(opening()), TICK_AT_MS))
            .toEqual({ kind: 'drop' });
    });

    it('drops the first tick of a send that names no deadline, whose receipt ended one ACK timeout after admission', () => {
        // Pins the stated limit: such a receipt is already past its deadline when the first resend is due.
        const view = openView(opening({ deadlineAtMs: PUBLISHED_AT_MS + 2_000 }));
        expect(computeWsQueueBoxServerLiveResendTick(entry(), view, TICK_AT_MS)).toEqual({ kind: 'drop' });
    });
});
