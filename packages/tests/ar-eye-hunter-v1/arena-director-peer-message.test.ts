import type { SetStateAction } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import type {
    ArenaDirectorPoseFrame,
    GameRealtimeMessage,
    PlayerPose,
    RemotePlayer,
    RemoteShot
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    acceptArenaDirectorPeerMessage,
    type ArenaDirectorPeerMessageInput
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/messages/arena-director-peer-message.ts';
import { createLiveArenaSnapshotFixture } from './live-arena-snapshot-fixture.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

vi.mock('@shared-web/browser/rallar.ts', async () => {
    const { createGroupSnapshotFixture } = await import('../shared-web/authoritative-group-fixtures.ts');
    const currentRoom = createGroupSnapshotFixture({
        applicationId: 'ar-eye-hunter',
        workspaceId: 'players',
        groupId: 'arena-1',
        sessionIds: ['local', 'peer-a']
    });
    return {
        rallar: {
            rooms: { state: () => ({ currentRoom }) },
            deadlineAfter: (durationMs: number) => NOW_EPOCH_MS + durationMs
        }
    };
});

/** Before the room fixture's sessions expire at 60,000. */
const NOW_EPOCH_MS = 5_000;
const HELD_SEEN_EPOCH_MS = 4_000;
/** The page's elapsed time at those two moments. */
const NOW_MONOTONIC_MS = 1_500;
const HELD_SEEN_MONOTONIC_MS = 500;
const POSE_SENT_AT_EPOCH_MS = NOW_EPOCH_MS - 50;

describe('accepted arena shot projection lifetime', () => {
    it.each([true, false])('applies a deferred accepted-shot update only while its owner is current (%s)', (current) => {
        const updates: SetStateAction<readonly RemoteShot[]>[] = [];
        let isCurrent = true;
        const input: ArenaDirectorPeerMessageInput = {
            nowMs: () => NOW_EPOCH_MS,
            nowMonotonicMs: () => NOW_MONOTONIC_MS,
            ...createLiveArenaSnapshotFixture(undefined),
            roomIdRef: { current: 'arena-1' },
            sessionRef: { current: undefined },
            setRemotePlayers: () => {},
            setRemoteShots: (update) => updates.push(update)
        };
        const message: GameRealtimeMessage = {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-shot-accepted',
            accepted: {
                shot: {
                    sessionId: 'peer',
                    username: 'peer',
                    color: '#00ffaa',
                    origin: [0, 2, 0],
                    direction: [0, 0, 1],
                    seq: 1,
                    sentAtEpochMs: 1000,
                    weaponKind: 'pulse-rifle' as const
                },
                hit: true,
                impact: [0, 2, 4],
                scoreDelta: 120,
                combo: 2,
                multiplier: 1,
                overdrive: 20,
                revision: 3,
                acceptedAtEpochMs: 1000
            }
        };
        acceptArenaDirectorPeerMessage(input, message, () => isCurrent);
        isCurrent = current;
        const shots = updates.reduce<readonly RemoteShot[]>((previous, update) => typeof update === 'function' ? update(previous) : update, []);
        expect(shots).toEqual(current ? [{ id: 'peer:1:3', shot: message.accepted.shot, accepted: message.accepted, receivedAtEpochMs: 5000 }] : []);
    });
});

describe('a director pose frame received', () => {
    it('applies a pose newer than the held one to the remote players and the snapshot copy', () => {
        const page = new PoseFramePage();

        page.receive([createPlayerPoseFixture('peer-a', 5, POSE_SENT_AT_EPOCH_MS)]);

        expect(page.remotePlayers.get('peer-a')).toEqual({
            pose: expect.objectContaining(createPlayerPoseFixture('peer-a', 5, POSE_SENT_AT_EPOCH_MS)),
            lastSeenMonotonicMs: NOW_MONOTONIC_MS
        });
        expect(page.snapshot.players.find((player) => player.sessionId === 'peer-a')).toMatchObject({ seq: 5, position: [5, 1.72, 0] });
    });

    it.each([['an equal', 4], ['an older', 3]])('skips %s seq, leaving the held pose and when it was last seen', (_label, seq) => {
        const page = new PoseFramePage();
        const { remotePlayers, snapshot } = page;

        page.receive([createPlayerPoseFixture('peer-a', seq, POSE_SENT_AT_EPOCH_MS)]);

        expect(page.remotePlayers).toBe(remotePlayers);
        expect(page.remotePlayers.get('peer-a')?.lastSeenMonotonicMs).toBe(HELD_SEEN_MONOTONIC_MS);
        expect(page.snapshot).toBe(snapshot);
    });

    it('skips the page\'s own pose and the pose of a session that is not a current arena player', () => {
        const page = new PoseFramePage();
        const { remotePlayers, snapshot } = page;

        page.receive([createPlayerPoseFixture('local', 9, POSE_SENT_AT_EPOCH_MS), createPlayerPoseFixture('stranger', 9, POSE_SENT_AT_EPOCH_MS)]);

        expect(page.remotePlayers).toBe(remotePlayers);
        expect(page.snapshot).toBe(snapshot);
    });
});

/** One receiving page: its remote players and snapshot copy hold `peer-a` at seq 4, last seen at 4,000. */
class PoseFramePage {
    remotePlayers: ReadonlyMap<string, RemotePlayer>;
    readonly input: ArenaDirectorPeerMessageInput;

    constructor() {
        const held = createPlayerPoseFixture('peer-a', 4, POSE_SENT_AT_EPOCH_MS);
        this.remotePlayers = new Map([['peer-a', { pose: held, lastSeenMonotonicMs: HELD_SEEN_MONOTONIC_MS }]]);
        const snapshot = toArenaSnapshot(
            upsertPlayerPose(createInitialArenaState(44, HELD_SEEN_EPOCH_MS), held, HELD_SEEN_EPOCH_MS),
            'arena-1',
            HELD_SEEN_EPOCH_MS
        );
        this.input = {
            nowMs: () => NOW_EPOCH_MS,
            nowMonotonicMs: () => NOW_MONOTONIC_MS,
            ...createLiveArenaSnapshotFixture(snapshot),
            roomIdRef: { current: 'arena-1' },
            sessionRef: {
                current: { clientId: 'local', sessionId: 'local', username: 'local', accessToken: 'test', expiresAtEpochMs: 9_999_999_999_999 }
            },
            setRemotePlayers: (update) => {
                this.remotePlayers = toNextState(this.remotePlayers, update);
            },
            setRemoteShots: () => {}
        };
    }

    get snapshot(): ArenaSnapshot {
        return this.input.arenaSnapshotRef.current!;
    }

    receive(poses: readonly PlayerPose[]): void {
        const frame: ArenaDirectorPoseFrame = { protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses };
        expect(acceptArenaDirectorPeerMessage(this.input, frame, () => true)).toBe(true);
    }
}

function toNextState<T>(previous: T, update: SetStateAction<T>): T {
    return typeof update === 'function' ? (update as (value: T) => T)(previous) : update;
}
