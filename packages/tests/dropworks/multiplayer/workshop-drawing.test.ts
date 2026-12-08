import {
    describe,
    expect,
    it
} from 'vitest';

import { validateALMessageResourceLimits } from '@shared/al-contracts/al-message-resource-limits.ts';
import type { RoomCheckpoint } from '@shared/api/room-directors/room-checkpoint.ts';

import {
    MAX_SHAPES,
    MAX_STROKE_POINTS
} from '../../../../apps/dropworks/src/drawing/ink.ts';
import type { DrawingStroke } from '../../../../apps/dropworks/src/drawing/ink.ts';
import { WorkshopDrawing } from '../../../../apps/dropworks/src/multiplayer/workshop-drawing.ts';

const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'workshop' };
const stroke: DrawingStroke = { strokeId: 'bridge', owner: 'guest', style: 'chalk', packed: [300, 400] };

/**
 * One room whose saved checkpoint every drawing reads. `update` checks the optimistic revision as the server does,
 * then applies the save and can lose its reply.
 */
class FakeRoom implements WorkshopDrawing.Rooms, WorkshopDrawing.Session {
    readonly roomRef = roomRef;
    saved: RoomCheckpoint | undefined;
    saves: RoomCheckpoint.Save[] = [];
    gate: Promise<void> = Promise.resolve();
    loseReply = false;
    /** Another build's checkpoint, stored over this save before the reply is read back. */
    overwrittenBy: RoomCheckpoint | undefined = undefined;

    async update(save: WorkshopDrawing.CheckpointSave): Promise<WorkshopDrawing.Room> {
        this.saves.push(save.roomCheckpoint);
        expect(save.roomCheckpoint.expectedRevision).toBe(this.saved?.revision ?? 0);
        await this.gate;
        this.saved = this.overwrittenBy ??
            { revision: save.roomCheckpoint.expectedRevision + 1, value: save.roomCheckpoint.value };
        if (this.loseReply) {
            throw new Error('Response lost after commit');
        }
        return this.snapshot();
    }

    async refresh(): Promise<WorkshopDrawing.Session> {
        return this;
    }

    snapshot(): WorkshopDrawing.Room {
        return { group: { checkpoint: this.saved } };
    }
}

function createDrawing(room: FakeRoom, director: WorkshopDrawing.Director): WorkshopDrawing {
    return new WorkshopDrawing({ rooms: room, session: room, director, signal: new AbortController().signal });
}

describe('Dropworks workshop drawing', () => {
    it('makes a stroke visible to a successor only once the room acknowledges the save, and the successor saves on top of it', async () => {
        const room = new FakeRoom();
        const gate = Promise.withResolvers<void>();
        room.gate = gate.promise;
        const drawing = createDrawing(room, { epoch: 1, principalId: 'alice', sessionId: 'first' });
        const pending = drawing.activate({ epoch: 1, board: 'pottery', seed: [stroke] });
        expect(drawing.state.strokes).toEqual([]);
        gate.resolve();
        await pending;
        const successor = createDrawing(room, { epoch: 2, principalId: 'bob', sessionId: 'next' });
        expect((await successor.refresh()).right).toBe(successor.state);
        expect(successor.state).toMatchObject({ board: 'pottery', strokes: [stroke] });
        await successor.activate({ epoch: 2, board: 'pottery', seed: successor.state.strokes });
        expect(room.saves.map((save) => save.expectedRevision)).toEqual([0, 1]);
        expect(room.saved?.revision).toBe(2);
    });

    it('keeps a full board whose save committed before its reply was lost, within the room message limit', async () => {
        const room = new FakeRoom();
        room.loseReply = true;
        const seed = Array.from({ length: MAX_SHAPES }, (_, index) => ({
            strokeId: crypto.randomUUID(),
            owner: 'guest-' + index.toString(16).padStart(64, '0'),
            style: 'pencil' as const,
            packed: Array.from({ length: MAX_STROKE_POINTS * 2 }, (_, i) => i % 2 ? 900 : 1600)
        }));
        const drawing = createDrawing(room, { epoch: 2, sessionId: 'new-host', principalId: 'new' });
        const activated = await drawing.activate({ epoch: 4, board: 'pottery', seed });
        expect(validateALMessageResourceLimits(room.saved)).toEqual([]);
        expect(activated.right).toMatchObject({ attempt: 4, strokes: seed });
        expect(drawing.state).toMatchObject({ attempt: 4, strokes: seed });
    });

    // B8: the host advances its round only on a successful activation.
    it('refuses to activate a board this build does not know and saves nothing', async () => {
        const room = new FakeRoom();
        const drawing = createDrawing(room, { epoch: 1, principalId: 'alice', sessionId: 'first' });
        const activated = await drawing.activate({ epoch: 2, board: 'postcard1-orchard-12', seed: [] });
        expect(activated.left).toBe('unknown-board');
        expect(room.saves).toEqual([]);
        expect(drawing.state.attempt).toBe(0);
    });

    it('adopts only a newer stored revision and keeps its drawing when a stored one cannot be restored', async () => {
        const room = new FakeRoom();
        const drawing = createDrawing(room, { epoch: 1, principalId: 'alice', sessionId: 'first' });
        await drawing.activate({ epoch: 1, board: 'pottery', seed: [stroke] });
        const restored = drawing.state;
        expect(drawing.setCheckpoint({ revision: 1, value: { seed: [] } }).right).toBe(restored);
        expect(drawing.setCheckpoint({ revision: 2, value: { seed: [] } }).left).toBe('invalid-checkpoint');
        expect(drawing.state).toBe(restored);
    });

    it('answers a stored checkpoint this build cannot restore as a rejection, on a read and on a save read-back', async () => {
        const room = new FakeRoom();
        const drawing = createDrawing(room, { epoch: 1, principalId: 'alice', sessionId: 'first' });
        await drawing.activate({ epoch: 1, board: 'pottery', seed: [stroke] });
        const kept = drawing.state;
        room.overwrittenBy = { revision: 5, value: { seed: [] } };
        const edited = await drawing.edit({ kind: 'undo', attempt: 1, strokeId: stroke.strokeId }, {
            principalId: 'guest',
            sessionId: 'second'
        });
        expect(edited.left).toBe('invalid-checkpoint');
        expect((await drawing.refresh()).left).toBe('invalid-checkpoint');
        expect(drawing.state).toBe(kept);
    });
});
