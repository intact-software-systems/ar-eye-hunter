import { describe, expect, it } from 'vitest';

import type { WorldMotion } from '../../../../apps/dropworks/src/challenges/challenge-world.ts';
import { decodeDrawingCheckpoint } from '../../../../apps/dropworks/src/drawing/drawing-checkpoint.ts';
import type { DrawingState } from '../../../../apps/dropworks/src/drawing/drawing-model.ts';
import { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { FakeWorkshopRoom, settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopSeat } from './fake-workshop-room.ts';

/** What the board would show, as the connection told it. */
class RecordedEvents implements WorkshopConnection.Events {
    readonly rounds: WorkshopConnection.Round[] = [];
    readonly problems: string[] = [];
    readonly motions: WorldMotion[] = [];
    incompatibles = 0;
    waits = 0;

    showRound(round: WorkshopConnection.Round): void {
        this.rounds.push(round);
    }

    showAppointment(): void {}

    showProblem(message: string): boolean {
        this.problems.push(message);
        return false;
    }

    showIncompatible(): void {
        this.incompatibles++;
    }

    showPreview(): void {}

    showMotion(motion: WorldMotion): void {
        this.motions.push(motion);
    }

    showWaitingForHost(): void {
        this.waits++;
    }
}

interface OpenedSeat {
    readonly seat: FakeWorkshopSeat;
    readonly connection: WorkshopConnection;
    readonly events: RecordedEvents;
}

/** A board this build cannot activate: postcard variants end before twelve. */
const UNKNOWN_BOARD = 'postcard1-orchard-12';

async function openSeat(room: FakeWorkshopRoom, sessionId: string): Promise<OpenedSeat> {
    const seat = room.connect(sessionId, 'pottery');
    const events = new RecordedEvents();
    const connection = new WorkshopConnection({ ...seat.dependencies, events, signal: new AbortController().signal });
    await connection.start();
    await settleWorkshop();
    return { seat, connection, events };
}

/** The host opens the room first, then each guest joins its round; other sessions in the room stay silent. */
async function openWorkshop(
    guests: readonly string[],
    silent: readonly string[] = []
): Promise<{ room: FakeWorkshopRoom; host: OpenedSeat; guests: OpenedSeat[]; }> {
    const room = new FakeWorkshopRoom(['host', ...guests, ...silent]);
    const host = await openSeat(room, 'host');
    const opened: OpenedSeat[] = [];
    for (const guest of guests) {
        opened.push(await openSeat(room, guest));
    }
    return { room, host, guests: opened };
}

function readSavedDrawing(room: FakeWorkshopRoom): DrawingState | undefined {
    return decodeDrawingCheckpoint(room.getSavedCheckpoint()?.value).right;
}

function findLastHello(room: FakeWorkshopRoom, from: string): WorkshopPacket.Hello {
    const packet = room.sent.findLast((sent) => sent.from === from && sent.packet.type === 'hello')?.packet;
    if (packet?.type !== 'hello') {
        throw new Error('Expected ' + from + ' to have said hello.');
    }
    return packet;
}

/** The host's latest state, as this build would put it on the wire. */
function findLastState(room: FakeWorkshopRoom): WorkshopPacket.State & { readonly protocol: number; } {
    const packet = room.sent.findLast((sent) => sent.from === 'host' && sent.packet.type === 'state')?.packet;
    if (packet?.type !== 'state') {
        throw new Error('Expected the host to have sent its state.');
    }
    return { ...packet, protocol: WORKSHOP_PROTOCOL };
}

function track(promise: Promise<void>): () => boolean {
    let settled = false;
    void promise.finally(() => {
        settled = true;
    });
    return () => settled;
}

describe('Dropworks workshop connection', () => {
    // B8: a board command is the only path to a rejected activation once the round is open.
    it('keeps the host round when a board change cannot be activated, so a later board change still opens the next attempt', async () => {
        const { room, host } = await openWorkshop([]);
        expect(host.connection.getState()).toMatchObject({ epoch: 1, board: 'pottery' });
        await host.connection.act({ kind: 'board', board: UNKNOWN_BOARD });
        await settleWorkshop();
        expect(host.connection.getState()).toMatchObject({ epoch: 1, board: 'pottery' });
        expect(readSavedDrawing(room)).toMatchObject({ attempt: 1, board: 'pottery' });
        expect(host.events.problems).toEqual([]);
        await host.connection.act({ kind: 'board', board: 'train' });
        await settleWorkshop();
        expect(host.connection.getState()).toMatchObject({ epoch: 2, board: 'train', mode: 'drawing' });
    });

    it('keeps the drop running for every player when the drawing refuses the result the host reports', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        await guest.connection.act({ kind: 'ready' });
        await host.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(guest.connection.getState()?.mode).toBe('running');
        host.connection.advance({ props: {}, ink: [[1, 2, 0, true]] }, 'not-a-result');
        await settleWorkshop();
        expect(readSavedDrawing(room)?.result).toBe('');
        expect(host.connection.getState()?.mode).toBe('running');
        expect(guest.connection.getState()?.mode).toBe('running');
    });

    it('resolves a guest command whose acknowledgement was lost once a retransmission makes the host send its state again', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        const isSettled = track(guest.connection.act({ kind: 'ready' }));
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual(['guest']);
        expect(isSettled()).toBe(false);
        room.delivers = () => true;
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(isSettled()).toBe(true);
        expect(guest.connection.getState()?.ready).toEqual(['guest']);
        expect(guest.events.problems).toEqual([]);
    });

    it('resolves a guest command only for the join the host confirmed, and fails it when the host opens a new attempt', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        const join = findLastHello(room, 'guest').join;
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        const isSettled = track(guest.connection.act({ kind: 'ready' }));
        await settleWorkshop();
        const forEarlierJoin = { ...findLastState(room), joins: { guest: join - 1 } };
        room.deliverRaw('host', 'guest', forEarlierJoin);
        await settleWorkshop();
        expect(isSettled()).toBe(false);
        room.delivers = () => true;
        await host.connection.act({ kind: 'board', board: 'train' });
        // A new attempt starts with the host alone; the guest's next heartbeat asks for the round again.
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(isSettled()).toBe(true);
        expect(guest.events.problems).toEqual(['Attempt changed']);
        expect(guest.connection.getState()).toMatchObject({ epoch: 2, board: 'train', ready: [] });
    });

    it('pauses a guest whose host stays silent past the limit, and interrupts its unconfirmed command', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        const waits = guest.events.waits;
        const isSettled = track(guest.connection.act({ kind: 'ready' }));
        await guest.seat.timers.advance(6000);
        await settleWorkshop();
        expect(guest.events.waits).toBe(waits);
        expect(isSettled()).toBe(false);
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.events.waits).toBe(waits + 1);
        expect(isSettled()).toBe(true);
        expect(guest.events.problems).toEqual(['Drawing interrupted']);
    });

    it('keeps a ready vote the host counted when its guest pauses and joins again', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const firstJoin = findLastHello(room, 'guest').join;
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        void guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual(['guest']);
        // The guest hears nothing past the silence limit, pauses, and its next heartbeat joins again.
        await guest.seat.timers.advance(7500);
        await settleWorkshop();
        room.delivers = () => true;
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(findLastHello(room, 'guest').join).toBeGreaterThan(firstJoin);
        for (const seat of [host, guest, other]) {
            expect(seat.connection.getState()?.ready).toEqual(['guest']);
        }
    });

    it('takes poses only from the current director session for its current appointment', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest'], ['former-host']);
        await guest.connection.act({ kind: 'ready' });
        await host.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(guest.connection.getState()?.mode).toBe('running');
        const motion = {
            type: 'motion',
            protocol: WORKSHOP_PROTOCOL,
            roomRef: room.roomRef,
            directorEpoch: 1,
            epoch: 1,
            number: 1,
            motion: { props: {}, ink: [[1, 2, 0, true]] }
        };
        room.deliverRaw('host', 'guest', { ...motion, directorEpoch: 2 });
        room.deliverRaw('former-host', 'guest', motion);
        room.deliverRaw('former-host', 'guest', { ...motion, number: 2 });
        room.deliverRaw('host', 'guest', motion);
        expect(guest.events.motions).toEqual([motion.motion]);
    });

    it('counts a guest ready vote only for a drawing sequence the host can read', async () => {
        const { room, host } = await openWorkshop(['guest']);
        const { join } = findLastHello(room, 'guest');
        const sequence = readSavedDrawing(room)?.sequence ?? 0;
        const ready = (seq: number, saw: number) => ({
            type: 'action',
            protocol: WORKSHOP_PROTOCOL,
            directorEpoch: 1,
            command: { kind: 'ready', ready: true, seq, join, epoch: 1, sequence: saw }
        });
        room.deliverRaw('guest', 'host', ready(1, sequence + 50));
        room.deliverRaw('guest', 'host', ready(2, 0));
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual([]);
        room.deliverRaw('guest', 'host', ready(3, sequence));
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual(['guest']);
    });

    it('ends the host drawing work quietly once the room appoints another director, and saves nothing more', async () => {
        const { room, host, guests: [guest, second] } = await openWorkshop(['guest', 'second']);
        for (const sender of ['guest', 'second']) {
            const { join } = findLastHello(room, sender);
            const sequence = readSavedDrawing(room)?.sequence ?? 0;
            const command = { kind: 'reserve', strokeId: crypto.randomUUID(), seq: 1, join, epoch: 1, sequence };
            room.deliverRaw(sender, 'host', { type: 'action', protocol: WORKSHOP_PROTOCOL, directorEpoch: 1, command });
            await settleWorkshop();
        }
        expect(readSavedDrawing(room)?.reservations).toHaveLength(2);
        // The host reattaches and starts releasing both reservations while the appointment moves to the guest.
        const releaseSaves = room.holdSaves();
        host.seat.closeSocket();
        host.seat.openSocket();
        await settleWorkshop();
        const appoint = { operation: 'appoint', targetPrincipalId: 'guest', targetSessionId: 'guest', expectedDirectorEpoch: 1 } as const;
        await host.seat.dependencies.rallar.rooms.changeDirector(room.roomRef, appoint, 'appoint-guest');
        releaseSaves();
        await settleWorkshop();
        expect(host.events.problems).toEqual([]);
        expect([guest, second].flatMap((seat) => seat.events.problems)).toEqual([]);
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
        expect(guest.connection.getState()).toMatchObject({ epoch: 1, mode: 'drawing' });
    });

    it('tells the player why the room refused its seat claim', async () => {
        const room = new FakeWorkshopRoom(['host']);
        room.refusesDirectorCommands = 'Director succession is unavailable for this room.';
        const host = await openSeat(room, 'host');

        expect(host.events.problems).toContain('Director succession is unavailable for this room.');
        expect(host.connection.getState()).toBeUndefined();
    });

    it('lets a guest claim space on the board only with a fresh bounded stroke id', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const { join } = findLastHello(room, 'guest');
        const sequence = readSavedDrawing(room)?.sequence ?? 0;
        const reserve = (seq: number, strokeId: string) => ({
            type: 'action',
            protocol: WORKSHOP_PROTOCOL,
            directorEpoch: 1,
            command: { kind: 'reserve', strokeId, seq, join, epoch: 1, sequence }
        });
        room.deliverRaw('guest', 'host', reserve(1, '☃'.repeat(200)));
        await settleWorkshop();
        expect(readSavedDrawing(room)?.reservations).toEqual([]);
        const strokeId = crypto.randomUUID();
        room.deliverRaw('guest', 'host', reserve(2, strokeId));
        await settleWorkshop();
        expect(readSavedDrawing(room)?.reservations).toMatchObject([{ strokeId, sessionId: 'guest' }]);
        expect(guest.events.problems).toEqual([]);
    });

    it('keeps a seat whose re-entry was interrupted eligible to re-enter on the next online heartbeat', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.endByServerClock();
        guest.seat.failRefresh = true;
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(1);
        expect(guest.events.problems).toContain('Connection lost after presence admission');
        guest.seat.failRefresh = false;
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(2);
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(2);
    });

    it('sends board state only to a guest on this build, and the host can tell a player on another build to reload', async () => {
        const { room, host } = await openWorkshop([], ['older-build', 'guest']);
        room.deliverRaw('older-build', 'host', { type: 'hello', revision: -1 });
        await settleWorkshop();
        await openSeat(room, 'guest');
        const states = room.sent.filter((sent) => sent.from === 'host' && sent.packet.type === 'state');
        expect(states.length).toBeGreaterThan(0);
        expect(states.every((sent) => sent.recipients?.includes('older-build') === false)).toBe(true);
        expect(room.sent.filter((sent) => sent.packet.type === 'incompatible').map((sent) => sent.recipients))
            .toEqual([['older-build']]);
        expect(host.events.rounds.at(-1)?.hasIncompatiblePeers).toBe(true);
    });

    it('asks a guest to reload when its host speaks another workshop version, and only then', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest'], ['older-build']);
        room.deliverRaw('older-build', 'guest', { type: 'state', protocol: WORKSHOP_PROTOCOL - 1, directorEpoch: 1 });
        expect(guest.events.incompatibles).toBe(0);
        room.deliverRaw('host', 'guest', { type: 'state', protocol: WORKSHOP_PROTOCOL - 1 });
        expect(guest.events.incompatibles).toBe(1);
    });

    it('confirms a guest reservation only once its drawing holds the sequence the host committed', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        const stroke = guest.connection.input.beginStroke();
        await settleWorkshop();
        const acknowledgement = findLastState(room);
        let granted: boolean | undefined;
        void stroke?.granted.then((value) => {
            granted = value;
        });
        room.deliverRaw('host', 'guest', { ...acknowledgement, sequence: acknowledgement.sequence + 10 });
        await settleWorkshop();
        expect(granted).toBeUndefined();
        room.deliverRaw('host', 'guest', acknowledgement);
        await settleWorkshop();
        expect(granted).toBe(true);
    });

    it('refuses a reservation still unconfirmed when the connection drops', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent, to) => !(sent.from === 'host' && to === 'guest');
        const stroke = guest.connection.input.beginStroke();
        await settleWorkshop();
        const acknowledgement = findLastState(room);
        room.deliverRaw('host', 'guest', { ...acknowledgement, sequence: acknowledgement.sequence + 10 });
        await settleWorkshop();
        guest.seat.closeSocket();
        expect(await stroke?.granted).toBe(false);
        expect(guest.connection.input.pending).toBeNull();
    });

    it('admits up to sixteen local gestures and sends none of the queued ones after a disconnect', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = (sent) => sent.from !== 'guest';
        const input = guest.connection.input;
        const finishes: Promise<void>[] = [];
        for (let gesture = 0; gesture < 16; gesture++) {
            const stroke = input.beginStroke();
            expect(stroke).toBeDefined();
            finishes.push(input.endStroke({ style: 'paint', packed: [100, 100] }, stroke?.strokeId ?? ''));
        }
        expect(input.beginStroke()).toBeUndefined();
        expect(guest.events.problems.at(-1)).toMatch(/16 shapes.*awaiting confirmation/);
        guest.seat.closeSocket();
        await Promise.all(finishes);
        await settleWorkshop();
        const actions = room.sent.filter((sent) => sent.from === 'guest' && sent.packet.type === 'action');
        expect(actions.map((sent) => sent.packet.type === 'action' && sent.packet.command.kind)).toEqual(['reserve']);
    });
});
