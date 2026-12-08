import assert from 'node:assert/strict';
import { test } from 'vitest';

import { WorkshopConnection } from '../src/multiplayer/workshop-connection.js';
import { protocol } from '../src/multiplayer/workshop-transport.js';

test('only a compatible guest receives board state, and the host can tell who needs a reload', async () => {
    const sent = [];
    const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'version-test' };
    const host = 'host-session';
    const guest = 'guest-session';
    const old = 'unversioned-session';
    const session = {
        roomRef,
        message: () => ({
            sendWs: async (packet, options) => {
                sent.push({ packet, options });
            }
        }),
        realtime: () => ({}),
        snapshot: () => ({ activeSessions: [host, guest, old].map((sessionId) => ({ sessionId })) })
    };
    const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    try {
        const connection = new WorkshopConnection({ session, isHost: true, own: host }, 'drawbridge', [], {
            state() {}
        });
        Object.assign(connection, { isHost: true, director: { principalId: host, sessionId: host, epoch: 1 } });
        connection.connected = true;
        connection.signal = new AbortController().signal;
        connection.drawing = { state: { attempt: 1, sequence: 1, reservations: [], strokes: [] } };
        connection.drawingAttempt = 1;
        connection.receive({ type: 'hello', revision: -1 }, old);
        connection.receive({ type: 'hello', protocol, directorEpoch: 1, epoch: 0, revision: -1 }, guest);
        await connection.serial;
        const responses = sent.filter(({ packet }) => packet.type === 'state');
        assert.ok(responses.length);
        assert.deepEqual(responses[0].options.recipientPeerIds, [guest]);
        assert.equal(connection.incompatiblePeers.size, 1);
        connection.broadcast();
        assert.equal(sent.filter(({ packet }) => packet.type === 'state').length, responses.length);
    }
    finally {
        if (storage) {
            Object.defineProperty(globalThis, 'localStorage', storage);
        }
        else {
            delete globalThis.localStorage;
        }
    }
});

test('a guest sees the reload prompt when the active host speaks another workshop version', () => {
    const host = 'host-session';
    const guest = 'guest-session';
    const session = {
        message: () => ({}),
        realtime: () => ({}),
        snapshot: () => ({
            group: { ownerPrincipalId: 'owner' },
            activeSessions: [
                { sessionId: host, principalId: 'owner' },
                { sessionId: guest, principalId: 'guest' }
            ]
        })
    };
    let askedToReload = false;
    const connection = new WorkshopConnection(
        { session: { ...session, roomRef: { groupId: 'version-test' } }, own: guest },
        'drawbridge',
        [],
        {
            incompatible() {
                askedToReload = true;
            }
        }
    );
    connection.connected = true;
    connection.director = { principalId: 'owner', sessionId: host, epoch: 1 };
    connection.receive({ type: 'state', protocol: 4 }, host);
    assert.equal(askedToReload, true);
    assert.equal(connection.state, undefined);
});

test('a reservation acknowledgement waits for its committed sequence when a catch-up read started before the grant', async () => {
    const host = 'host';
    const guest = 'guest';
    let reserve;
    const session = {
        roomRef: { groupId: 'catch-up-race' },
        message: () => ({
            sendWs: async (packet) => {
                if (packet.type === 'action') {
                    reserve = packet.command;
                }
            }
        }),
        realtime: () => ({}),
        snapshot: () => ({
            group: { ownerPrincipalId: host },
            activeSessions: [{ sessionId: host, principalId: host }]
        })
    };
    const connection = new WorkshopConnection({ session, own: guest }, 'drawbridge', [], {
        state() {},
        problem() {},
        waiting() {}
    });
    const state = { epoch: 1, revision: 1, mode: 'drawing', players: [host, guest], ready: [], seen: {} };
    const empty = { attempt: 1, sequence: 1, strokes: [], reservations: [] };
    let olderRead = true;
    let finished;
    Object.assign(connection, {
        director: { principalId: host, sessionId: host, epoch: 1 },
        connected: true,
        signal: new AbortController().signal,
        join: 1,
        confirmedJoin: 1,
        drawingAttempt: 1,
        state,
        control: state,
        drawing: {
            director: { principalId: host, sessionId: host, epoch: 1 },
            state: empty,
            async refresh() {
                if (olderRead) {
                    olderRead = false;
                }
                else {
                    this.state = {
                        ...empty,
                        sequence: 2,
                        reservations: [{ strokeId: reserve.strokeId, sessionId: guest }]
                    };
                }
                return this.state;
            }
        }
    });
    connection.contribute = async (event) => {
        finished = event;
        connection.drawing.state.reservations = [];
    };
    const stroke = connection.input.beginStroke();
    const grant = stroke.granted;
    const acknowledgement = {
        type: 'state',
        protocol,
        directorEpoch: 1,
        sequence: 2,
        joins: { [guest]: 1 },
        state: { ...state, revision: 2, seen: { [guest]: reserve.seq } }
    };
    connection.receive({ ...acknowledgement, sequence: 1.5 }, host);
    connection.receive(acknowledgement, host);
    await connection.serial;
    assert.equal(connection.control.revision, 1, 'the heartbeat must still request the unhydrated revision');
    connection.receive(acknowledgement, host);
    await grant;
    await connection.input.endStroke({ style: 'pencil', packed: [120, 130] }, stroke);
    assert.deepEqual(finished, { kind: 'finish', strokeId: reserve.strokeId, style: 'pencil', packed: [120, 130] });

    connection.input.beginStroke();
    const interrupted = connection.input.pending.granted;
    const lastConfirmedHost = connection.lastHost;
    connection.receive({
        ...acknowledgement,
        sequence: 30,
        state: { ...state, revision: 3, seen: { [guest]: reserve.seq } }
    }, host);
    await connection.serial;
    assert.equal(connection.lastHost, lastConfirmedHost, 'an unreachable sequence cannot keep a stalled host live');
    connection.pause();
    await assert.rejects(interrupted, /interrupted/);
});

test('one seat admits up to sixteen local gestures and discards uncommitted work on disconnect', async () => {
    const messages = [];
    const problems = [];
    const session = {
        roomRef: { groupId: 'offline' },
        realtime: () => ({}),
        message: () => ({
            sendWs: async (packet) => {
                messages.push(packet.command.kind);
            }
        })
    };
    const connection = new WorkshopConnection({ session, own: 'guest' }, 'drawbridge', [], {
        problem: (message) => problems.push(message),
        waiting() {},
        state() {}
    });
    Object.assign(connection, {
        director: { principalId: 'host', sessionId: 'host', epoch: 1 },
        connected: true,
        drawingAttempt: 1,
        join: 1,
        state: { mode: 'drawing', epoch: 1, players: ['guest'] },
        drawing: { state: { attempt: 1, sequence: 1, reservations: [], strokes: [] } }
    });
    const finishes = [];
    for (let i = 0; i < 16; i++) {
        const stroke = connection.input.beginStroke();
        assert.ok(stroke);
        finishes.push(connection.input.endStroke({ style: 'paint', packed: [100, 100] }, stroke));
    }
    assert.equal(connection.input.beginStroke(), undefined);
    assert.match(problems.at(-1), /16 shapes.*awaiting confirmation/);
    connection.pause();
    await Promise.all(finishes);
    assert.deepEqual(messages, ['reserve'], 'no queued reservation, finish or release may enter a later connection');
});
