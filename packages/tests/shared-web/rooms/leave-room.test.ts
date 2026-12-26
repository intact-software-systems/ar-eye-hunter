import {
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { toCanonicalGroupRef, type GroupSnapshot } from '@shared/api/group-types.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import {
    createRoomSnapshot,
    getRoomWorkflowMocks,
    mockRoomCreateSuccess,
    mockRoomJoinSuccess,
    mockRoomLeaveSuccess,
    resetRoomWorkflowTestRuntime,
    seedRoomSnapshots
} from './room-workflow-test-runtime.ts';

const roomWorkflowMocks = getRoomWorkflowMocks();

installFakeBroadcastChannelPerTest();

describe('room leave operations', () => {
    beforeEach(resetRoomWorkflowTestRuntime);

    it('returns and hydrates the workflow snapshot while clearing current', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const currentRoom = createRoomSnapshot('room-1', ['session-1']);
        const leftRoom = {
            ...currentRoom,
            causalRevision: { ...currentRoom.causalRevision, presenceRevision: 2 },
            group: { ...currentRoom.group, presenceVersion: 2 },
            activeSessions: [],
            onlineMemberCount: 0
        };
        const signal = new AbortController().signal;
        seedRoomSnapshots([currentRoom]);
        mockRoomLeaveSuccess(leftRoom);
        const facade = createRallarFacade();

        await expect(
            facade.rooms.leave({
                roomRef: currentRoom.group,
                signal,
                timeoutMs: 33
            })
        ).resolves.toBe(leftRoom);

        expect(roomWorkflowMocks.leaveStateGroup).toHaveBeenCalledWith(
            expect.objectContaining({
                groupId: 'room-1',
                principalId: 'principal-1',
                sessionId: 'session-1',
                generationId: 'generation-session-1',
                authSession: roomWorkflowMocks.session,
                scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
                policies: { command: { signal, timeoutMs: 33 } }
            })
        );
        expect(roomWorkflowMocks.operationLog).toEqual(['leave:room-1', 'hydrate:room-1']);
        expect(facade.rooms.current()).toBeUndefined();
        expect(facade.rooms.list()[0]?.snapshot).toBe(leftRoom);
    });

    it.each(['the full room', 'its own row with another count'] as const)(
        'departs when the cache holds %s at the revision of the leave answer, and joins again',
        async (held) => {
            const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
            const joined = createRoomSnapshot('room-1', ['session-1', 'session-2']);
            const answer: GroupSnapshot = {
                ...joined,
                members: joined.members.slice(0, 1).map((member) => ({
                    ...member,
                    status: 'left',
                    left: member.updated,
                    removed: null,
                    banned: null
                })),
                activeSessions: [],
                memberCount: 1,
                onlineMemberCount: 1
            };
            seedRoomSnapshots([held === 'the full room' ? joined : { ...answer, onlineMemberCount: 2 }]);
            mockRoomLeaveSuccess(answer);
            const facade = createRallarFacade();

            await expect(facade.rooms.leave({ roomRef: joined.group })).resolves.toBe(answer);

            expect(facade.rooms.current()).toBeUndefined();
            expect(facade.rooms.list().map((room) => room.snapshot)).toEqual([answer]);
            const revision = { ...joined.causalRevision, groupRevision: joined.causalRevision.groupRevision + 1 };
            mockRoomJoinSuccess({
                ...joined,
                causalRevision: revision,
                group: { ...joined.group, snapshotVersion: revision.groupRevision }
            });
            await facade.rooms.join(joined.group);
            expect(facade.rooms.current()?.members).toHaveLength(2);
        }
    );

    it('can preserve current selection for room switching', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const oldRoom = createRoomSnapshot('old-room', ['session-1']);
        const newRoom = createRoomSnapshot('new-room', ['session-1']);
        seedRoomSnapshots([oldRoom]);
        mockRoomCreateSuccess(newRoom);
        mockRoomLeaveSuccess({
            ...oldRoom,
            causalRevision: { ...oldRoom.causalRevision, presenceRevision: 2 },
            group: { ...oldRoom.group, presenceVersion: 2 },
            activeSessions: [],
            onlineMemberCount: 0
        });
        const facade = createRallarFacade();
        await facade.rooms.create('New Room');
        roomWorkflowMocks.operationLog.length = 0;

        await facade.rooms.leave({
            roomRef: oldRoom.group,
            clearCurrent: false
        });

        expect(roomWorkflowMocks.operationLog).toEqual(['leave:old-room', 'hydrate:old-room']);
        expect(facade.rooms.current()).toBe(newRoom);
        expect(facade.rooms.state().currentRoomRef).toEqual(toCanonicalGroupRef(newRoom.group));
    });

    it('returns undefined without a workflow when no room can be resolved', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');

        await expect(createRallarFacade().rooms.leave()).resolves.toBeUndefined();

        expect(roomWorkflowMocks.leaveStateGroup).not.toHaveBeenCalled();
        expect(roomWorkflowMocks.hydrateStateCache).not.toHaveBeenCalled();
        expect(roomWorkflowMocks.operationLog).toEqual([]);
    });
});
