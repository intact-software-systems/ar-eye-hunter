import { expect, test } from 'vitest';
import { WorkshopDrawing } from '../src/multiplayer/workshop-drawing.js';

test('only an acknowledged room save makes a stroke visible to its successor', async () => {
    let saved;
    const gate = Promise.withResolvers();
    const room = {
        snapshot: () => ({ group: { checkpoint: saved } }),
        refresh: async () => {},
        roomRef: { applicationId: 'dropworks', workspaceId: 'test', groupId: 'workshop' }
    };
    const rooms = { update: async ({ roomCheckpoint }) => {
        expect(roomCheckpoint.expectedRevision).toBe(saved?.revision ?? 0);
        await gate.promise;
        saved = { revision: roomCheckpoint.expectedRevision + 1, value: roomCheckpoint.value };
        return room.snapshot();
    } };
    const first = { epoch: 1, principalId: 'alice', sessionId: 'first' };
    const drawing = new WorkshopDrawing(rooms, room, first);
    const stroke = { strokeId: 'bridge', owner: 'guest', style: 'chalk', packed: [300, 400] };
    const pending = drawing.activate(1, 'pottery', [stroke]);
    expect(drawing.state.strokes).toEqual([]);
    gate.resolve();
    await pending;
    const successor = new WorkshopDrawing(rooms, room, { epoch: 2, principalId: 'bob', sessionId: 'next' });
    await successor.refresh();
    expect(successor.state.strokes).toEqual([stroke]);
    expect(successor.state.board).toBe('pottery');
});
