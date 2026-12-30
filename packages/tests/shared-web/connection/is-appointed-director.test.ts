import { expect, it } from 'vitest';

import { isAppointedDirector } from '@shared-web/browser/connection/server-clock/is-appointed-director.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { Group } from '@shared/api/group-types.ts';

import { createTestGroup } from '../../create-test-group.ts';

const SESSION = { clientId: 'ann', sessionId: 'ann-1' };

function createRoom(director?: typeof SESSION): Group {
    const metadata = director && mergeRallarGroupDirectorMetadata(undefined, createRallarGroupDirectorAppointment({ session: director }));
    return createTestGroup(metadata && { metadata });
}

function toArchivedRoom(room: Group): Group {
    return { ...room, status: 'archived', archived: room.updated, deleted: null };
}

it.each([
    { who: 'this session, in one of its rooms', rooms: [createRoom(), createRoom(SESSION)], isDirector: true },
    { who: 'nobody', rooms: [createRoom()], isDirector: false },
    { who: 'another player', rooms: [createRoom({ clientId: 'ben', sessionId: 'ben-1' })], isDirector: false },
    { who: 'an earlier session of this player', rooms: [createRoom({ ...SESSION, sessionId: 'ann-0' })], isDirector: false },
    { who: 'this session, in a room that ended', rooms: [toArchivedRoom(createRoom(SESSION))], isDirector: false }
])('tells whether the page directs a room when the director is $who', ({ rooms, isDirector }) => {
    expect(isAppointedDirector(rooms, SESSION)).toBe(isDirector);
});
