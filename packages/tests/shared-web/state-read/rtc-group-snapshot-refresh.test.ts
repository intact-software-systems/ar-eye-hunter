import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { RtcGroupSnapshotRefresh } from '@shared-web/browser/state-read/rtc-group-snapshot-refresh.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON } from '@shared/multicast/room-authority/resolve-rtc-room-edge-denial.ts';
import { setGroupStateSnapshot } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { configureTestCacheRepositories } from '../../configure-test-cache-repositories.ts';
import { createGroupSnapshotFixture } from '../authoritative-group-fixtures.ts';

const roomRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};

/** What one neighbour may have waiting. */
const PEER_FRAMES = 64;

const SNAPSHOT_AWAITED = {
    kind: 'not-admitted',
    reason: 'not-yet-in-sync',
    dropReasonCode: 'not-yet-in-sync'
} as const;

describe('RTC group-snapshot refresh', () => {
    beforeEach(() => configureTestCacheRepositories());

    it('reads the room again for a later frame after a synchronous read failure', async () => {
        let fail = true;
        const refresh = createRefresh(() => {
            if (fail) {
                throw new Error('read failed before returning a promise');
            }
            return adoptRoom();
        });
        const first = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        await settle();
        expect(await readAnswer(first)).toBe('waiting');
        fail = false;

        await expect(judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender')).resolves.toBe(true);
        await expect(first).resolves.toBe(true);
    });

    it('requests authoritative refresh through the message snapshot floor', async () => {
        const refreshGroupSnapshot = vi.fn(async () => undefined);
        const refresh = createRefresh(refreshGroupSnapshot);
        const message = roomMessage(6);

        await expect(judge(refresh, message, SNAPSHOT_AWAITED, 'sender')).resolves.toBe(true);

        expect(refreshGroupSnapshot).toHaveBeenCalledWith(
            roomRef,
            6,
            expect.any(AbortSignal)
        );
    });

    it('does not read authority after successful admission', async () => {
        const refreshGroupSnapshot = vi.fn(async () => undefined);
        const refresh = createRefresh(refreshGroupSnapshot);

        await expect(judge(refresh, roomMessage(6), { kind: 'admitted' }, 'sender')).resolves.toBe(false);

        expect(refreshGroupSnapshot).not.toHaveBeenCalled();
    });

    it('coalesces repeated recovery requests for the same group and snapshot floor', async () => {
        const response = Promise.withResolvers<void>();
        const refreshGroupSnapshot = vi.fn(() => response.promise);
        const refresh = createRefresh(refreshGroupSnapshot);

        const first = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        const second = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        response.resolve();
        expect(await Promise.all([first, second])).toEqual([true, true]);

        expect(refreshGroupSnapshot).toHaveBeenCalledOnce();
    });

    it('reports failure without re-entry and permits a later independent refresh', async () => {
        const refreshGroupSnapshot = vi.fn()
            .mockRejectedValueOnce(new Error('point read failed'))
            .mockImplementationOnce(adoptRoom);
        const refresh = createRefresh(refreshGroupSnapshot);

        const first = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        await settle();
        expect(await readAnswer(first)).toBe('waiting');
        await expect(judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender')).resolves.toBe(true);

        await expect(first).resolves.toBe(true);
        expect(refreshGroupSnapshot).toHaveBeenCalledTimes(2);
    });

    it('reads the room once for a frame, which then waits when it is refused again', async () => {
        const requestedSnapshotVersions: number[] = [];
        const refresh = createRefresh(async (_roomRef, minSnapshotVersion) => {
            requestedSnapshotVersions.push(minSnapshotVersion);
        });
        const message = roomMessage(6);

        await expect(judge(refresh, message, SNAPSHOT_AWAITED, 'sender')).resolves.toBe(true);
        const again = judge(refresh, message, SNAPSHOT_AWAITED, 'sender');
        await settle();

        expect(await readAnswer(again)).toBe('waiting');
        expect(requestedSnapshotVersions).toEqual([6]);
    });

    it('answers at the end of its read a frame that was judged and refused again while the read ran', async () => {
        const roomRead = Promise.withResolvers<void>();
        const refresh = createRefresh(async () => await roomRead.promise);
        const message = roomMessage(6);
        const first = judge(refresh, message, SNAPSHOT_AWAITED, 'sender');

        await adoptRoom();
        await expect(first).resolves.toBe(true);
        const again = judge(refresh, message, SNAPSHOT_AWAITED, 'sender');
        roomRead.resolve();

        expect(await readAnswer(again)).toBe(true);
    });

    it('reads a room once at a time, and the version one read brought serves every floor it reaches', async () => {
        const reads: { readonly floor: number; readonly end: PromiseWithResolvers<void>; }[] = [];
        await adoptRoom(5);
        const refresh = createRefresh(async (_roomRef, floor) => {
            const end = Promise.withResolvers<void>();
            reads.push({ floor, end });
            await end.promise;
        });
        const answers = [1, 5, 4, 6].map((floor) => judge(refresh, roomMessage(floor), SNAPSHOT_AWAITED, 'sender'));
        await settle();
        expect(reads.map(({ floor }) => floor)).toEqual([1]);

        reads[0]!.end.resolve();
        await settle();

        expect(await Promise.all(answers.map(readAnswer))).toEqual([true, true, true, 'waiting']);
        expect(reads.map(({ floor }) => floor)).toEqual([1, 6]);
    });

    it('reads for the frames that came while a read ran that failed, and for none that no longer waits', async () => {
        const firstRead = Promise.withResolvers<void>();
        const floors: number[] = [];
        const refresh = createRefresh(async (_roomRef, floor) => {
            floors.push(floor);
            await (floors.length === 1 ? firstRead.promise : Promise.resolve());
        });
        const first = judge(refresh, roomMessage(9), SNAPSHOT_AWAITED, 'sender');
        const lower = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        const gone = judge(refresh, roomMessage(12), SNAPSHOT_AWAITED, 'gone');
        await settle();

        refresh.removePeer('gone');
        firstRead.reject(new Error('point read failed'));

        await expect(lower).resolves.toBe(true);
        await expect(gone).resolves.toBe(false);
        expect(await readAnswer(first)).toBe('waiting');
        expect(floors).toEqual([9, 6]);
    });

    it('reads a room at the lowest version its frames ask for, and judges each frame once its own is there', async () => {
        const floors: number[] = [];
        const refresh = createRefresh(async (_roomRef, floor) => {
            floors.push(floor);
            await settle();
            if (floor > 7) {
                throw new Error('The room is not there yet.');
            }
        });
        const [first, , later, second] = [6, 8, 9, 7]
            .map((floor) => judge(refresh, roomMessage(floor), SNAPSHOT_AWAITED, 'sender'));

        await expect(first).resolves.toBe(true);
        await expect(second).resolves.toBe(true);
        await settle();
        await settle();

        expect(await readAnswer(later!)).toBe('waiting');
        expect(floors).toEqual([6, 7, 8]);
    });

    it('starts no read once it is disposed', async () => {
        const floors: number[] = [];
        const refresh = createRefresh(async (_roomRef, floor, signal) => {
            floors.push(floor);
            await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
        });
        const answers = [6, 7].map((floor) => judge(refresh, roomMessage(floor), SNAPSHOT_AWAITED, 'sender'));
        await settle();

        refresh.dispose();

        expect(await Promise.all(answers)).toEqual([false, false]);
        await settle();
        expect(floors).toEqual([6]);
    });

    it('answers at the end of a read only the frames that waited for it', async () => {
        const refresh = createRefresh(async () => undefined);
        const message = roomMessage(6);
        await judge(refresh, message, SNAPSHOT_AWAITED, 'sender');
        const waiting = judge(refresh, message, SNAPSHOT_AWAITED, 'sender');

        await expect(judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender')).resolves.toBe(true);

        expect(await readAnswer(waiting)).toBe('waiting');
    });

    it('answers a frame that comes in the moments after a read ended, whichever one it comes in', async () => {
        for (let microtasks = 0; microtasks < 12; microtasks += 1) {
            const firstRead = Promise.withResolvers<void>();
            const reads = [firstRead.promise];
            const refresh = createRefresh(async () => await reads.shift());
            const first = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
            await settle();
            firstRead.resolve();
            for (let passed = 0; passed < microtasks; passed += 1) {
                await Promise.resolve();
            }

            expect(await readAnswer(judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender'))).toBe(true);
            await expect(first).resolves.toBe(true);
        }
    });

    it('reads no room for a frame that does not get to wait', async () => {
        const roomIds = Array.from({ length: PEER_FRAMES + 5 }, (_, index) => `room-${index}`);
        const readRoomIds: string[] = [];
        const refresh = createRefresh(async ({ groupId }) => {
            readRoomIds.push(groupId);
            throw new Error('The server is stopped.');
        });

        for (const groupId of roomIds) {
            void judge(refresh, roomMessage(6, undefined, { ...roomRef, groupId }), SNAPSHOT_AWAITED, 'sender');
        }
        void judge(refresh, { ...roomMessage(6), constraints: undefined }, SNAPSHOT_AWAITED, 'other');
        await settle();

        expect(readRoomIds).toEqual(roomIds.slice(0, PEER_FRAMES));
    });

    it('aborts an active refresh and ignores later admissions after disposal', async () => {
        const response = Promise.withResolvers<void>();
        let refreshSignal: AbortSignal | undefined;
        let authorityAdopted = false;
        const requestedSnapshotVersions: number[] = [];
        const refreshGroupSnapshot = async (
            _roomRef: typeof roomRef,
            minSnapshotVersion: number,
            signal: AbortSignal
        ) => {
            requestedSnapshotVersions.push(minSnapshotVersion);
            refreshSignal = signal;
            await response.promise;
            signal.throwIfAborted();
            authorityAdopted = true;
        };
        const refresh = createRefresh(refreshGroupSnapshot);

        const active = judge(refresh, roomMessage(6), SNAPSHOT_AWAITED, 'sender');
        await vi.waitFor(() => expect(refreshSignal).toBeDefined());
        refresh.dispose();
        response.resolve();
        await expect(active).resolves.toBe(false);
        await expect(judge(refresh, roomMessage(7), SNAPSHOT_AWAITED, 'sender')).resolves.toBe(false);

        expect(refreshSignal?.aborted).toBe(true);
        expect(authorityAdopted).toBe(false);
        expect(requestedSnapshotVersions).toEqual([6]);
    });

    it('reads authority for a denial whose reason names the branch after the code', async () => {
        const refreshGroupSnapshot = vi.fn(async () => undefined);
        const refresh = createRefresh(refreshGroupSnapshot);

        await judge(refresh, roomMessage(6), {
            kind: 'not-admitted',
            reason: 'not-yet-in-sync: Awaiting a room authority observation',
            dropReasonCode: 'not-yet-in-sync'
        }, 'sender');

        expect(refreshGroupSnapshot).toHaveBeenCalledWith(roomRef, 6, expect.any(AbortSignal));
    });

    it('reads authority through the snapshot floor for a copy behind its stamped roster', async () => {
        const refreshGroupSnapshot = vi.fn(async () => undefined);
        const refresh = createRefresh(refreshGroupSnapshot);

        await expect(
            judge(refresh, roomMessage(6, 4), {
                kind: 'not-admitted',
                reason: 'not-yet-in-sync: Awaiting the required room roster version',
                dropReasonCode: 'not-yet-in-sync'
            }, 'sender')
        ).resolves.toBe(true);

        expect(refreshGroupSnapshot).toHaveBeenCalledWith(roomRef, 6, expect.any(AbortSignal));
    });

    it('does not read authority after a denial the refresh cannot repair', async () => {
        const refreshGroupSnapshot = vi.fn(async () => undefined);
        const refresh = createRefresh(refreshGroupSnapshot);

        await judge(refresh, roomMessage(6), { kind: 'not-admitted', reason: 'unauthorized' }, 'sender');

        expect(refreshGroupSnapshot).not.toHaveBeenCalled();
    });

    it('does not read authority for a copy that awaits the promotion of a planned layout', async () => {
        const requestedSnapshotVersions: number[] = [];
        const refresh = createRefresh(async (_roomRef, minSnapshotVersion) => {
            requestedSnapshotVersions.push(minSnapshotVersion);
        });

        const kept = judge(refresh, roomMessage(6), {
            kind: 'not-admitted',
            reason: `not-yet-in-sync: ${RTC_ROOM_LAYOUT_PROMOTION_AWAITED_REASON}`,
            dropReasonCode: 'not-yet-in-sync'
        }, 'relay');
        await settle();

        expect(await readAnswer(kept)).toBe('waiting');
        expect(requestedSnapshotVersions).toEqual([]);
    });

    it('permits no re-entry for a membership-fenced denial although its refresh would succeed', async () => {
        const refresh = createRefresh(async () => undefined);

        await expect(
            judge(refresh, roomMessage(6, 4), {
                kind: 'not-admitted',
                reason: 'membership-fenced: Room sender has no live session in a roster beyond its stamp'
            }, 'sender')
        ).resolves.toBe(false);
    });
});

/** Hands over what an admission answered that began and ended with the room as it is now. */
async function judge(
    refresh: RtcGroupSnapshotRefresh,
    message: ALMessage,
    acceptance: ALInboundMessageRuntime.Acceptance,
    fromPeerId: string
): Promise<boolean> {
    return await refresh.afterInboundAdmission({ message, acceptance, fromPeerId, authorityBefore: refresh.readRoomAuthority(message) });
}

async function adoptRoom(snapshotVersion = 1): Promise<void> {
    const room = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['sender', 'receiver'] });
    setGroupStateSnapshot({ ...room, group: { ...room.group, snapshotVersion } });
}

function createRefresh(
    refreshGroupSnapshot: RtcGroupSnapshotRefresh.Input['refreshGroupSnapshot']
): RtcGroupSnapshotRefresh {
    const refresh = new RtcGroupSnapshotRefresh({
        refreshGroupSnapshot,
        timers: createDefaultTimers(),
        selfPrincipalId: 'receiver',
        selfSessionId: 'receiver'
    });
    onTestFinished(() => refresh.dispose());
    return refresh;
}

async function readAnswer(answer: Promise<boolean>): Promise<boolean | 'waiting'> {
    return await Promise.race([answer, settle().then(() => 'waiting' as const)]);
}

async function settle(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
}

function roomMessage(minSnapshotVersion: number, rosterVersion?: number, groupRef = roomRef) {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: { topicId: 'room.chat', resourceId: 'message-1', contextId: groupRef.groupId },
            groupRef,
            typeId: 'chat.message',
            resource: { text: 'hello' },
            options: { ttlMs: 30_000, minSnapshotVersion, rosterVersion }
        }
    );
}
