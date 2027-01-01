import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import { toALSlimWireText } from '@shared/al-contracts/wire-form/to-al-slim-wire-text.ts';

const RANDOM_PART = '0b9f2c1e-5a47-4d1b-9c55-3f6f0f1f2a3b';
const TS = 1_700_000_000_000;
const EXPIRES_AT_MS = TS + 30_000;
const GROUP_REF = { applicationId: 'app', workspaceId: 'main', groupId: 'room-1' };

/** A room message as an app sends it, with every field that the slim form can leave out at the value that is left out. */
const USUAL: ALMessage = {
    id: { v: 4, msgId: `${RANDOM_PART}.session-a`, ts: TS, senderId: 'session-a', traceId: RANDOM_PART },
    route: { topicId: 'room.notes', resourceId: RANDOM_PART, contextId: 'room-1' },
    targets: { mode: 'multicast', groupRef: GROUP_REF },
    constraints: { expiresAtMs: EXPIRES_AT_MS },
    delivery: { ownership: 'shared', reliability: 'best-effort', ack: 'none' },
    qos: {
        durability: { algo: 'volatile' },
        expiry: { algo: 'expires-at', opts: { expiresAtMs: EXPIRES_AT_MS, maxStalenessMs: 60_000 } }
    },
    payload: { typeId: 'room.notes', contentType: 'application/json', resource: '{"text":"hi"}' },
    audit: { createdBy: 'session-a', createdTs: TS }
};

/**
 * These texts are written out, not computed: a page and a server of two releases meet, so a text that changes needs another
 * marker. The round trips of every kind of message are in `parse-al-wire-text.test.ts`.
 */
describe('toALSlimWireText', () => {
    it('leaves out what the message repeats and what almost every message has', () => {
        expect(toALSlimWireText(USUAL)).toBe(
            `al5{"id":{"random":"${RANDOM_PART}","ts":1700000000000,"senderId":"session-a"},"route":{"topicId":"room.notes"},` +
                '"targets":{"mode":"multicast","groupRef":{"applicationId":"app","workspaceId":"main","groupId":"room-1"}},' +
                '"constraints":{"expiresAtMs":1700000030000},"qos":{}}\n{"text":"hi"}'
        );
    });

    it('writes another value in full, and null for a field the message does not have', () => {
        const message: ALMessage = {
            id: { v: 4, msgId: 'snapshot-9', ts: TS, senderId: 'server', traceId: 'a-trace' },
            route: { topicId: 'room.notes', resourceId: 'note-7', contextId: 'elsewhere' },
            targets: { mode: 'multicast', groupRef: GROUP_REF },
            constraints: { expiresAtMs: EXPIRES_AT_MS },
            qos: {},
            payload: { typeId: 'chat.typing.v1', resource: '{}' }
        };

        expect(toALSlimWireText(message)).toBe(
            'al5{"id":{"msgId":"snapshot-9","ts":1700000000000,"senderId":"server","traceId":"a-trace"},' +
                '"route":{"topicId":"room.notes","resourceId":"note-7","contextId":"elsewhere"},' +
                '"targets":{"mode":"multicast","groupRef":{"applicationId":"app","workspaceId":"main","groupId":"room-1"}},' +
                '"constraints":{"expiresAtMs":1700000030000},"qos":{"durability":null,"expiry":null},' +
                '"payload":{"typeId":"chat.typing.v1","contentType":null},"audit":null,"delivery":null}\n{}'
        );
    });

    it('reads a field that is undefined as absent, as JSON.stringify does', () => {
        const message: ALMessage = {
            ...USUAL,
            constraints: { expiresAtMs: EXPIRES_AT_MS, ttlHops: undefined },
            audit: undefined,
            qos: { ...USUAL.qos, durability: undefined, ack: undefined }
        };

        expect(parseALWireText(toALSlimWireText(message)!)).toStrictEqual(JSON.parse(JSON.stringify(message)));
    });

    it.each<readonly [string, object]>([
        ['a heartbeat', { type: 'ping', pingType: 'ping', ts: 1 }],
        ['an array', [USUAL]],
        ['a message without a route', { ...USUAL, route: undefined }],
        ['a message without a payload text', { ...USUAL, payload: { typeId: 'room.notes' } }],
        ['a message id that is no string', { ...USUAL, id: { ...USUAL.id, msgId: 7 } }],
        ['a null trace', { ...USUAL, id: { ...USUAL.id, traceId: null } }],
        ['a null content type', { ...USUAL, payload: { ...USUAL.payload, contentType: null } }],
        ['a null durability', { ...USUAL, qos: { durability: null } }],
        ['a null policy', { ...USUAL, qos: null }],
        ['a null delivery', { ...USUAL, delivery: null }]
    ])('has no text for %s, which the reader could not give back', (_name, value) => {
        expect(toALSlimWireText(value)).toBeUndefined();
    });
});
