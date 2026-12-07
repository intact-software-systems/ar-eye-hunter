import assert from 'node:assert/strict';
import { test } from 'vitest';
import { WorkshopRound } from '../src/multiplayer/workshop-round.js';
import { applyBoardEvent } from '../src/multiplayer/workshop-record.ts';
import { emptyDrawing } from '../src/drawing/drawing-model.ts';

test('a new director restores challenge, frozen run and committed result from the board', () => {
    const host = { principalId: 'first', sessionId: 'h' };
    const seed = [{ owner: 'artist', strokeId: 'ramp', style: 'chalk', packed: [30, 40] }];
    const drawing = applyBoardEvent(emptyDrawing(), { kind: 'activate', attempt: 3, board: 'pottery', seed }, host);
    assert.equal(drawing.board, 'pottery');
    const round = new WorkshopRound('drawbridge', 'replacement');
    round.restore(drawing);
    assert.equal(round.state.board, 'pottery');
    assert.deepEqual(round.state.ready, []);
    const frozen = applyBoardEvent(drawing, { kind: 'freeze', attempt: 3, expectedSequence: 1 }, host);
    round.restore(frozen);
    assert.equal(round.state.mode, 'running');
    const motion = { props: {}, ink: [[1, 2, 0, true]] };
    const finished = applyBoardEvent(frozen, { kind: 'result', attempt: 3, frozenSequence: 2, result: 'sheltered', motion }, host);
    round.restore(finished);
    assert.equal(round.state.mode, 'finished');
    assert.equal(round.state.result, 'sheltered');
    assert.deepEqual(finished.motion, motion);
    assert.deepEqual(finished.strokes, seed);
});

test('only the current director session can send poses for the current authority epoch', async () => {
    const { WorkshopConnection } = await import('../src/multiplayer/workshop-connection.js');
    const { protocol } = await import('../src/multiplayer/workshop-transport.js');
    const host = { principalId: 'new', sessionId: 'new-device', epoch: 4 };
    const old = { principalId: 'old', sessionId: 'old-device' };
    const poses = [];
    const session = { roomRef: {}, message: () => ({}), realtime: () => ({}),
        snapshot: () => ({ activeSessions: [host, old] }) };
    const guest = new WorkshopConnection({ session, own: 'guest-device', principalId: 'guest' }, 'drawbridge', [], {
        motion: value => poses.push(value)
    });
    Object.assign(guest, { connected: true, director: host, state: { mode: 'running', epoch: 2 } });
    const packet = { type: 'motion', protocol, directorEpoch: 4, epoch: 2, number: 1, motion: 'accepted' };
    guest.receive({ ...packet, directorEpoch: 3 }, host.sessionId);
    guest.receive(packet, old.sessionId);
    guest.receive({ ...packet, directorEpoch: 3 }, old.sessionId);
    guest.receive(packet, host.sessionId);
    assert.deepEqual(poses, ['accepted']);
});

test('automatic succession waits through reconnect and deputy reservations before a player claim', async () => {
    const { workshopDirectorCommand } = await import('../src/multiplayer/workshop-succession.js');
    const guest = { principalId: 'guest', sessionId: 'g' };
    const view = { appointment: { principalId: 'old', sessionId: 'o', epoch: 3 },
        succession: { deputyPrincipalId: 'deputy', directorLeaseExpiresAtEpochMs: 100,
            reconnectWindowMs: 5000, deputyWindowMs: 2000, loss: null } };
    const clock = now => deadline => now < deadline ? 'before' : 'at-or-after';
    assert.equal(workshopDirectorCommand(view, guest, 'old', clock(5099)), undefined);
    assert.equal(workshopDirectorCommand(view, guest, 'old', clock(7099)), undefined);
    assert.deepEqual(workshopDirectorCommand(view, { ...guest, principalId: 'deputy' }, 'old', clock(5100)),
        { operation: 'claim-deputy', expectedDirectorEpoch: 3 });
    assert.deepEqual(workshopDirectorCommand(view, guest, 'old', clock(7100)), { operation: 'claim-player', expectedDirectorEpoch: 3 });
});

test('a full-size drawing fits the atomic retry checkpoint and a lost advance acknowledgement preserves its exact board', async () => {
    const { assertRoomDocumentAdvance } = await import('@shared/api/room-directors/room-document-advance.ts');
    const { WorkshopConnection } = await import('../src/multiplayer/workshop-connection.js');
    const { MAX_SHAPES, MAX_STROKE_POINTS } = await import('../src/drawing/ink.js');
    const seed = Array.from({ length: MAX_SHAPES }, (_, index) => ({ strokeId: crypto.randomUUID(),
        owner: 'guest-' + index.toString(16).padStart(64, '0'),
        style: 'pencil', packed: Array.from({ length: MAX_STROKE_POINTS * 2 }, (_, i) => i % 2 ? 900 : 1600) }));
    const { validateALMessageResourceLimits } = await import('@shared/al-contracts/al-message-resource-limits.ts');
    const transition = { board: 'pottery', seed };
    const { workshopCheckpoint } = await import('../src/multiplayer/workshop-checkpoint.js');
    const checkpoint = workshopCheckpoint(transition.board, transition.seed);
    assert.ok(new TextEncoder().encode(JSON.stringify(checkpoint)).length <= 16 * 1024);
    assert.deepEqual(validateALMessageResourceLimits({ roomDocumentCheckpoint: checkpoint }), []);
    const director = { epoch: 2, sessionId: 'new-host', principalId: 'new' };
    assertRoomDocumentAdvance({ expectedDirectorEpoch: 2, expectedGeneration: 3, checkpoint });
    const session = { roomRef: {}, realtime: () => ({}), message: () => ({}), refresh: async () => {},
        snapshot: () => ({ group: { metadata: { roomDocumentGeneration: 4, roomDocumentCheckpoint: checkpoint } } }) };
    const host = new WorkshopConnection({ session, own: 'new-host', principalId: 'new' }, 'drawbridge', [], {});
    Object.assign(host, { director, isHost: true, drawingAttempt: 3, signal: new AbortController().signal });
    host.bind = async () => { throw new Error('response lost'); };
    host.openDrawing = async attempt => { host.drawingAttempt = attempt; host.drawing = { state: emptyDrawing() }; };
    host.edit = async event => { host.drawing.state = applyBoardEvent(host.drawing.state, { ...event, attempt: 4 }, director); };
    await host.nextAttempt({ epoch: 4, ...transition });
    assert.equal(host.round.state.epoch, 4);
    assert.equal(host.round.state.board, 'pottery');
    assert.deepEqual(host.drawing.state.strokes, seed);
});

test('fresh reservation IDs are bounded while a historical long ID still replays', async () => {
    const { WorkshopConnection } = await import('../src/multiplayer/workshop-connection.js');
    const director = { principalId: 'director', sessionId: 'h', epoch: 1 };
    const guest = { principalId: 'artist', sessionId: 'g' };
    const session = { roomRef: {}, message: () => ({}), realtime: () => ({}), snapshot: () => ({ activeSessions: [director, guest] }) };
    const host = new WorkshopConnection({ session, principalId: director.principalId, own: director.sessionId }, 'drawbridge', [], { state() {} });
    Object.assign(host, { director, isHost: true, connected: true });
    host.round.roster(['h', 'g']);
    host.drawing = { state: applyBoardEvent(emptyDrawing(), { kind: 'activate', attempt: 1, board: 'pottery', seed: [] }, director) };
    const historical = '\u2603'.repeat(200);
    assert.ok(applyBoardEvent(host.drawing.state, { kind: 'reserve', attempt: 1, ...guest, strokeId: historical }, director));
    host.edit = async event => { host.drawing.state = applyBoardEvent(host.drawing.state, event, director); };
    await host.accept('g', { kind: 'reserve', epoch: 1, seq: 1, strokeId: historical });
    assert.equal(host.drawing.state.reservations.length, 0);
    const id = crypto.randomUUID();
    await host.accept('g', { kind: 'reserve', epoch: 1, seq: 2, strokeId: id });
    assert.equal(host.drawing.state.reservations[0].strokeId, id);
});

test('a second disconnect during seat recovery leaves the workshop eligible to rejoin', async () => {
    const { WorkshopConnection } = await import('../src/multiplayer/workshop-connection.js');
    const session = {
        roomRef: { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' },
        message: () => ({}), realtime: () => ({}),
        refresh: async () => { throw new Error('Connection lost after presence admission'); }
    };
    const workshop = new WorkshopConnection({
        own: 'former-host', principalId: 'owner', session,
        rallar: { connect: async () => {}, rooms: { join: async () => {} } }
    }, 'drawbridge', [], { problem() {} });
    workshop.signal = new AbortController().signal;
    workshop.needsRoomConnection = true;
    await workshop.restoreSeat();
    assert.equal(workshop.needsRoomConnection, true, 'retry the interrupted re-entry on the next online heartbeat');
});
