import assert from 'node:assert/strict';
import { test } from 'vitest';

import { WorkshopConnection } from '../src/multiplayer/workshop-connection.js';

test('only a compatible guest receives board state, and the host can tell who needs a reload', async () => {
    const sent = [];
    const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'version-test' };
    const host = 'host-session';
    const guest = 'guest-session';
    const old = 'unversioned-session';
    const session = {
        roomRef,
        message: () => ({ sendWs: async (packet, options) => { sent.push({ packet, options }); } }),
        realtime: () => ({}),
        snapshot: () => ({ activeSessions: [host, guest, old].map(sessionId => ({ sessionId })) })
    };
    const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    try {
        const connection = new WorkshopConnection({ session, isHost: true, own: host }, 'harbor', [], { state() {} });
        connection.connected = true;
        connection.signal = new AbortController().signal;
        connection.drawing = { state: { attempt: 1, sequence: 1, reservations: [], strokes: [] } };
        connection.drawingAttempt = 1;
        connection.receive({ type: 'hello', revision: -1 }, old);
        connection.receive({ type: 'hello', protocol: 2, epoch: 0, revision: -1 }, guest);
        await connection.serial;
        const responses = sent.filter(({ packet }) => packet.type === 'state');
        assert.ok(responses.length);
        assert.deepEqual(responses[0].options.recipientPeerIds, [guest]);
        assert.equal(connection.incompatiblePeers.size, 1);
        connection.broadcast();
        assert.equal(sent.filter(({ packet }) => packet.type === 'state').length, responses.length);
    } finally {
        if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
        else delete globalThis.localStorage;
    }
});

test('a guest sees the reload prompt when the active host speaks another workshop version', () => {
    const host = 'host-session';
    const guest = 'guest-session';
    const session = {
        message: () => ({}),
        realtime: () => ({}),
        snapshot: () => ({ group: { ownerPrincipalId: 'owner' }, activeSessions: [
            { sessionId: host, principalId: 'owner' }, { sessionId: guest, principalId: 'guest' }
        ] })
    };
    let askedToReload = false;
    const connection = new WorkshopConnection({ session: { ...session, roomRef: { groupId: 'version-test' } }, own: guest },
        'harbor', [], { incompatible() { askedToReload = true; } });
    connection.connected = true;
    connection.receive({ type: 'state', protocol: 3 }, host);
    assert.equal(askedToReload, true);
    assert.equal(connection.state, undefined);
});
