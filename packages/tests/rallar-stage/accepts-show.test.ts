import { describe, expect, it } from 'vitest';

import { acceptsShow } from '../../../apps/rallar-stage/src/show/accepts-show.ts';
import { startShow, toNextShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const first = startShow('Friday quiz', 'a'.repeat(64));
const second = toNextShow(first, { scene: { kind: 'line', line: 'Welcome!' } });
const roomRef = { applicationId: 'rallar-stage', workspaceId: 'default', groupId: 'show-room' };
const room = {
    group: { ...roomRef, ownerPrincipalId: 'host' },
    activeSessions: [
        { sessionId: 'host-page', principalId: 'host', status: 'active' },
        { sessionId: 'guest-page', principalId: 'guest', status: 'active' }
    ]
} as const;
const arrival = { shown: first, received: second, senderId: 'host-page', messageRoom: roomRef };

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

    it('leaves a state from anyone but the owner of the room', () => {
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
