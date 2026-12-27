// @vitest-environment happy-dom
import { act } from 'react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    settleDirectorStateRecovery,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const GUEST = 'peer-b';
const TURN_MS = 1_000;

const arena = new ArenaRuntimeTestHarness();
let reliableSnapshots: ArenaSnapshot[] = [];
beforeEach(() => arena.reset());
afterEach(async () => {
    await arena.dispose();
    mockMatch.publishSnapshot.mockReset();
});

describe('a director\'s snapshot that waits for its turn', () => {
    it('goes out with the poses that arrived meanwhile, once', async () => {
        await directArenaWithWaitingSnapshot();
        for (const seq of [3, 4, 5]) {
            await receiveGuestPose(seq);
        }
        await act(async () => vi.advanceTimersByTimeAsync(TURN_MS - 1));
        expect(reliableSnapshots).toMatchObject([{ revision: 20 }]);
        await act(async () => vi.advanceTimersByTimeAsync(1));
        expect(reliableSnapshots).toMatchObject([{ revision: 20 }, { revision: 21 }]);
        expect(reliableSnapshots[1]!.players.find((player) => player.sessionId === GUEST)).toMatchObject({ seq: 5 });

        await receiveGuestPose(6);
        await act(async () => vi.advanceTimersByTimeAsync(3 * TURN_MS));
        expect(reliableSnapshots).toMatchObject([{ revision: 20 }, { revision: 21 }]);
    });

    it('stays back while the page, directing anew, asks its players for the room\'s arena', async () => {
        await directArenaWithWaitingSnapshot();
        for (const directorIsFresh of [false, true]) {
            mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorIsFresh });
            readArenaAsMatch();
        }
        expect(readArenaAsMatch()).toBeUndefined();
        await act(async () => vi.advanceTimersByTimeAsync(TURN_MS));
        expect(reliableSnapshots).toMatchObject([{ revision: 20 }]);
    });
});

/** The first snapshot has just been sent, and the second waits a second for its turn. */
async function directArenaWithWaitingSnapshot(): Promise<void> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({
        ...mockMatch.status(),
        localPeerId: session.sessionId,
        directorPeerId: session.sessionId,
        directorIsFresh: true
    });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    await settleDirectorStateRecovery();
    reliableSnapshots = [];
    mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot, options) => {
        if (options?.reliable) {
            reliableSnapshots.push(snapshot);
        }
        return { status: 'sent' };
    });
    vi.useFakeTimers();
    const [sent, waiting] = [arenaSnapshot(20), arenaSnapshot(21)];
    await act(async () => {
        expect(arena.current?.publishArenaSnapshot(sent, arena.current.arenaSnapshot)).toBe(true);
        expect(arena.current?.publishArenaSnapshot(waiting, sent)).toBe(true);
    });
    expect(reliableSnapshots).toMatchObject([{ revision: 20 }]);
}

/** The match reads the page's arena, or none while the page asks its players for theirs. */
function readArenaAsMatch(): ArenaSnapshot | undefined {
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0].readSnapshot!();
}

async function receiveGuestPose(seq: number): Promise<void> {
    const { onInput } = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
    await act(async () => {
        await onInput!(createRallarGameEnvelope({
            protocol: 'ar-eye-hunter.v1',
            kind: 'input',
            roomRef: arenaRoomRef,
            senderId: GUEST,
            senderGenerationId: `${GUEST}-generation`,
            seq,
            directorEpoch: 1,
            payload: { protocol: 'ar-eye-hunter.v1', kind: 'player-pose-intent', pose: createPlayerPoseFixture(GUEST, seq, Date.now()) }
        }));
    });
}
