import { describe, expect, it } from 'vitest';

import { decodeDrawingEvent } from '../../../../apps/dropworks/src/drawing/drawing-event.ts';
import { applyDrawingEvent, createEmptyDrawing, type DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.js';
import { protocol } from '../../../../apps/dropworks/src/multiplayer/workshop-transport.js';

// The current class has no owned construction boundary yet, so these tests set the fields a connected
// workshop holds, as the earlier workshop tests do; Slice 4 re-homes them at its new owners.
const roomRef = { applicationId: 'dropworks', workspaceId: 'default', groupId: 'commands' };
const director = { principalId: 'director', sessionId: 'host', epoch: 1 };
const seats = [{ sessionId: 'host', principalId: 'director' }, { sessionId: 'guest', principalId: 'artist' }];
const join = 7;
const notify = { state() {}, waiting() {}, problem() {}, authority() {} };

// A ready vote counts only on a board with ink.
const seed = [{ strokeId: 'ramp', owner: 'director', style: 'chalk', packed: [30, 40] }];

function activate(attempt: number): DrawingState {
    const event = decodeDrawingEvent({ kind: 'activate', attempt, board: 'pottery', seed }).right!;
    return applyDrawingEvent(createEmptyDrawing(), event, director).right!;
}

function toControl(epoch: number) {
    return { board: 'pottery', epoch, revision: 1, mode: 'drawing', ready: [], players: ['guest', 'host'], seen: {}, frozenSequence: 0, result: '' };
}

type Send = (packet: Record<string, unknown>) => Promise<void>;

function connect(own: string, principalId: string, send: Send): WorkshopConnection {
    const session = {
        roomRef,
        message: () => ({ sendWs: send }),
        realtime: () => ({}),
        snapshot: () => ({ group: { ownerPrincipalId: 'director' }, activeSessions: seats })
    };
    return new WorkshopConnection({ session, own, principalId, rallar: { ws: { status: () => ({ isOpen: true }) } } }, 'pottery', [], notify);
}

/** A room checkpoint read: `refresh` adopts whatever `readCheckpoint` answers now. */
function toDrawing(readCheckpoint: () => DrawingState) {
    return {
        director,
        state: readCheckpoint(),
        async refresh() {
            this.state = readCheckpoint();
            return this.state;
        }
    };
}

function connectGuest(send: Send, readCheckpoint: () => DrawingState): WorkshopConnection {
    const guest = connect('guest', 'artist', send);
    const control = toControl(1);
    Object.assign(guest, {
        director,
        connected: true,
        signal: new AbortController().signal,
        join,
        confirmedJoin: join,
        drawingAttempt: 1,
        state: control,
        control,
        drawing: toDrawing(readCheckpoint)
    });
    return guest;
}

function settlement(command: Promise<unknown>): () => string {
    let outcome = 'pending';
    command.then(() => {
        outcome = 'resolved';
    }, (error: Error) => {
        outcome = error.message;
    });
    return () => outcome;
}

describe('Dropworks workshop commands', () => {
    it('resolves a guest command whose acknowledgement was lost once a retransmission makes the host send its state again', async () => {
        let deliverToGuest = false;
        let guest: WorkshopConnection | undefined;
        const host = connect('host', 'director', async (packet) => {
            if (deliverToGuest) {
                guest!.receive(packet, 'host');
            }
        });
        const checkpoint = activate(1);
        Object.assign(host, {
            director,
            isHost: true,
            connected: true,
            signal: new AbortController().signal,
            drawing: toDrawing(() => checkpoint),
            drawingAttempt: 1
        });
        host.round.replacePlayersAndPruneVotes(['guest', 'host']);
        host.members.add('guest');
        host.joins.set('guest', join);
        guest = connectGuest(async (packet) => host.receive(packet, 'guest'), () => checkpoint);

        const outcome = settlement(guest.request('ready', { ready: true }));
        await host.serial;
        await guest.serial;
        expect(outcome()).toBe('pending');
        expect(host.round.state.ready).toEqual(['guest']);

        deliverToGuest = true;
        guest.flush();
        await host.serial;
        await guest.serial;
        expect(outcome()).toBe('resolved');
        expect(host.round.state.ready).toEqual(['guest']);
    });

    it('resolves a guest command only for the join the host confirmed, and fails it when the host opens a new attempt', async () => {
        const commands: Array<{ seq: number; }> = [];
        const nextAttempt = activate(2);
        let current = activate(1);
        const guest = connectGuest(async (packet) => {
            if (packet.type === 'action') {
                commands.push(packet.command as { seq: number; });
            }
        }, () => current);
        const outcome = settlement(guest.request('ready', { ready: true }));
        const seq = commands[0]!.seq;
        const confirm = (epoch: number, confirmedJoin: number) => ({
            type: 'state',
            protocol,
            directorEpoch: director.epoch,
            sequence: current.sequence,
            joins: { guest: confirmedJoin },
            state: { ...toControl(epoch), revision: 2, seen: { guest: seq } }
        });

        guest.receive(confirm(1, join - 1), 'host');
        await guest.serial;
        expect(outcome()).toBe('pending');

        current = nextAttempt;
        guest.receive(confirm(2, join), 'host');
        await guest.serial;
        expect(outcome()).toBe('Attempt changed');
    });
});
