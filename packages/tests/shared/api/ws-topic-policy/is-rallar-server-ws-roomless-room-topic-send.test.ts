import { describe, expect, it } from 'vitest';

import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRallarServerWsRoomlessRoomTopicSend } from '@shared/api/ws-topic-policy/is-rallar-server-ws-roomless-room-topic-send.ts';

const ROOM_REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const ROOM_SCOPED = { scope: 'room' } as const;

describe('isRallarServerWsRoomlessRoomTopicSend', () => {
    it('is true for a send on a room-scoped topic whose targets carry no room GroupRef', () => {
        const roomless: ALTargets[] = [
            { mode: 'broadcast', scope: 'world' },
            { mode: 'unicast', toPeerId: 'peer-2' },
            { mode: 'broadcast', scope: 'room' }
        ];

        for (const targets of roomless) {
            expect(isRallarServerWsRoomlessRoomTopicSend(ROOM_SCOPED, { targets })).toBe(true);
        }
    });

    it('is true for a room broadcast that names no GroupRef on a room. topic id, whose route names the room', () => {
        const message: Pick<ALMessage, 'targets' | 'route'> = {
            targets: { mode: 'broadcast', scope: 'room' },
            route: { topicId: 'room.feed', contextId: ROOM_REF.groupId, resourceId: 'one' }
        };

        expect(isRallarServerWsRoomlessRoomTopicSend(ROOM_SCOPED, message)).toBe(true);
    });

    it('is false for a room broadcast, a multicast, a principal broadcast and a unicast that each name a GroupRef', () => {
        const named: ALTargets[] = [
            { mode: 'broadcast', scope: 'room', groupRef: ROOM_REF },
            { mode: 'multicast', groupRef: ROOM_REF },
            {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: ROOM_REF,
                principalRef: { applicationId: 'app-1', workspaceId: 'workspace-1', principalId: 'principal-1' }
            },
            { mode: 'unicast', toPeerId: 'peer-2', groupRef: ROOM_REF }
        ];

        for (const targets of named) {
            expect(isRallarServerWsRoomlessRoomTopicSend(ROOM_SCOPED, { targets })).toBe(false);
        }
    });

    it('is false for a world send on an app- or world-scoped topic, a declaration that names no scope, and no declaration', () => {
        const targets: ALTargets = { mode: 'broadcast', scope: 'world' };

        for (const declaration of [{ scope: 'app' }, { scope: 'world' }, {}, undefined] as const) {
            expect(isRallarServerWsRoomlessRoomTopicSend(declaration, { targets })).toBe(false);
        }
    });
});
