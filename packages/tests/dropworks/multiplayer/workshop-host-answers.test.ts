import { describe, expect, it } from 'vitest';

import { WORKSHOP_PROTOCOL } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import type { WorkshopPacket } from '../../../../apps/dropworks/src/multiplayer/workshop-protocol.ts';
import { settleWorkshop } from './fake-workshop-room.ts';
import type { FakeWorkshopRoom } from './fake-workshop-room.ts';
import { openWorkshop, readSavedDrawing } from './open-workshop-seats.ts';
import { draw, LOSE_HOST_ANSWERS, passTime, readActions, readSavedMarks } from './play-workshop-seats.ts';

describe('Dropworks host that answers guests while it saves (D1163)', () => {
    it('keeps its guests connected through a long save, and tells them nothing the save has not stored', async () => {
        const { room, host, guests: [guest, other] } = await openWorkshop(['guest', 'other']);
        const saved = readSavedDrawing(room)?.sequence ?? 0;
        const sentBefore = room.sent.length;
        const release = room.holdSaves();
        void draw(host, 5);
        await passTime([host, guest, other], 20_000);
        expect([guest.events.waits, other.events.waits]).toEqual([1, 1]);
        const answers = room.sent.slice(sentBefore).filter((sent) => sent.from === 'host').map((sent) => sent.packet);
        expect(answers.length).toBeGreaterThan(0);
        for (const answer of answers) {
            expect(answer.type).toBe('pulse');
            expect(answer.type === 'pulse' && answer.sequence).toBe(saved);
        }
        expect(guest.connection.getState()?.strokes).toHaveLength(1);
        release();
        await passTime([host, guest, other], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(2);
    });

    it('sends a guest that missed the last round it published that round again, not the one it is saving', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        await draw(host, 5);
        const published = readSavedDrawing(room)?.sequence ?? 0;
        room.delivers = () => true;
        const release = room.holdSaves();
        void draw(host, 6);
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(2);
        expect(guest.connection.isConnected()).toBe(true);
        const answers = room.sent.filter((sent) => sent.from === 'host').slice(-2).map((sent) => sent.packet);
        expect(answers.map((answer) => 'sequence' in answer && answer.sequence)).toEqual([published, published]);
        release();
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.strokes).toHaveLength(3);
    });

    it('does not show the vote that starts the drop until the frozen drawing is saved', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest']);
        room.delivers = LOSE_HOST_ANSWERS;
        void guest.connection.act({ kind: 'ready' });
        await settleWorkshop();
        expect(host.connection.getState()?.ready).toEqual(['guest']);
        room.delivers = () => true;
        const release = room.holdSaves();
        void host.connection.act({ kind: 'ready' });
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.ready).toEqual(['guest']);
        expect(guest.connection.getState()?.mode).toBe('drawing');
        release();
        await passTime([host, guest], 3000);
        expect(guest.connection.getState()?.mode).toBe('running');
    });

    it.each([
        ['a join it has not admitted', (hello: WorkshopPacket.Hello) => ({ ...hello, join: hello.join + 1 })],
        ['another attempt', (hello: WorkshopPacket.Hello) => ({ ...hello, epoch: hello.epoch + 1 })],
        ['a later drawing', (hello: WorkshopPacket.Hello) => ({ ...hello, sequence: hello.sequence + 1 })]
    ])('lets a hello of %s wait for the save', async (_case, change) => {
        const { room, host } = await openWorkshop(['guest']);
        const hello = readLastHello(room, 'guest');
        const release = room.holdSaves();
        void draw(host, 5);
        await settleWorkshop();
        const sentBefore = room.sent.length;
        room.deliverRaw('guest', 'host', { ...change(hello), protocol: WORKSHOP_PROTOCOL });
        await settleWorkshop();
        expect(room.sent.slice(sentBefore)).toEqual([]);
        release();
        await settleWorkshop();
        expect(room.sent.slice(sentBefore).some((sent) => sent.from === 'host')).toBe(true);
    });
});

describe('Dropworks host that paces its answers to a guest', () => {
    const REPEATS = 40;

    it.each([
        ['nothing new', (hello: WorkshopPacket.Hello) => hello],
        ['no round yet', (hello: WorkshopPacket.Hello) => ({ ...hello, revision: -1 })],
        ['a new join each time', (hello: WorkshopPacket.Hello, turn: number) => ({ ...hello, join: hello.join + turn })],
        ['a later drawing', (hello: WorkshopPacket.Hello) => ({ ...hello, sequence: hello.sequence + 1000 })],
        ['a later attempt', (hello: WorkshopPacket.Hello) => ({ ...hello, epoch: hello.epoch + 1000 })],
        ['another build', (hello: WorkshopPacket.Hello) => ({ ...hello, protocol: WORKSHOP_PROTOCOL + 1 })]
    ])('answers six at once and then two a second when they hold %s', async (_case, change) => {
        const { room, host } = await openWorkshop(['guest', 'other']);
        // The hellos of the opening are spent; three quiet seconds fill the guest's allowance again.
        await host.seat.timers.advance(3000);
        await settleWorkshop();
        const hello = readLastHello(room, 'guest');
        const sentBefore = room.sent.length;
        const readAnswers = (to: string) => room.sent.slice(sentBefore).filter((sent) => sent.from === 'host' && sent.recipients?.includes(to)).length;
        let turn = 0;
        const repeat = async () => {
            for (let sent = 0; sent < REPEATS; sent++) {
                turn++;
                room.deliverRaw('guest', 'host', { protocol: WORKSHOP_PROTOCOL, ...change(hello, turn) });
            }
            await settleWorkshop();
        };
        await repeat();
        expect(readAnswers('guest')).toBe(6);
        room.deliverRaw('other', 'host', { ...readLastHello(room, 'other'), protocol: WORKSHOP_PROTOCOL });
        await settleWorkshop();
        expect(readAnswers('other')).toBe(1);
        await host.seat.timers.advance(1000);
        await repeat();
        expect(readAnswers('guest')).toBe(8);
    });
});

describe('Dropworks host whose guest names a later drawing or attempt', () => {
    it.each([
        ['drawing', (hello: WorkshopPacket.Hello) => ({ ...hello, sequence: hello.sequence + 1000 })],
        ['attempt', (hello: WorkshopPacket.Hello) => ({ ...hello, epoch: hello.epoch + 1000 })]
    ])('reads once for a later %s the room does not hold, and again after ten seconds', async (_case, change) => {
        const { room, host } = await openWorkshop(['guest', 'other']);
        room.checkpointReads.length = 0;
        const claim = async (from: string) => {
            const hello = { ...change(readLastHello(room, from)), protocol: WORKSHOP_PROTOCOL };
            const sentBefore = room.sent.length;
            room.deliverRaw(from, 'host', hello);
            await settleWorkshop();
            expect(room.sent.slice(sentBefore).filter((sent) => sent.from === 'host')).toHaveLength(1);
        };
        for (let turn = 0; turn < 9; turn++) {
            await host.seat.timers.advance(1000);
            await claim('guest');
        }
        expect(readHostReads(room)).toHaveLength(1);
        await claim('other');
        expect(readHostReads(room)).toHaveLength(2);
        await host.seat.timers.advance(2000);
        await claim('guest');
        expect(readHostReads(room)).toHaveLength(3);
    });

    it('answers a guest that holds a later drawing of the room from one read, each time', async () => {
        const { room, host } = await openWorkshop(['guest']);
        const hello = readLastHello(room, 'guest');
        for (const mark of [5, 6]) {
            room.givesUpSave = () => true;
            await draw(host, mark).catch(() => {});
            room.commitLateSave();
            room.givesUpSave = () => false;
            room.checkpointReads.length = 0;
            const sequence = readSavedDrawing(room)?.sequence ?? 0;
            expect(sequence).toBeGreaterThan(hello.sequence);
            room.deliverRaw('guest', 'host', { ...hello, sequence, protocol: WORKSHOP_PROTOCOL });
            await settleWorkshop();
            expect(readHostReads(room)).toHaveLength(1);
            expect(room.sent.at(-1)?.packet).toMatchObject({ sequence });
        }
    });

    it('counts the ten seconds from the end of a slow read', async () => {
        const { room, host } = await openWorkshop(['guest']);
        const answered = Promise.withResolvers<void>();
        room.checkpointReads.length = 0;
        room.beforeCheckpointAnswer = () => answered.promise;
        const hello = readLastHello(room, 'guest');
        const claim = { ...hello, sequence: hello.sequence + 1000, protocol: WORKSHOP_PROTOCOL };
        room.deliverRaw('guest', 'host', claim);
        await settleWorkshop();
        await host.seat.timers.advance(11_000);
        answered.resolve();
        await settleWorkshop();
        room.deliverRaw('guest', 'host', claim);
        await settleWorkshop();
        expect(readHostReads(room)).toHaveLength(1);
    });

    it('admits a new join only once an unanswered read is made again', async () => {
        const { room, host } = await openWorkshop(['guest']);
        const stored = room.getSavedCheckpoint();
        room.checkpointReads.length = 0;
        room.beforeCheckpointAnswer = () => Promise.reject(new Error('The server did not answer.'));
        const hello = readLastHello(room, 'guest');
        const join = hello.join + 1;
        const claim = { ...hello, join, sequence: hello.sequence + 1, protocol: WORKSHOP_PROTOCOL };
        const readConfirmedJoins = () => room.sent.flatMap(({ packet }) => packet.type === 'state' ? [packet.joins.guest] : []);
        room.deliverRaw('guest', 'host', claim);
        await settleWorkshop();
        room.beforeCheckpointAnswer = () => Promise.resolve();
        await draw(host, 5);
        expect(readConfirmedJoins()).not.toContain(join);
        expect(room.getSavedCheckpoint()).not.toEqual(stored);
        room.deliverRaw('guest', 'host', { ...claim, sequence: hello.sequence + 1000 });
        await settleWorkshop();
        expect(readHostReads(room)).toHaveLength(2);
        expect(readConfirmedJoins()).toContain(join);
    });
});

describe('Dropworks host whose guest repeats a command', () => {
    it('sends the round to that guest alone, six times at once and then two a second, and still takes its drawing', async () => {
        const { room, host, guests: [guest] } = await openWorkshop(['guest', 'other']);
        await draw(guest, 5);
        await host.seat.timers.advance(3000);
        await settleWorkshop();
        const outdated = readLastAction(room, 'guest');
        const sentBefore = room.sent.length;
        const readRecipients = () => room.sent.slice(sentBefore).filter((sent) => sent.from === 'host').map((sent) => sent.recipients);
        const repeat = async () => {
            for (let sent = 0; sent < 40; sent++) {
                room.deliverRaw('guest', 'host', { ...outdated, protocol: WORKSHOP_PROTOCOL });
            }
            await settleWorkshop();
        };
        await repeat();
        expect(readRecipients()).toEqual(Array(6).fill(['guest']));
        await host.seat.timers.advance(1000);
        await repeat();
        expect(readRecipients()).toEqual(Array(8).fill(['guest']));
        await draw(guest, 6);
        expect(readSavedMarks(room)).toEqual([5, 6]);
    });

    it('reads once for a later drawing the room does not hold, and still takes the next command', async () => {
        const { room, guests: [guest] } = await openWorkshop(['guest']);
        await draw(guest, 5);
        const { command, ...action } = readLastAction(room, 'guest');
        room.checkpointReads.length = 0;
        for (let turn = 1; turn <= 9; turn++) {
            const ahead = { ...command, seq: command.seq + turn, sequence: command.sequence + 1000 };
            room.deliverRaw('guest', 'host', { ...action, command: ahead, protocol: WORKSHOP_PROTOCOL });
            await settleWorkshop();
        }
        expect(readHostReads(room)).toHaveLength(1);
        await draw(guest, 6);
        expect(readSavedMarks(room)).toEqual([5, 6]);
    });
});

function readLastAction(room: FakeWorkshopRoom, from: string): WorkshopPacket.Action {
    const action = readActions(room, from).at(-1);
    if (action === undefined) {
        throw new Error(`Expected ${from} to have sent a command.`);
    }
    return action;
}

function readLastHello(room: FakeWorkshopRoom, from: string): WorkshopPacket.Hello {
    const hello = room.sent.flatMap((sent) => sent.from === from && sent.packet.type === 'hello' ? [sent.packet] : [])
        .at(-1);
    if (hello === undefined) {
        throw new Error(`Expected ${from} to have said hello.`);
    }
    return hello;
}

function readHostReads(room: FakeWorkshopRoom): string[] {
    return room.checkpointReads.filter((sessionId) => sessionId === 'host');
}
