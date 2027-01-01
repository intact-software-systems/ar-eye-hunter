import { describe, expect, it } from 'vitest';

import {
    decodeALAckBundle,
    decodeALAcks,
    toALAckBundles,
    type ALAckBundlePayload
} from '@shared/al-contracts/ack-bundle/al-ack-bundle.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import {
    toTestALAckPayload,
    toTestALNackPayload,
    toTestSignatureProof,
    type TestALAckFields
} from '../../../al-control-test-payloads.ts';

/** An ACK that the relay `r` sends its parent `a` about `a`'s message `m`, unless `fields` say otherwise. */
function createAck(controlId: string, fields: Partial<TestALAckFields> = {}): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: controlId, senderId: 'r', ts: 1_000, traceId: 'trace-m' },
        toTestALAckPayload({
            ackedMsgId: 'm',
            fromPeerId: 'r',
            toPeerId: 'a',
            logicalRecipientPeerId: controlId,
            proof: toTestSignatureProof(controlId.length),
            ...fields
        })
    );
}

function readPayloads(messages: readonly ALMessage[]) {
    return messages.map((message) => parseALControlMessage(message)?.payload);
}

function splitAll(messages: readonly ALMessage[]): readonly ALMessage[] {
    return messages.flatMap((message) => decodeALAckBundle(message).right ?? [message]);
}

function withResource(bundle: ALMessage, change: (payload: ALAckBundlePayload) => object | null): ALMessage {
    return {
        ...bundle,
        payload: { ...bundle.payload, resource: JSON.stringify(change(JSON.parse(bundle.payload.resource))) }
    };
}

describe('one frame for the ACKs of one message to one neighbour', () => {
    it('gives back each ACK as its author signed it, each under an identity of its own', () => {
        const acks = [
            createAck('b', { status: 'accepted', observedAtEpochMs: 11 }),
            createAck('cc', { status: 'delivered', observedAtEpochMs: 22 }),
            createAck('ddd', { status: 'subtree-complete', observedAtEpochMs: 33, proof: null })
        ];

        const frames = toALAckBundles(acks);
        const received = splitAll(frames);

        expect(frames).toHaveLength(1);
        expect(readPayloads(received)).toEqual(readPayloads(acks));
        expect(new Set(received.map(({ id }) => id.msgId)).size).toBe(3);
        expect(received.every(({ id }) => id.senderId === 'r' && id.traceId === 'trace-m')).toBe(true);
    });

    it('leaves a lone ACK, a refusal, and ACKs of other messages, origins, neighbours or carriers in frames of their own', () => {
        const refusal = newALNackControlMessage(
            { v: 4, msgId: 'refusal', senderId: 'r', ts: 1_000, traceId: 'trace-m' },
            toTestALNackPayload({ msgId: 'm', fromPeerId: 'r', toPeerId: 'a', reason: 'not-subscribed' })
        );
        const messages = [
            createAck('b'),
            refusal,
            createAck('c', { ackedMsgId: 'other' }),
            createAck('d', { originPeerId: 'z' }),
            createAck('e', { toPeerId: 'x', originPeerId: 'a' }),
            createAck('f', { carrier: 'ws' })
        ];

        expect(toALAckBundles(messages)).toEqual(messages);
    });

    it('names the same frame the same way when the same ACKs are handed over again, and another way for others', () => {
        const [b, c, d] = [createAck('b'), createAck('c'), createAck('d')];
        const toFrameId = (messages: readonly ALMessage[]) => toALAckBundles(messages)[0]!.id.msgId;

        expect(toFrameId([b, c])).toBe(toFrameId([b, c]));
        expect(toFrameId([b, c])).not.toBe(toFrameId([b, d]));
    });

    it('splits what would pass the size of a control message over several frames and loses none', () => {
        const longId = 'i'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes / 4);
        const acks = Array.from(
            { length: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1 },
            (_, index) => createAck(`r${index}`, { ackedMsgId: longId })
        );

        const frames = toALAckBundles(acks);

        expect(frames.length).toBeGreaterThan(1);
        for (const frame of frames) {
            expect(new TextEncoder().encode(frame.payload.resource).length).toBeLessThanOrEqual(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes);
        }
        expect(readPayloads(splitAll(frames))).toEqual(readPayloads(acks));
    });

    it('refuses a frame that is no bundle, is empty, or says more or less than a bundle may', () => {
        const bundle = toALAckBundles([createAck('b'), createAck('c')])[0]!;
        const damaged = [
            withResource(bundle, () => null),
            withResource(bundle, (payload) => ({ ...payload, confirmations: [] })),
            withResource(bundle, (payload) => ({ ...payload, extra: 1 })),
            withResource(bundle, (payload) => ({ ...payload, ackedMsgId: undefined })),
            withResource(bundle, (payload) => ({
                ...payload,
                confirmations: payload.confirmations.map((each) => ({ ...each, fromPeerId: 'z' }))
            })),
            withResource(bundle, (payload) => ({
                ...payload,
                confirmations: Array.from({ length: 257 }, () => payload.confirmations[0])
            })),
            { ...bundle, targets: undefined },
            { ...bundle, payload: { ...bundle.payload, resource: '{' } }
        ];

        expect(damaged.map((frame) => decodeALAckBundle(frame).left?.code)).toEqual(damaged.map(() => 'malformed'));
    });

    it('needs the envelope that a lone ACK needs', () => {
        const lone = createAck('b');
        const bundle = toALAckBundles([lone, createAck('c')])[0]!;
        const faults: readonly ((frame: ALMessage) => ALMessage)[] = [
            (frame) => ({ ...frame, id: { ...frame.id, senderId: '' } }),
            (frame) => ({ ...frame, targets: { mode: 'broadcast', scope: 'all' } }),
            (frame) => ({ ...frame, targets: { mode: 'unicast', toPeerId: 'elsewhere' } }),
            (frame) => ({ ...frame, route: { ...frame.route, resourceId: 'another-message' } }),
            (frame) => ({ ...frame, delivery: { reliability: 'at-least-once', ack: 'receiver' } }),
            (frame) => ({ ...frame, qos: { durability: { algo: 'local-outbox' }, ack: { algo: 'receiver' } } })
        ];
        const readRejections = (frame: ALMessage) => faults.map((damage) => decodeALAcks(damage(frame)).left?.code);

        expect(decodeALAcks(bundle).right).toHaveLength(2);
        expect(readRejections(bundle)).toEqual(faults.map(() => 'malformed'));
        expect(readRejections(bundle)).toEqual(readRejections(lone));
    });
});
