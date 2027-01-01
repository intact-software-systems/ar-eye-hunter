import { describe, expect, it } from 'vitest';

import { WorkshopConnection } from '../../../../apps/dropworks/src/multiplayer/workshop-connection.ts';
import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { FakeWorkshopRoom, FakeWorkshopSeat, settleWorkshop } from './fake-workshop-room.ts';
import { openSeat, openWorkshop, readSavedDrawing, RecordedEvents } from './open-workshop-seats.ts';
import { passTime } from './play-workshop-seats.ts';

/** A board this build cannot activate: postcard variants end before twelve. */
const UNKNOWN_BOARD = 'postcard1-orchard-12';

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
        await passTime([host, guest], 7500);
        room.delivers = () => true;
        await passTime([host, guest], 1500);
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
        guest.seat.endConnection('server-clock-ended: Remote clock observation has expired.');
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

    it('re-enters the room when the page gave up reconnecting its socket', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.closeSocket();
        guest.seat.endConnection('reconnect-exhausted');
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(1);
        guest.seat.openSocket();
        await settleWorkshop();
        expect(guest.connection.isConnected()).toBe(true);
    });

    it.each(['connection-replaced', 'rallar-disconnect'])('never re-enters the room by itself after %s', async (reason) => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.closeSocket();
        guest.seat.endConnection(reason);
        await guest.seat.timers.advance(1500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(0);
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
});

describe('a seat is told what it waits for', () => {
    it('is its host when the room has just appointed one', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        expect(guest.events.waitsFor).toEqual(['host']);
    });

    it('is its host when only the host went silent', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = ({ from }) => from !== 'host';
        const waits = guest.events.waits;
        await guest.seat.timers.advance(7_500);
        await settleWorkshop();
        expect(guest.events.waits).toBe(waits + 1);
        expect(guest.events.waitsFor.at(-1)).toBe('host');
    });

    it.each(['host', 'guest'])('is its own connection while the %s comes back by itself, then the host', async (player) => {
        const { host, guests: [guest] } = await openWorkshop(['guest']);
        const cutOff = player === 'host' ? host : guest;
        cutOff.seat.closeSocket();
        await cutOff.seat.timers.advance(60_000);
        cutOff.seat.endConnection('reconnect-exhausted');
        cutOff.seat.failConnect = true;
        await cutOff.seat.timers.advance(3_000);
        await settleWorkshop();
        expect(cutOff.events.waitsFor.at(-1)).toBe('connection');

        cutOff.seat.failConnect = false;
        cutOff.seat.openSocket();
        await cutOff.seat.timers.advance(1_500);
        await settleWorkshop();
        expect(cutOff.events.waitsFor.at(-1)).toBe('host');
        expect(cutOff.connection.isConnected()).toBe(true);
    });

    it('is its own connection for a short loss, then the host', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.closeSocket();
        expect(guest.events.waitsFor.at(-1)).toBe('connection');
        guest.seat.openSocket();
        expect(guest.events.waitsFor.at(-1)).toBe('host');
        await settleWorkshop();
        expect(guest.connection.isConnected()).toBe(true);
    });

    it.each(['connection-replaced', 'rallar-disconnect'])('is not a connection that ended for good: %s', async (reason) => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.endConnection(reason);
        expect(guest.events.waitsFor.at(-1)).toBe('host');
    });

    it('is its host at once when its socket closed and opened again during its first reads', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = ({ from }) => from !== 'host';
        guest.seat.closeSocket();
        guest.seat.openSocket();
        guest.seat.closeSocket();
        await settleWorkshop();
        expect(guest.events.waitsFor.at(-1)).toBe('connection');
        guest.seat.openSocket();
        expect(guest.events.waitsFor.at(-1)).toBe('host');
    });

    it('is still its own connection when another end interrupts its way back', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.endConnection('reconnect-exhausted');
        guest.seat.endConnection('rallar-disconnect');
        const connects = guest.seat.connects;
        expect(guest.events.waitsFor.at(-1)).toBe('connection');
        await guest.seat.timers.advance(1_500);
        expect(guest.seat.connects).toBe(connects + 1);
    });

    it.each([
        ['closes and opens again', (seat: FakeWorkshopSeat) => {
            seat.closeSocket();
            seat.openSocket();
        }],
        ['ends for good', (seat: FakeWorkshopSeat) => seat.endConnection('connection-replaced')]
    ])('is its host once the seat is restored, also when its connection %s meanwhile', async (_, interrupt) => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const release = await holdRestore(room, guest.seat);
        interrupt(guest.seat);
        expect(guest.events.waitsFor.at(-1)).toBe('connection');
        release();
        await settleWorkshop();
        expect(guest.events.waitsFor.at(-1)).toBe('host');
        await guest.seat.timers.advance(6_000);
        expect(guest.seat.connects).toBe(1);
    });

    it('is its own connection when that is lost again while the seat is restored, which then starts over', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const release = await holdRestore(room, guest.seat);
        guest.seat.endConnection('server-clock-ended: Browser page suspension invalidated its server clock.');
        release();
        await settleWorkshop();
        expect(guest.connection.isConnected()).toBe(false);
        expect(guest.events.waitsFor.at(-1)).toBe('connection');

        guest.seat.openSocket();
        await guest.seat.timers.advance(6_000);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(2);
        expect(guest.connection.isConnected()).toBe(true);
        expect(guest.events.waitsFor.at(-1)).toBe('host');
    });

    it('restores the seat once, however many heartbeats that takes', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const release = await holdRestore(room, guest.seat);
        await guest.seat.timers.advance(4_500);
        await settleWorkshop();
        expect(guest.seat.connects).toBe(1);
        release();
        await settleWorkshop();
        expect(guest.connection.isConnected()).toBe(true);
    });
});

/** Ends the seat's connection, keeps the host silent, and holds the read its way back needs until released. */
async function holdRestore(room: FakeWorkshopRoom, seat: FakeWorkshopSeat): Promise<() => void> {
    const held = Promise.withResolvers<void>();
    room.delivers = ({ from }) => from !== 'host';
    room.beforeCheckpointAnswer = () => held.promise;
    seat.endConnection('reconnect-exhausted');
    seat.openSocket();
    await seat.timers.advance(1_500);
    await settleWorkshop();
    return () => held.resolve();
}

describe('a guest is told that the seat has ended', () => {
    it('instead of waiting for the host, and the seat asks the room for nothing more', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        guest.seat.endConnection('server-clock-ended: Remote clock observation has expired.');
        guest.seat.endSession();
        await settleWorkshop();
        const sent = room.sent.length;

        guest.seat.openSocket();
        await guest.seat.timers.advance(60_000);
        await settleWorkshop();

        expect(guest.events.seatEnds).toEqual([guest.events.waits]);
        expect(guest.seat.connects).toBe(0);
        expect(room.sent.slice(sent).filter(({ from }) => from === 'guest')).toEqual([]);
        expect(guest.events.problems).toEqual([]);
    });

    it('as the last word, also when its connection was lost again while the seat was restored', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        const release = await holdRestore(room, guest.seat);
        guest.seat.endConnection('server-clock-ended: Browser page suspension invalidated its server clock.');
        guest.seat.endSession();
        release();
        await settleWorkshop();
        expect(guest.events.seatEnds).toEqual([guest.events.waits]);
    });

    it('when the seat ended before the workshop opened', async () => {
        const room = new FakeWorkshopRoom(['host', 'guest']);
        await openSeat(room, 'host');
        const seat = room.connect('guest', 'pottery');
        seat.endSession();
        const events = new RecordedEvents();
        const connection = new WorkshopConnection({
            ...seat.dependencies,
            events,
            signal: new AbortController().signal
        });
        await connection.start();
        expect(events.seatEnds).toHaveLength(1);
        expect(events.problems).toEqual([]);
        expect(seat.isFollowed).toBe(false);
    });

    it('but not while only the connection is lost', async () => {
        const { guests: [guest] } = await openWorkshop(['guest']);
        const waits = guest.events.waits;
        guest.seat.closeSocket();
        await guest.seat.timers.advance(60_000);
        expect(guest.events.waits).toBe(waits + 1);
        expect(guest.events.seatEnds).toEqual([]);
        guest.seat.openSocket();
        await settleWorkshop();
        expect(guest.connection.isConnected()).toBe(true);
    });
});
