import {
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { toMembershipScopedGroupSnapshot } from '@shared-server/rallar-system/group-state/policy/group-snapshot-visibility-policy.ts';
import { toGroupDirectoryListing } from '@shared/api/group-directory/group-directory-listing.ts';
import { toCanonicalGroupRef, type GroupMember, type GroupSnapshot } from '@shared/api/group-types.ts';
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

    it('confirms what it has of the room before it gives up its membership, as the room takes no frame of it after', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const room = createRoomSnapshot('room-1', ['session-1']);
        seedRoomSnapshots([room]);
        mockRoomLeaveSuccess(room);
        vi.mocked(roomWorkflowMocks.context.middleware.rtcRxStreamer.flushConfirmations)
            .mockImplementationOnce(() => void roomWorkflowMocks.operationLog.push('confirm'));

        await createRallarFacade().rooms.leave({ roomRef: room.group });

        expect(roomWorkflowMocks.operationLog.slice(0, 2)).toEqual(['confirm', 'leave:room-1']);
    });

    it.each(['the full room', 'its own row with another count'] as const)(
        'departs when the cache holds %s at the revision of the leave answer, and joins again',
        async (held) => {
            const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
            const joined = createUnlistedRoom();
            const answer = toLeaveAnswer(joined);
            seedRoomSnapshots([held === 'the full room' ? joined : { ...answer, onlineMemberCount: 1 }]);
            mockRoomLeaveSuccess(answer);
            const facade = createRallarFacade();

            await expect(facade.rooms.leave({ roomRef: joined.group })).resolves.toBe(answer);

            expect(facade.rooms.current()).toBeUndefined();
            expect(facade.rooms.list().map((room) => room.snapshot)).toEqual([answer]);
            expect(toGroupDirectoryListing(facade.rooms.list()[0]!.snapshot.group.metadata)).toBe('unlisted');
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

    it('leaves again when the cache holds the answer of the first leave', async () => {
        const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
        const joined = createUnlistedRoom();
        seedRoomSnapshots([toLeaveAnswer(joined)]);
        mockRoomLeaveSuccess(toLeaveAnswer(joined));
        const facade = createRallarFacade();

        await expect(facade.rooms.leave({ roomRef: joined.group })).resolves.toEqual(toLeaveAnswer(joined));

        expect(facade.rooms.list().map((room) => room.snapshot)).toEqual([toLeaveAnswer(joined)]);
    });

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

function createUnlistedRoom(): GroupSnapshot {
    const joined = createRoomSnapshot('room-1', ['session-1', 'session-2']);
    return {
        ...joined,
        group: { ...joined.group, metadata: { rallarDirectoryListing: 'unlisted', host: 'session-2' } }
    };
}

/** What the server answers the page's own leave of `joined` with. */
function toLeaveAnswer(joined: GroupSnapshot): GroupSnapshot {
    const [own, ...others] = joined.members;
    if (own === undefined) {
        throw new Error('The page has a membership of the room it leaves.');
    }
    const left: GroupMember = { ...own, status: 'left', left: own.updated, removed: null, banned: null };
    return toMembershipScopedGroupSnapshot({ ...joined, members: [left, ...others] }, own.principalId);
}
