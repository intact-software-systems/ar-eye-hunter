import { expect, it } from 'vitest';

import { isSessionDirectingRoom } from '@shared-web/browser/connection/server-clock/is-session-directing-room.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { createTestGroup } from '../../create-test-group.ts';

const SESSION = { clientId: 'ann', sessionId: 'ann-1' };

function createRoom(groupId: string, director?: typeof SESSION): Pick<GroupSnapshot, 'group'> {
    const group = createTestGroup({ groupId });
    return {
        group: director === undefined ? group : {
            ...group,
            metadata: mergeRallarGroupDirectorMetadata(group.metadata, createRallarGroupDirectorAppointment({ session: director }))
        }
    };
}

it.each([
    { who: 'this session in one of its rooms', rooms: [createRoom('one'), createRoom('two', SESSION)], directs: true },
    { who: 'nobody', rooms: [createRoom('one')], directs: false },
    { who: 'another player', rooms: [createRoom('one', { clientId: 'ben', sessionId: 'ben-1' })], directs: false },
    { who: 'an earlier session of this player', rooms: [createRoom('one', { ...SESSION, sessionId: 'ann-0' })], directs: false }
])('tells whether the page directs a room when the director is $who', ({ rooms, directs }) => {
    expect(isSessionDirectingRoom(rooms, SESSION)).toBe(directs);
});
