import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { newALMessageId } from '@shared/al-contracts/message-id/al-message-id.ts';
import {
    decodeEdgeConfirmationBundle,
    toEdgeConfirmationFrames
} from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import {
    decodeEdgeCopy,
    decodeEdgeStatements,
    toEdgeConfirmationMessage,
    toEdgeConfirmationMessages,
    toEdgeCopyMessage
} from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import type { EdgeReceiverLedger } from '@shared/alm/edge-delivery/edge-receiver-ledger.ts';

import { ORIGIN_ROOM } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRoomSend } from './edge-delivery-room-fixture.ts';

const STATEMENT: EdgeReceiverLedger.Statement = {
    senderId: 'ann',
    stream: 's1',
    ranges: [[1, 4], [6, 6]],
    latest: { position: 6, heldMs: 12 },
    asks: true
};

function createCopy(message: ALMessage): ALMessage {
    return toEdgeCopyMessage({
        message,
        copy: {
            msgId: message.id.msgId,
            message,
            frameId: newALMessageId(message.id.senderId),
            replacedFrameId: undefined,
            number: 2,
            stream: 's1',
            position: 7,
            lowestOpenPosition: 3,
            recipients: ['bob']
        }
    });
}

function withResource(frame: ALMessage, resource: string): ALMessage {
    return { ...frame, payload: { ...frame.payload, resource } };
}

function createConfirmation(selfSessionId: string, statement: EdgeReceiverLedger.Statement = STATEMENT): ALMessage {
    return toEdgeConfirmationMessage({
        selfSessionId,
        groupRef: ORIGIN_ROOM,
        statements: [statement],
        nowMs: 1_000,
        expiresAtMs: 9_000
    });
}

describe('the frames of edge delivery', () => {
    it('gives back from a copy the message as its sender gave it, with its place', () => {
        const message: ALMessage = {
            ...createRoomSend('ann', 'hello', 'receiver'),
            actions: { corrId: 'asked' }
        };
        const frame = createCopy(message);

        expect(frame.payload.typeId).toBe(AL_EDGE_COPY_TYPE_ID);
        expect(frame.delivery).toEqual({ reliability: 'best-effort', ack: 'none' });
        expect(decodeEdgeCopy(frame)).toMatchObject({
            stamp: { stream: 's1', position: 7, lowestOpenPosition: 3, isResend: true },
            message: {
                id: message.id,
                route: message.route,
                constraints: message.constraints,
                delivery: { reliability: 'at-least-once', ack: 'receiver' },
                actions: { corrId: 'asked' },
                payload: { typeId: 'chat.v1', resource: message.payload.resource }
            }
        });
    });

    it.each([
        ['a control as its message', { type: 'al.control.ack.v3' }],
        ['a lowest open position above its own', { at: ['s1', 2, 3, 0] }],
        ['a position that is no number', { at: ['s1', '2', 1, 0] }],
        ['an id that is not a page\'s', { id: 'somebody-else' }],
        ['an exclusive message', { delivery: { reliability: 'at-least-once', ack: 'receiver', ownership: 'exclusive' } }]
    ])('takes a copy for no message when it has %s', (_name, change) => {
        const frame = createCopy(createRoomSend('ann', 'hello'));
        const wire = JSON.parse(frame.payload.resource);

        expect(decodeEdgeCopy(withResource(frame, JSON.stringify({ ...wire, ...change })))).toBeUndefined();
    });

    it('gives each sender only the statements that speak to it', () => {
        const frame = toEdgeConfirmationMessage({
            selfSessionId: 'bob',
            groupRef: ORIGIN_ROOM,
            statements: [STATEMENT, { ...STATEMENT, senderId: 'cat', asks: false }],
            nowMs: 1_000,
            expiresAtMs: 9_000
        });

        expect(decodeEdgeStatements(frame, 'ann')).toEqual([STATEMENT]);
        expect(decodeEdgeStatements(frame, 'eve')).toEqual([]);
    });

    it('spreads statements over frames that every carrier takes, so a long one never costs another sender its own', () => {
        const from = Number.MAX_SAFE_INTEGER - 1_000;
        const long = Array.from({ length: 30 }, (_, stream): EdgeReceiverLedger.Statement => ({
            ...STATEMENT,
            senderId: 'eve',
            stream: `long-${stream}`,
            ranges: Array.from({ length: 128 }, (_range, index) => [from + index * 2, from + index * 2])
        }));
        const frames = toEdgeConfirmationMessages({
            selfSessionId: 'bob',
            groupRef: ORIGIN_ROOM,
            statements: [...long, STATEMENT, ...Array.from({ length: 300 }, () => ({ ...STATEMENT, senderId: 'cat' }))],
            nowMs: 1_000,
            expiresAtMs: 9_000
        });

        expect(frames.map((frame) => decodeALMessageValue(frame).left)).toEqual(frames.map(() => undefined));
        const heardBy = (sender: string) => frames.flatMap((frame) => decodeEdgeStatements(frame, sender));
        expect(heardBy('ann')).toEqual([STATEMENT]);
        expect(heardBy('eve')).toEqual(long);
        expect(heardBy('cat')).toHaveLength(300);
    });

    it.each([
        ['ranges that overlap', [['ann', 's1', [[1, 4], [4, 6]], 6, 0, 0]]],
        ['a range that runs backwards', [['ann', 's1', [[4, 1]], 4, 0, 0]]],
        ['a hold below nothing', [['ann', 's1', [[1, 1]], 1, -5, 0]]],
        ['more ranges than any page states', [['ann', 's1', Array.from({ length: 200 }, (_, index) => [index * 2 + 1, index * 2 + 1]), 1, 0, 0]]]
    ])('hears nothing in a confirmation with %s', (_name, statements) => {
        expect(decodeEdgeStatements(withResource(createConfirmation('bob'), JSON.stringify(statements)), 'ann')).toEqual([]);
    });
});

describe('the frame that joins confirmations for one link', () => {
    it('gives each confirmation back letter for letter, as its author signed it, in fewer bytes', () => {
        const confirmations = ['bob', 'cat', 'dan'].map((sender) => createConfirmation(sender));
        const [joined, ...rest] = toEdgeConfirmationFrames(confirmations);
        const wire = JSON.stringify(joined!.frame);

        expect(rest).toEqual([]);
        expect(joined!.confirmations).toEqual(confirmations);
        expect(wire.length).toBeLessThan(JSON.stringify(confirmations).length * 0.75);
        expect(decodeEdgeConfirmationBundle(JSON.parse(wire))!.map((value) => JSON.stringify(value)))
            .toEqual(confirmations.map((value) => JSON.stringify(value)));
    });

    it('leaves a confirmation alone in its frame, and one whose fields differ in the next', () => {
        const [plain, traced] = [createConfirmation('bob'), { ...createConfirmation('cat'), diagnostics: { visitedPeerIds: ['bob'] } }];

        expect(toEdgeConfirmationFrames([plain!]).map(({ frame }) => frame)).toEqual([plain]);
        expect(toEdgeConfirmationFrames([plain!, traced!])).toHaveLength(2);
    });

    it('takes a joined frame with anything but confirmations for empty, and another frame for none of its own', () => {
        const message = JSON.parse(JSON.stringify(createRoomSend('ann', 'hello')));

        expect(decodeEdgeConfirmationBundle({ type: 'edge-confirmations', first: message, others: [] })).toEqual([]);
        expect(decodeEdgeConfirmationBundle({ type: 'edge-confirmations', first: 'x', others: [] })).toEqual([]);
        expect(decodeEdgeConfirmationBundle(message)).toBeUndefined();
    });
});
