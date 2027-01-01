import { isDeepStrictEqual } from 'node:util';

import { describe, expect, it } from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALUnicastMessage,
    newALUntargetedMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage, newALNackControlMessage, parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { signALPublicationProof, verifyALPublicationProof } from '@shared/al-contracts/publication-proof/al-publication-proof.ts';
import { signALReceiptProof, verifyALReceiptProof, type ALReceiptControl } from '@shared/al-contracts/receipt-proof/al-receipt-proof.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';
import { importEcdsaP256PublicKey } from '@shared/signature/ecdsa-p256-signature.ts';

import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';
import { createAvailablePublicationCryptoFixture } from '../../signature/publication-crypto-fixtures.ts';
import { ACK, GAP_NACK } from '../receipt-proof/al-receipt-proof-fixtures.ts';

const RANDOM_PART = '0b9f2c1e-5a47-4d1b-9c55-3f6f0f1f2a3b';
const TS = 1_700_000_000_000;
const EXPIRES_AT_MS = TS + 30_000;
const GROUP_REF = { applicationId: 'app', workspaceId: 'main', groupId: 'room-1' };

/** A room message as an app sends it: everything the slim form can leave out has the value that is left out. */
const USUAL: ALMessage = {
    id: { v: 4, msgId: `${RANDOM_PART}.session-a`, ts: TS, senderId: 'session-a', traceId: RANDOM_PART },
    route: { topicId: 'room.notes', resourceId: RANDOM_PART, contextId: 'room-1' },
    targets: { mode: 'multicast', groupRef: GROUP_REF, rosterVersion: 2 },
    constraints: { expiresAtMs: EXPIRES_AT_MS },
    delivery: { ownership: 'shared', reliability: 'best-effort', ack: 'none' },
    qos: {
        durability: { algo: 'volatile' },
        expiry: { algo: 'expires-at', opts: { expiresAtMs: EXPIRES_AT_MS, maxStalenessMs: 60_000 } }
    },
    payload: { typeId: 'room.notes', contentType: 'application/json', resource: '{"text":"hi"}' },
    audit: { createdBy: 'session-a', createdTs: TS }
};

const USUAL_HEADER = {
    id: { random: RANDOM_PART, ts: TS, senderId: 'session-a' },
    route: { topicId: 'room.notes' },
    targets: { mode: 'multicast', groupRef: GROUP_REF, rosterVersion: 2 },
    constraints: { expiresAtMs: EXPIRES_AT_MS },
    qos: {}
};

const BUILT = { senderId: 'session-a', createdAtEpochMs: TS, typeId: 'note.v1', resource: { text: 'hi' } };
const ROUTE = { topicId: 'room.notes', contextId: 'room-1' };
const CONTROL_ID = { v: 4, msgId: `${RANDOM_PART}.r`, ts: TS, senderId: 'r', traceId: 'trace-of-the-receipted' } as const;

function toText(header: object | string | null, payloadText = '{"text":"hi"}'): string {
    return `al5${JSON.stringify(header)}\n${payloadText}`;
}

/** What today's text of the message parses to. */
function toTodaysValue(message: ALMessage): ApiJsonValue {
    return JSON.parse(JSON.stringify(message)) as ApiJsonValue;
}

describe('parseALWireText', () => {
    it.each([
        ['an envelope', JSON.stringify(USUAL)],
        ['a heartbeat', '{"type":"ping","pingType":"ping","ts":1}'],
        ['a value that is no object', '[1,null,"al5"]']
    ])('reads today\'s text of %s as JSON.parse does', (_name, text) => {
        expect(parseALWireText(text)).toStrictEqual(JSON.parse(text));
    });

    it('restores everything the header leaves out', () => {
        expect(parseALWireText(toText(USUAL_HEADER))).toStrictEqual(USUAL);
    });

    it('reads null as a field the message does not have', () => {
        const text = toText({
            ...USUAL_HEADER,
            id: { ...USUAL_HEADER.id, traceId: 'another-trace' },
            route: { topicId: 'room.notes', resourceId: 'note-7', contextId: 'elsewhere' },
            qos: { durability: null, expiry: null },
            payload: { typeId: 'note.v1', contentType: null },
            audit: null,
            delivery: null
        });

        const { audit: _audit, delivery: _delivery, ...withoutSections } = USUAL;
        expect(parseALWireText(text)).toStrictEqual({
            ...withoutSections,
            id: { ...USUAL.id, traceId: 'another-trace' },
            route: { topicId: 'room.notes', resourceId: 'note-7', contextId: 'elsewhere' },
            qos: {},
            payload: { typeId: 'note.v1', resource: '{"text":"hi"}' }
        });
    });

    it('reads a null expiry as absent where the message has no expiry time either', () => {
        const { constraints: _constraints, ...header } = USUAL_HEADER;
        const message = decodeALMessageValue(parseALWireText(toText({ ...header, qos: { expiry: null } }))).right;

        expect(message?.qos).toEqual({ durability: { algo: 'volatile' } });
    });

    it('gives a typing message the shorter staleness its receiver would give it', () => {
        const text = toText({ ...USUAL_HEADER, payload: { typeId: 'chat.typing.v1' } });

        expect(parseALWireText(text)).toMatchObject({ qos: { expiry: { opts: { maxStalenessMs: 5_000 } } } });
    });

    it.each([
        ['line breaks', '{\n  "text": "a\\nb"\r\n}\n'],
        ['an emoji and a separator', '{"text":"\u{1F44B}\u{2028}"}'],
        ['an escaped lone surrogate', JSON.stringify({ text: '\uD83D' })],
        ['a raw lone surrogate', '{"text":"\uD83D"}'],
        ['the marker itself', '"al5{}"']
    ])('keeps a payload with %s as it is', (_name, resource) => {
        const message = { ...USUAL, payload: { ...USUAL.payload, resource } };
        const text = toALSlimWireText(message)!;

        expect(text.isWellFormed()).toBe(true);
        expect(parseALWireText(text)).toStrictEqual(message);
    });

    it.each([
        ['an untargeted message', newALUntargetedMessage({ ...BUILT, route: ROUTE })],
        ['a unicast', newALUnicastMessage({ ...BUILT, route: ROUTE, toPeerId: 'session-b', options: { ttlMs: 5_000 } })],
        ['a unicast in a room', newALUnicastMessage({ ...BUILT, route: ROUTE, toPeerId: 'session-b', options: { groupRef: GROUP_REF } })],
        [
            'a multicast with a frozen audience',
            {
                ...USUAL,
                targets: { mode: 'multicast', groupRef: GROUP_REF, recipientPeerIds: ['session-b'], snapshotVersion: 5, granted: true },
                ordering: { orderingKey: 'room-1', seq: 7, priorSeqByRecipient: {} },
                forwarding: { nextHopPeerIds: ['session-b'], overlayId: 'overlay' },
                actions: { corrId: 'c', replyToMsgId: 'm' },
                diagnostics: { visitedPeerIds: ['session-a'] }
            } satisfies ALMessage
        ],
        [
            'an acknowledged multicast',
            newALMulticastMessage({ ...BUILT, route: ROUTE, groupRef: GROUP_REF, options: { reliability: 'at-least-once', ack: 'all-logical-recipients' } })
        ],
        ['a broadcast to the world', newALBroadcastMessage({ ...BUILT, route: ROUTE, scope: 'world', options: { ttlMs: 5_000 } })],
        [
            'a broadcast to a principal',
            {
                ...USUAL,
                targets: {
                    mode: 'broadcast',
                    scope: 'principal',
                    groupRef: GROUP_REF,
                    principalRef: { applicationId: 'app', workspaceId: 'main', principalId: 'p' }
                }
            } satisfies ALMessage
        ],
        [
            'a server\'s snapshot',
            {
                ...USUAL,
                id: { ...USUAL.id, msgId: 'snapshot-9', traceId: 'snapshot-trace' },
                route: { topicId: 'group.state.snapshot', resourceId: 'room-1', contextId: 'room-1' }
            } satisfies ALMessage
        ],
        ['an ACK', newALAckControlMessage(CONTROL_ID, ACK.payload)],
        ['a NACK', newALNackControlMessage(CONTROL_ID, GAP_NACK.payload)]
    ])('restores %s', (_name, message) => {
        const restored = parseALWireText(toALSlimWireText(message)!);

        expect(restored).toStrictEqual(toTodaysValue(message));
        expect(decodeALMessageValue(restored).right).toStrictEqual(decodeALMessageValue(toTodaysValue(message)).right);
        expect(decodeALMessageValue(restored).left).toBeUndefined();
    });

    it('reads whatever keys, numbers and characters JSON.stringify writes in a header', () => {
        const keys = ['b', '10', '2', '-1', '01', '1e3', '2147483648', '4294967294', '4294967295', '', '"\\/', '\u007F\u2028', '\uD83D', '\u{1F44B}'];
        const seqs = [1e21, 1e20, 5e-324, -0, 0.1 + 0.2, 1e-7, Number.MAX_VALUE];
        const message: ALMessage = {
            ...USUAL,
            ordering: {
                orderingKey: '\t\u0001\b',
                seq: 1,
                priorSeqByRecipient: Object.fromEntries(keys.map((key, index) => [key, seqs[index % seqs.length]!]))
            }
        };

        expect(parseALWireText(toALSlimWireText(message)!)).toStrictEqual(toTodaysValue(message));
    });

    it('restores every combination of absent, usual and other fields', () => {
        const messages = createFieldCombinations();
        const altered = messages.filter((message) => {
            const restored = parseALWireText(toALSlimWireText(message)!);
            return !isDeepStrictEqual(restored, message) || decodeALMessageValue(restored).right === undefined;
        });

        expect(messages).toHaveLength(11_520);
        expect(altered).toEqual([]);
    });

    it.each([
        ['nothing after the marker', 'al5'],
        ['no line break', `al5${JSON.stringify(USUAL_HEADER)}`],
        ['a header that is no JSON', 'al5{"id":\n{}'],
        ['another marker', `al6${JSON.stringify(USUAL_HEADER)}\n{}`],
        ['a payload in the header and after it', toText({ ...USUAL_HEADER, payload: { resource: '{}' } })],
        ['a null payload text in the header and a text after it', toText({ ...USUAL_HEADER, payload: { resource: null } })],
        ['one character more than a header without a line break', `al5${JSON.stringify(USUAL_HEADER)} `],
        ['a header with a space JSON.stringify does not write', `al5${JSON.stringify(USUAL_HEADER)} \n{}`],
        ['a header that names a field twice', `al5{"qos":{},${JSON.stringify(USUAL_HEADER).slice(1)}\n{}`]
    ])('throws a SyntaxError for %s, as JSON.parse does for text that is no JSON', (_name, text) => {
        expect(() => parseALWireText(text)).toThrow(SyntaxError);
    });

    it.each<readonly [string, object | string | null]>([
        ['a header that is null', null],
        ['a header that is an array', [USUAL_HEADER]],
        ['a header that is a string', 'al5'],
        ['an empty header', {}],
        ['no id', { ...USUAL_HEADER, id: undefined }],
        ['a null id', { ...USUAL_HEADER, id: null }],
        ['an id that is an array', { ...USUAL_HEADER, id: [RANDOM_PART] }],
        ['a random part that is no string', { ...USUAL_HEADER, id: { ...USUAL_HEADER.id, random: 7 } }],
        ['a random part without a sender', { ...USUAL_HEADER, id: { random: RANDOM_PART, ts: TS } }],
        ['a random part and a message id', { ...USUAL_HEADER, id: { ...USUAL_HEADER.id, msgId: USUAL.id.msgId } }],
        ['a message id that is no string', { ...USUAL_HEADER, id: { msgId: {}, ts: TS, senderId: 'session-a' } }],
        ['a null version', { ...USUAL_HEADER, id: { ...USUAL_HEADER.id, v: null } }],
        ['another version', { ...USUAL_HEADER, id: { ...USUAL_HEADER.id, v: 3 } }],
        ['a null time', { ...USUAL_HEADER, id: { ...USUAL_HEADER.id, ts: null } }],
        ['no route', { ...USUAL_HEADER, route: undefined }],
        ['a null topic', { ...USUAL_HEADER, route: { topicId: null } }],
        ['a null context', { ...USUAL_HEADER, route: { topicId: 'room.notes', contextId: null } }],
        ['no context and no group to take it from', { ...USUAL_HEADER, targets: { mode: 'unicast', toPeerId: 'session-b' } }],
        ['null targets', { ...USUAL_HEADER, targets: null }],
        ['null constraints', { ...USUAL_HEADER, constraints: null }],
        ['a null expiry time', { ...USUAL_HEADER, constraints: { expiresAtMs: null } }],
        ['a null policy', { ...USUAL_HEADER, qos: null }],
        ['a policy that is a string', { ...USUAL_HEADER, qos: 'volatile' }],
        ['a null field inside a delivery', { ...USUAL_HEADER, delivery: { ownership: null, reliability: 'best-effort', ack: 'none' } }],
        ['a null payload', { ...USUAL_HEADER, payload: null }],
        ['a payload that is an array', { ...USUAL_HEADER, payload: [] }],
        ['a payload type that is an object', { ...USUAL_HEADER, payload: { typeId: {} } }],
        ['a field no message has', { ...USUAL_HEADER, constructor: {} }]
    ])('restores %s to a value the receiver refuses', (_name, header) => {
        expect(decodeALMessageValue(parseALWireText(toText(header))).left).toBeDefined();
    });

    it.each(['', '"id":', '"route":', '"targets":', '"constraints":', '"qos":', '"payload":', '"audit":'])(
        'restores a prototype named in the header after \'%s\' to a refused field, and changes no prototype',
        (section) => {
            const named = '"__proto__":{"polluted":true}';
            const header = JSON.stringify({ ...USUAL_HEADER, payload: {}, audit: {} });
            const restored = parseALWireText(`al5${header.replace(`${section}{`, `${section}{${named},`).replace(',}', '}')}\n{}`);

            expect(decodeALMessageValue(restored).left).toBeDefined();
            expect(Object.getPrototypeOf(restored)).toBe(Object.prototype);
            expect({}).not.toHaveProperty('polluted');
        }
    );

    it('refuses a payload text that is no JSON or is over the payload limit', () => {
        const overLimit = JSON.stringify('x'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes));

        expect(decodeALMessageValue(parseALWireText(toText(USUAL_HEADER, 'hi'))).left).toMatchObject({ code: 'malformed' });
        expect(decodeALMessageValue(parseALWireText(toText(USUAL_HEADER, overLimit))).left).toMatchObject({ code: 'oversized' });
    });

    it('refuses a frame within the envelope limit whose message is over it', () => {
        // Every quote and backslash of the payload text takes two bytes inside a JSON string.
        const resource = JSON.stringify('"'.repeat(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes / 2 - 1));
        const text = toText(USUAL_HEADER, resource);

        expect(computeUtf8ByteLength(resource)).toBe(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes);
        expect(computeUtf8ByteLength(text)).toBeLessThan(AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes / 1.9);
        expect(decodeALMessageValue(parseALWireText(text)).left).toMatchObject({ code: 'oversized' });
    });

    it('keeps the publication proof of a message', async () => {
        const { subtle, keyPair, publicKey } = await createTestSigner();
        const signed = (await signALPublicationProof({ subtle, keyPair, message: USUAL })).right!;
        const restored = decodeALMessageValue(parseALWireText(toALSlimWireText(signed)!)).right!;

        expect((await verifyALPublicationProof({ subtle, publicKey, message: restored })).right).toBe(restored);
    });

    it('keeps the proof of a receipt', async () => {
        const { subtle, keyPair, publicKey } = await createTestSigner();
        const proof = (await signALReceiptProof({ subtle, keyPair, control: ACK })).right!;
        const receipt = newALAckControlMessage(CONTROL_ID, { ...ACK.payload, proof });
        const restored = decodeALMessageValue(parseALWireText(toALSlimWireText(receipt)!)).right!;
        const control = parseALControlMessage(restored) as ALReceiptControl;

        expect((await verifyALReceiptProof({ subtle, publicKey, control })).right).toBe(true);
    });
});

async function createTestSigner() {
    const { subtle, keyPair } = await createAvailablePublicationCryptoFixture();
    return { subtle, keyPair, publicKey: (await importEcdsaP256PublicKey(subtle, keyPair.publicJwk)).right! };
}

/** Messages as their text holds them: a field that is absent is not there at all. */
function createFieldCombinations(): readonly ALMessage[] {
    const identities = [USUAL.id.msgId, 'other-id', 'an-id-that-is-longer-than-a-random-part'].flatMap((msgId) => {
        const randomPart = msgId.slice(0, 36);
        const ids = [randomPart, 'other-trace'].map((traceId) => ({ id: { ...USUAL.id, msgId, traceId } }));
        const routes = [randomPart, 'other-resource'].flatMap((resourceId) =>
            ['room-1', 'other-context'].map((contextId) => ({ route: { topicId: 'room.notes', resourceId, contextId } }))
        );
        return combine(ids, routes);
    });
    const payloads = combine(
        [{ typeId: 'room.notes' }, { typeId: 'chat.typing.v1' }],
        [{}, { contentType: 'application/json' as const }]
    ).map((fields) => ({ payload: { ...fields, resource: '{}' } }));
    const policies = combine(
        [{}, { durability: USUAL.qos?.durability }, { durability: { algo: 'local-outbox' as const } }],
        [{}, { expiry: USUAL.qos?.expiry }, { expiry: { algo: 'ttl-only' as const } }]
    ).map((qos) => ({ qos }));
    return [
        [{ targets: USUAL.targets }, { targets: { mode: 'unicast' as const, toPeerId: 'session-b' } }],
        [{}, { constraints: USUAL.constraints }],
        [{}, ...policies],
        [
            {},
            { audit: USUAL.audit, delivery: USUAL.delivery },
            { audit: { createdBy: 'another' }, delivery: { reliability: 'best-effort' as const, ack: 'none' as const } }
        ]
    ].reduce<readonly ALMessage[]>((messages, sections) => combine(messages, sections), combine(identities, payloads));
}

/** Every one of `left` with every one of `right` laid over it. */
function combine<Left extends object, Right extends object>(left: readonly Left[], right: readonly Right[]): readonly (Left & Right)[] {
    return left.flatMap((fields) => right.map((others) => ({ ...fields, ...others })));
}
