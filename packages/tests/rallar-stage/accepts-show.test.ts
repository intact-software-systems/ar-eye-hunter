import { describe, expect, it } from 'vitest';

import { acceptsGuestLine, acceptsShow } from '../../../apps/rallar-stage/src/show/accepts-show.ts';
import { startShow, toNextShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const first = startShow('Friday quiz', 'a'.repeat(64));
const second = toNextShow(first, { scene: { kind: 'line', line: 'Welcome!' } });
const roomRef = { applicationId: 'rallar-stage', workspaceId: 'default', groupId: 'show-room' };
const room = {
    group: { ...roomRef, ownerPrincipalId: 'host' },
    activeSessions: [
        { sessionId: 'host-page', principalId: 'host', status: 'active' },
        { sessionId: 'guest-page', principalId: 'guest', status: 'active' },
        { sessionId: 'other-page', principalId: 'other', status: 'active' }
    ]
} as const;
const arrival = { shown: first, received: second, senderId: 'host-page', messageRoom: roomRef };

const scene = { kind: 'guest', turnId: 2, principalId: 'guest', name: 'Maja', line: { order: 5, text: 'Hello!' } } as const;
const onStage = toNextShow(first, { scene });
const lineArrival = {
    ...arrival,
    shown: onStage,
    received: { turnId: 2, line: { order: 6, text: 'Is this on?' } },
    senderId: 'guest-page'
};

describe('whether a page takes a line from a guest', () => {
    it('takes a newer one from the guest on stage', () => {
        expect(acceptsGuestLine(lineArrival, room)).toBe(true);
        expect(acceptsGuestLine({ ...lineArrival, shown: toNextShow(first, { scene: { ...scene, line: null } }) }, room))
            .toBe(true);
    });

    it('leaves a repeated line and an older one', () => {
        for (const order of [5, 4]) {
            const received = { turnId: 2, line: { order, text: 'Late' } };
            expect(acceptsGuestLine({ ...lineArrival, received }, room)).toBe(false);
        }
    });

    it('leaves one of another turn of the same guest', () => {
        expect(acceptsGuestLine({ ...lineArrival, received: { ...lineArrival.received, turnId: 1 } }, room)).toBe(false);
    });

    it('leaves one from anybody else, the host included', () => {
        for (const senderId of ['host-page', 'other-page', 'unknown-page']) {
            expect(acceptsGuestLine({ ...lineArrival, senderId }, room)).toBe(false);
        }
    });

    it('leaves one for another room', () => {
        const messageRoom = { ...roomRef, groupId: 'other-room' };
        expect(acceptsGuestLine({ ...lineArrival, messageRoom }, room)).toBe(false);
        expect(acceptsGuestLine({ ...lineArrival, messageRoom: undefined }, room)).toBe(false);
    });

    it('leaves one while nobody is on stage, before the first state and after the end', () => {
        for (const shown of [undefined, second, toNextShow(onStage, { phase: 'ended' })]) {
            expect(acceptsGuestLine({ ...lineArrival, shown }, room)).toBe(false);
        }
    });
});

describe('whether a follower takes a show state', () => {
    it('takes a newer state from the host', () => {
        expect(acceptsShow(arrival, room)).toBe(true);
    });

    it('takes any state when it shows none yet', () => {
        expect(acceptsShow({ ...arrival, shown: undefined, received: first }, room)).toBe(true);
    });

    it('leaves a repeated state and an older one', () => {
        expect(acceptsShow({ ...arrival, shown: second }, room)).toBe(false);
        expect(acceptsShow({ ...arrival, shown: second, received: first }, room)).toBe(false);
    });

    it('leaves a state from anyone but the owner of the room, the guest on stage included', () => {
        const next = toNextShow(onStage, {});
        expect(acceptsShow({ ...arrival, shown: onStage, received: next, senderId: 'guest-page' }, room)).toBe(false);
        expect(acceptsShow({ ...arrival, senderId: 'guest-page' }, room)).toBe(false);
        expect(acceptsShow({ ...arrival, senderId: 'unknown-page' }, room)).toBe(false);
    });

    it('leaves a state for another room, also from the same host', () => {
        expect(acceptsShow({ ...arrival, messageRoom: { ...roomRef, groupId: 'other-room' } }, room)).toBe(false);
        expect(acceptsShow({ ...arrival, messageRoom: undefined }, room)).toBe(false);
    });

    it('takes nothing after the end', () => {
        const ended = toNextShow(second, { phase: 'ended' });
        const afterwards = toNextShow(ended, { phase: 'live' });
        expect(acceptsShow({ ...arrival, shown: ended, received: afterwards }, room)).toBe(false);
    });
});
