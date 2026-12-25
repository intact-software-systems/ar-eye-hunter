// @vitest-environment happy-dom
import { act } from 'react';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    mockMatch,
    mockRallar,
    poseChannel,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALEventRoute, newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';

import { GAME_DIRECTOR_TOPIC_ID, type GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';

const DIRECTOR = 'director-session';
const GUEST = 'peer-1';
const LINK_REFUSED = { status: 'not-ready', transport: 'realtime' };

describe('an arena position without a direct link to the director', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it('goes to the director alone through the other players\' links', async () => {
        await renderConnected(DIRECTOR);
        mockMatch.sendInput.mockResolvedValue(LINK_REFUSED);

        await sendPose(7);

        expect(poseChannel.sent).toMatchObject([{
            roomRef: arenaRoomRef,
            intent: { kind: 'player-pose-intent', pose: { sessionId: session.sessionId, seq: 7 } },
            options: { recipientPeerIds: [DIRECTOR], ttlMs: 1_000, reliability: 'best-effort', ack: 'none' }
        }]);
    });

    it('goes through no other player\'s link by an expired room', async () => {
        await renderConnected(DIRECTOR);
        mockMatch.sendInput.mockResolvedValue({ status: 'not-ready', reason: 'Current room participation is not confirmed.' });
        mockRallar.rooms.state.mockReturnValue(toExpiredRoomState(mockRallar.rooms.state()));

        await sendPose(7);

        expect(mockMatch.sendInput).toHaveBeenCalled();
        expect(poseChannel.sent).toEqual([]);
    });

    it('is not sent a second time when the direct link took it', async () => {
        await renderConnected(DIRECTOR);
        const direct: GameRealtimeMessage[] = [];
        mockMatch.sendInput.mockImplementation(async (intent) => {
            direct.push(intent);
            return { status: 'sent' };
        });

        await sendPose(7);

        expect(direct).toMatchObject([{ pose: { seq: 7 } }]);
        expect(poseChannel.sent).toEqual([]);
    });

    it('is the newest one when the direct link refuses an older one late, and at most one goes each 100 ms', async () => {
        await renderConnected(DIRECTOR);
        const refusals: (() => void)[] = [];
        mockMatch.sendInput.mockImplementation(async () => await new Promise((resolve) => refusals.push(() => resolve(LINK_REFUSED))));
        await sendPose(1);
        await new Promise((resolve) => setTimeout(resolve, 60));
        await sendPose(2);
        expect(refusals).toHaveLength(2);

        await act(async () => refusals.forEach((refuse) => refuse()));

        expect(poseChannel.sent).toMatchObject([{ intent: { pose: { seq: 2 } } }]);
    });

    it('enters the director\'s arena, and an older or repeated one changes nothing', async () => {
        await renderConnected(session.sessionId);
        await receiveSnapshot();

        await receiveRelayedPose(5, 1);
        expect(guestInArena()).toMatchObject({ seq: 5, position: [1, 0, 0] });

        await receiveRelayedPose(4, 9);
        await receiveRelayedPose(5, 9);
        expect(guestInArena()).toMatchObject({ seq: 5, position: [1, 0, 0] });
    });

    it('counts once when it arrives through other players and then directly', async () => {
        await renderConnected(session.sessionId);
        await receiveSnapshot();
        await receiveRelayedPose(5, 1);

        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
        await act(async () => {
            await config.onInput!({ ...toEnvelopeFields(), kind: 'input', payload: toGuestPoseIntent(5, 9) });
        });

        expect(guestInArena()).toMatchObject({ seq: 5, position: [1, 0, 0] });
    });

    it('is ignored by a page that does not direct the room', async () => {
        await renderConnected(DIRECTOR);
        await receiveSnapshot();

        await receiveRelayedPose(5, 1);

        expect(arena.current?.arenaSnapshot).toBeDefined();
        expect(guestInArena()).toBeUndefined();
    });

    async function renderConnected(directorPeerId: string): Promise<void> {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId, directorIsFresh: true });
    }

    async function sendPose(seq: number): Promise<void> {
        await act(async () => arena.current?.sendPose({ position: [1, 2, 3], rotation: [0, 0, 0], score: 0, seq, sentAtEpochMs: Date.now() }));
    }

    async function receiveSnapshot(): Promise<void> {
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
        await act(async () => {
            await config.onSnapshot!({
                protocol: 'ar-eye-hunter.v1',
                kind: 'snapshot',
                roomRef: arenaRoomRef,
                senderId: DIRECTOR,
                senderGenerationId: 'generation-1',
                seq: 1,
                directorEpoch: 1,
                sentAtEpochMs: Date.now(),
                payload: arenaSnapshot(1)
            });
        });
    }

    async function receiveRelayedPose(seq: number, x: number): Promise<void> {
        await act(async () => {
            const message = toRelayedPoseMessage(toGuestPoseIntent(seq, x));
            await Promise.all([...poseChannel.listeners].map((listener) => listener(message.payload, message)));
        });
    }

    function guestInArena() {
        return arena.current?.arenaSnapshot?.players.find((player) => player.sessionId === GUEST);
    }
});

function toGuestPoseIntent(seq: number, x: number): GameRealtimeMessage {
    return {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-pose-intent',
        pose: { sessionId: GUEST, username: 'guest', color: '#ffffff', position: [x, 0, 0], rotation: [0, 0, 0], score: 0, seq, sentAtEpochMs: Date.now() }
    };
}

function toRelayedPoseMessage(payload: GameRealtimeMessage): RallarMessage<GameRealtimeMessage> {
    const typeId = `${GAME_DIRECTOR_TOPIC_ID}.pose.v1`;
    const raw = newALMulticastMessage({
        senderId: GUEST,
        createdAtEpochMs: Date.now(),
        route: newALEventRoute(GAME_DIRECTOR_TOPIC_ID, arenaRoomRef.groupId),
        typeId,
        resource: payload,
        groupRef: arenaRoomRef
    });
    return {
        ...raw.route,
        transport: 'rtc',
        typeId,
        senderId: GUEST,
        traceId: raw.id.traceId,
        payload,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: () => Promise.reject(new Error('A relayed position is not replied to.'))
    };
}

function toEnvelopeFields() {
    return {
        protocol: 'ar-eye-hunter.v1',
        roomRef: arenaRoomRef,
        senderId: GUEST,
        senderGenerationId: `${GUEST}-generation`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now()
    };
}
