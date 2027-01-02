import { describe, expect, it, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { newALMessageId } from '@shared/al-contracts/message-id/al-message-id.ts';
import {
    decodeEdgeConfirmationBundle,
    isEdgeConfirmationBundle,
    toEdgeConfirmationFrames
} from '@shared/alm/edge-delivery/edge-confirmation-bundle.ts';
import {
    decodeEdgeCopiedMessage,
    decodeEdgeCopyHead,
    decodeEdgeStatements,
    toEdgeConfirmationMessage,
    toEdgeConfirmationMessages,
    toEdgeCopyMessage,
    toEdgeCopyRepeat
} from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import type { EdgeReceiverLedger } from '@shared/alm/edge-delivery/edge-receiver-ledger.ts';
import type { EdgeSenderLedger } from '@shared/alm/edge-delivery/edge-sender-ledger.ts';
import type { JsonObject } from '@shared/alm/edge-delivery/edge-wire-json.ts';

import { ORIGIN_ROOM } from '../../multicast/rtc-origin-overlay-fixture.ts';
import { createRoomSend } from './edge-delivery-room-fixture.ts';

const STATEMENT: EdgeReceiverLedger.Statement = {
    senderId: 'ann',
    stream: 's1',
    ranges: [[1, 4], [6, 6]],
    latest: { position: 6, copyNumber: 3, heldMs: 12 },
    asksThrough: 6
};

function createCopy(message: ALMessage, change: Partial<EdgeSenderLedger.Copy<ALMessage>> = {}): ALMessage {
    return toEdgeCopyMessage({
        message,
        copy: {
            msgId: message.id.msgId,
            message,
            frameId: newALMessageId(message.id.senderId),
            replacedFrameIds: [],
            number: 2,
            stream: 's1',
            position: 7,
            lowestOpenPosition: 3,
            recipients: ['bob'],
            takesEveryWay: false,
            ...change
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
        takesOtherWay: false,
        nowMs: 1_000,
        expiresAtMs: 9_000
    });
}

function takeApart(value: JsonObject) {
    return isEdgeConfirmationBundle(value) ? decodeEdgeConfirmationBundle(value) : expect.fail('The frame is not a joined one.');
}

describe('the copies of one message that wait at a page', () => {
    it('are known as such by their place in the stream and the ways they take, each with whom it goes to', () => {
        // A sender freezes the audience of a room message before its first copy.
        const plain = createRoomSend('ann', 'hello');
        const message = {
            ...plain,
            targets: { ...plain.targets, mode: 'multicast', snapshotVersion: 4, recipientPeerIds: ['bob', 'cat'] }
        } as ALMessage;
        const first = toEdgeCopyRepeat(createCopy(message, { number: 1, recipients: ['bob', 'cat'] }))!;

        expect(toEdgeCopyRepeat(createCopy(message, { number: 2, recipients: ['cat'] }))).toEqual({ key: first.key, recipients: ['cat'] });
        expect(toEdgeCopyRepeat(createCopy(message, { takesEveryWay: true }))!.key).not.toBe(first.key);
        expect(toEdgeCopyRepeat(createCopy(message, { position: 8 }))!.key).not.toBe(first.key);
        expect(toEdgeCopyRepeat(createCopy(message, { stream: 's2' }))!.key).not.toBe(first.key);
    });

    it('are none of a confirmation, nor of a message itself', () => {
        expect(toEdgeCopyRepeat(createConfirmation('bob'))).toBeUndefined();
        expect(toEdgeCopyRepeat(createRoomSend('ann', 'hello'))).toBeUndefined();
    });
});

describe('the frames of edge delivery', () => {
    it('gives back from a copy the message as its sender gave it, with its place', () => {
        const message: ALMessage = {
            ...createRoomSend('ann', 'hello', 'receiver'),
            actions: { corrId: 'asked' }
        };
        const frame = createCopy(message);

        expect(frame.payload.typeId).toBe(AL_EDGE_COPY_TYPE_ID);
        expect(frame.delivery).toEqual({ reliability: 'best-effort', ack: 'none' });
        expect(decodeEdgeCopyHead(frame)).toEqual({
            stamp: { stream: 's1', position: 7, lowestOpenPosition: 3, number: 2 },
            typeId: 'chat.v1'
        });
        expect(decodeEdgeCopiedMessage(frame)).toMatchObject({
            id: message.id,
            route: message.route,
            constraints: message.constraints,
            delivery: { reliability: 'at-least-once', ack: 'receiver' },
            actions: { corrId: 'asked' },
            payload: { typeId: 'chat.v1', resource: message.payload.resource }
        });
    });

    it('reads the payload of a copy once, for the message, and hands it on letter for letter', () => {
        const message = createRoomSend('ann', 'hello');
        const resource = `{ "amount": 1.0, "text": "${'x'.repeat(10_000)}" }`;
        const frame = createCopy(withResource(message, resource));
        const parse = vi.spyOn(JSON, 'parse');

        const head = decodeEdgeCopyHead(frame);
        const copied = decodeEdgeCopiedMessage(frame);

        const parsedLengths = parse.mock.calls.map(([text]) => text.length);
        parse.mockRestore();
        expect(head?.typeId).toBe('chat.v1');
        expect(copied?.payload.resource).toBe(resource);
        expect(parsedLengths.filter((length) => length > 200)).toEqual([resource.length]);
    });

    it.each([
        ['a control as its message', { type: 'al.control.ack.v3' }],
        ['a lowest open position above its own', { at: ['s1', 2, 3, 1] }],
        ['a position that is no number', { at: ['s1', '2', 1, 1] }],
        ['no number of its own', { at: ['s1', 2, 1] }],
        ['a number that none has', { at: ['s1', 2, 1, 0] }],
        ['an id that is not a page\'s', { id: 'somebody-else' }],
        ['an exclusive message', { delivery: { reliability: 'at-least-once', ack: 'receiver', ownership: 'exclusive' } }]
    ])('takes a copy for no message when it has %s', (_name, change) => {
        const frame = createCopy(createRoomSend('ann', 'hello'));
        const [head, payload] = JSON.parse(frame.payload.resource);
        const changed = withResource(frame, `[${JSON.stringify({ ...head, ...change })},\n${JSON.stringify(payload)}]`);

        expect(decodeEdgeCopyHead(changed)).toBeUndefined();
        expect(decodeEdgeCopiedMessage(changed)).toBeUndefined();
    });

    it.each([
        ['no payload', ']'],
        ['two payloads', ',\n1,2]']
    ])('hands on no message from a copy with %s', (_name, end) => {
        const frame = createCopy(createRoomSend('ann', 'hello'));
        const [head] = JSON.parse(frame.payload.resource);

        expect(decodeEdgeCopiedMessage(withResource(frame, `[${JSON.stringify(head)}${end}`))).toBeUndefined();
    });

    it('gives each sender only the statements that speak to it', () => {
        const frame = toEdgeConfirmationMessage({
            selfSessionId: 'bob',
            groupRef: ORIGIN_ROOM,
            statements: [STATEMENT, { ...STATEMENT, senderId: 'cat', asksThrough: undefined }],
            takesOtherWay: false,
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
            takesOtherWay: false,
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
        ['ranges that overlap', [['ann', 's1', [[1, 4], [4, 6]], 6, 1, 0, 0]]],
        ['a range that runs backwards', [['ann', 's1', [[4, 1]], 4, 1, 0, 0]]],
        ['a hold below nothing', [['ann', 's1', [[1, 1]], 1, 1, -5, 0]]],
        ['a copy number that no page gives', [['ann', 's1', [[1, 1]], 1, 0.5, 0, 0]]],
        ['more ranges than any page states', [['ann', 's1', Array.from({ length: 200 }, (_, index) => [index * 2 + 1, index * 2 + 1]), 1, 1, 0, 0]]]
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
        expect(takeApart(JSON.parse(wire)).right!.map((value) => JSON.stringify(value)))
            .toEqual(confirmations.map((value) => JSON.stringify(value)));
    });

    it('leaves a confirmation alone in its frame, and one whose fields differ in the next', () => {
        const [plain, traced] = [createConfirmation('bob'), { ...createConfirmation('cat'), diagnostics: { visitedPeerIds: ['bob'] } }];

        expect(toEdgeConfirmationFrames([plain!]).map(({ frame }) => frame)).toEqual([plain]);
        expect(toEdgeConfirmationFrames([plain!, traced!])).toHaveLength(2);
    });

    it('refuses a joined frame with anything but confirmations, and takes another frame for none of its own', () => {
        const message = JSON.parse(JSON.stringify(createRoomSend('ann', 'hello')));

        expect(takeApart({ type: 'edge-confirmations', first: message, others: [] }).left).toMatchObject({ code: 'malformed' });
        expect(takeApart({ type: 'edge-confirmations', first: 'x', others: [] }).left).toMatchObject({ code: 'malformed' });
        expect(isEdgeConfirmationBundle(message)).toBe(false);
    });

    it('refuses a joined frame that names one confirmation twice', () => {
        const first = JSON.parse(JSON.stringify(createConfirmation('bob')));

        expect(takeApart({ type: 'edge-confirmations', first, others: [{}] }).left).toMatchObject({ code: 'malformed' });
        expect(takeApart({ type: 'edge-confirmations', first, others: [{ id: { ts: 1_001 } }] }).left).toMatchObject({ code: 'malformed' });
    });

    it('spreads large confirmations over frames that stay small when taken apart, and refuses one that would not', () => {
        const ranges = Array.from({ length: 128 }, (_, index) => [index * 2 + 1, index * 2 + 1] as const);
        const statements = Array.from({ length: 50 }, (_, index) => ({ ...STATEMENT, senderId: `s${index}`, ranges }));
        const confirmations = Array.from(
            { length: 40 },
            () => toEdgeConfirmationMessage({ selfSessionId: 'bob', groupRef: ORIGIN_ROOM, statements, takesOtherWay: false, nowMs: 1_000, expiresAtMs: 9_000 })
        );

        const frames = toEdgeConfirmationFrames(confirmations);

        expect(frames.flatMap((joined) => joined.confirmations)).toEqual(confirmations);
        for (const { frame, confirmations: joined } of frames) {
            expect(JSON.stringify(joined).length).toBeLessThan(300_000);
            expect(takeApart(JSON.parse(JSON.stringify(frame))).right).toHaveLength(joined.length);
        }
        const first = JSON.parse(JSON.stringify(confirmations[0]));
        const others = confirmations.slice(1).map(({ id: { msgId } }) => ({ id: { msgId } }));
        expect(takeApart({ type: 'edge-confirmations', first, others }).left).toMatchObject({ code: 'oversized' });
    });
});
