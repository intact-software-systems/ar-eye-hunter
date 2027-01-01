import { RoomMoveListFollowers } from '@shared-web/browser/rooms/move-list/host/room-move-list-followers.ts';
import { expect, it } from 'vitest';

import { createManualTimers } from '../../../../shared/resilience/manual-timers.ts';

it('forgets what a browser held once its session left the room', () => {
    let present = ['ben', 'cy'];
    const followers = new RoomMoveListFollowers({
        epoch: 1,
        copy: { log: null, position: null },
        link: { send: () => {} },
        timers: createManualTimers(0),
        readSessionIds: () => present,
        mayTake: () => false,
        confirmed: () => {}
    });
    followers.confirm('ben', null);
    followers.confirm('cy', null);
    present = ['cy'];
    followers.observeSessions();
    expect(followers.hasSpoken('ben')).toBe(false);
    expect(followers.hasSpoken('cy')).toBe(true);
});
