import { describe, expect, it } from 'vitest';

import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALControlMessage, newALNackControlMessage, type ALNackPayload, type ALNackRefusedChannel } from '@shared/al-contracts/al-control.ts';
import { readALNoneKeptReport, toALNoneKeptReportFor } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { isALRelayedNackReason } from '@shared/alm/delivery/is-al-relayed-nack-reason.ts';
import { isALTerminalNackReason } from '@shared/alm/delivery/is-al-terminal-nack-reason.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

const CHANNEL = {
    groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' },
    topicId: 'live.pose',
    typeId: 'pose',
    origins: [{ peerId: 'origin', lateByMs: 110 }]
} satisfies ALNackRefusedChannel;

const REPORT: ALNackPayload = toTestALNackPayload({
    msgId: 'report-1',
    fromPeerId: 'receiver',
    toPeerId: 'origin',
    reason: 'none-kept',
    refusedChannel: CHANNEL
});

/** `origin`, then `origin-1` and on. */
function toOrigins(count: number): ALNackRefusedChannel['origins'] {
    const others = Array.from({ length: count - 1 }, (_, index) => ({ peerId: `origin-${index + 1}`, lateByMs: 110 }));
    return [{ peerId: 'origin', lateByMs: 110 }, ...others];
}

function toControl(payload: ALNackPayload): ALMessage {
    return newALNackControlMessage(
        { v: AL_MESSAGE_ENVELOPE_VERSION, msgId: 'report-1', ts: 1, senderId: payload.fromPeerId, traceId: 'trace-none-kept' },
        payload
    );
}

function withPayload(message: ALMessage, payload: object): ALMessage {
    return { ...message, payload: { ...message.payload, resource: JSON.stringify(payload) } };
}

describe('a none-kept NACK', () => {
    it('names the channel and each origin whose values it lost, and its envelope is addressed in the channel\'s room', () => {
        const message = toControl(REPORT);

        expect(message.targets).toEqual({ mode: 'unicast', toPeerId: 'origin', groupRef: CHANNEL.groupRef });
        expect(readALNoneKeptReport(message)).toEqual(REPORT);
    });

    it('is neither terminal nor relayed', () => {
        expect([isALTerminalNackReason('none-kept'), isALRelayedNackReason('none-kept')]).toEqual([false, false]);
    });

    it('is refused without its channel, and any other reason is refused with one', () => {
        const { refusedChannel: _, ...bare } = REPORT;
        expect(() => toControl(bare)).toThrow('NACK refused channel is required on none-kept and refused on any other reason');
        expect(() => toControl({ ...REPORT, reason: 'expired' }))
            .toThrow('NACK refused channel is required on none-kept and refused on any other reason');
    });

    it.each([
        ['another origin than its addressee', { originPeerId: 'someone-else' }],
        ['another recipient than its sender', { logicalRecipientPeerId: 'someone-else' }]
    ])('is refused when it names %s', (_, forged) => {
        expect(() => toControl({ ...REPORT, ...forged }))
            .toThrow('A none-kept NACK speaks for its own sender to the origin it is addressed to');
    });

    it('names up to 256 origins, the first of which it is addressed to', () => {
        const origins = toOrigins(256);

        expect(readALNoneKeptReport(toControl({ ...REPORT, refusedChannel: { ...CHANNEL, origins } }))?.refusedChannel.origins).toEqual(origins);
    });

    it.each<[string, readonly object[], string]>([
        ['no origin', [], 'NACK refused channel names no origin or too many'],
        ['257 origins', toOrigins(257), 'NACK refused channel names no origin or too many'],
        ['an origin twice', [...toOrigins(3), { peerId: 'origin-1', lateByMs: 5 }], 'NACK refused channel names an origin twice'],
        ['its own sender', [...toOrigins(3), { peerId: 'receiver', lateByMs: 5 }], 'NACK refused channel names its own sender'],
        ['an origin with an unknown field', [{ peerId: 'origin', lateByMs: 5, extra: 1 }], 'NACK refused channel origin'],
        ['an origin with too long an id', [...toOrigins(1), { peerId: 'x'.repeat(129), lateByMs: 5 }], 'NACK refused channel exceeds the character limit'],
        ['another origin first than its addressee', toOrigins(3).toReversed(), 'A none-kept NACK speaks for its own sender to the origin it is addressed to']
    ])('is malformed when it names %s', (_, origins, message) => {
        const report = withPayload(toControl(REPORT), { ...REPORT, refusedChannel: { ...CHANNEL, origins } });

        expect(decodeALControlMessage(report).left).toEqual({ code: 'malformed', message: expect.stringContaining(message) });
    });

    it('handed on to one of its origins names nobody else', () => {
        const report = toControl({ ...REPORT, refusedChannel: { ...CHANNEL, origins: toOrigins(3) } });

        const copy = toALNoneKeptReportFor({ id: report.id, report: readALNoneKeptReport(report)!, origin: { peerId: 'origin-2', lateByMs: 110 } });

        expect(copy.id).toEqual(report.id);
        expect(copy.targets).toEqual({ mode: 'unicast', toPeerId: 'origin-2', groupRef: CHANNEL.groupRef });
        expect(readALNoneKeptReport(copy)).toEqual({
            ...REPORT,
            toPeerId: 'origin-2',
            originPeerId: 'origin-2',
            refusedChannel: { ...CHANNEL, origins: [{ peerId: 'origin-2', lateByMs: 110 }] }
        });
    });

    it('is refused when its envelope names another room than its payload', () => {
        const message = toControl(REPORT);
        const elsewhere: ALMessage = {
            ...message,
            targets: { mode: 'unicast', toPeerId: 'origin', groupRef: { ...CHANNEL.groupRef, groupId: 'room-2' } }
        };

        expect(decodeALControlMessage(elsewhere).left?.code).toBe('malformed');
        expect(readALNoneKeptReport(elsewhere)).toBeUndefined();
    });

    it.each<[string, number]>([
        ['before its deadline', -1],
        ['by part of a millisecond', 0.5],
        ['by more than an integer can hold', 2 ** 53]
    ])('is refused when it says that the value came late %s', (_, lateByMs) => {
        expect(() => toControl({ ...REPORT, refusedChannel: { ...CHANNEL, origins: [{ peerId: 'origin', lateByMs }] } })).toThrow(
            'NACK refused channel origin lateByMs is invalid'
        );
    });

    it('is read from no other control, whose payload is not decoded for it', () => {
        const other = toControl(toTestALNackPayload({ msgId: 'value-9', fromPeerId: 'receiver', toPeerId: 'origin', reason: 'expired' }));
        let isPayloadRead = false;
        const watched: ALMessage = {
            ...other,
            payload: {
                ...other.payload,
                get resource() {
                    isPayloadRead = true;
                    return other.payload.resource;
                }
            }
        };

        expect(readALNoneKeptReport(watched)).toBeUndefined();
        expect(isPayloadRead).toBe(false);
    });
});

describe('a NACK reason a decoder does not know', () => {
    it('is refused as malformed, as a version without none-kept refuses that one', () => {
        const known = toControl(toTestALNackPayload({ msgId: 'value-9', fromPeerId: 'receiver', toPeerId: 'origin', reason: 'expired' }));
        const unfamiliar = withPayload(known, { ...REPORT, reason: 'made-up-reason' });

        expect(decodeALControlMessage(unfamiliar).left).toEqual({ code: 'malformed', message: 'Control NACK reason is invalid' });
    });
});
