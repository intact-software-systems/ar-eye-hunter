import type { RefObject } from 'react';
import { useCallback, useRef } from 'react';

import type { AuthSession } from '@shared/api/api-config.ts';
import { shouldSendRallarMotionSample } from '@shared/rallar-motion/mod.ts';

import { GAME_PROTOCOL, type ArenaRecentTotals } from '@ar-eye-hunter/arena-contracts.ts';
import { GAME_MOTION_LANE_ID, type GameRealtimeMessage, type PlayerPose } from '../../arena-contracts.ts';
import type { AvatarProfile } from '../../avatarProfile.ts';
import { createDeterministicAvatarProfile } from '../../avatarProfile.ts';
import { colorForId } from '../../color.ts';
import type { ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import type { ArenaConnection } from '../arena-connection-contracts.ts';
import { isCurrentArenaSpectator } from '../arena-participation.ts';
import { ArenaDirectorPoseSender, type ArenaPoseIntent } from '../match/arena-pose-relay.ts';

interface ArenaPresenceActionsInput {
    readonly nowMonotonicMs: () => number;
    readonly arenaMatchRef: RefObject<ArenaRallarGameMatchHandle | undefined>;
    readonly isNetworkEnabled: () => boolean;
    readonly localAvatarProfileRef: RefObject<AvatarProfile | undefined>;
    readonly networkGenerationRef: RefObject<number>;
    readonly poseSendBudget: RefObject<number>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly runBestEffortNetworkTask: <T>(
        task: () => Promise<T> | undefined,
        generation?: number
    ) => void;
    readonly sessionRef: RefObject<AuthSession | undefined>;
}

export function useArenaPresenceActions(
    input: ArenaPresenceActionsInput
): Pick<ArenaConnection, 'sendPose'> {
    const directorPoses = useRef<ArenaDirectorPoseSender>(undefined);
    const sendPose = useCallback(
        (
            pose: Omit<PlayerPose, 'sessionId' | 'username' | 'color'>,
            recentTotals?: readonly ArenaRecentTotals[]
        ) => {
            directorPoses.current ??= new ArenaDirectorPoseSender(input.nowMonotonicMs);
            sendArenaPose(input, directorPoses.current, { pose, recentTotals });
        },
        [input.isNetworkEnabled, input.runBestEffortNetworkTask, input.nowMonotonicMs]
    );
    return { sendPose };
}

interface ArenaPoseSample {
    readonly pose: Omit<PlayerPose, 'sessionId' | 'username' | 'color'>;
    readonly recentTotals: readonly ArenaRecentTotals[] | undefined;
}

function sendArenaPose(
    input: ArenaPresenceActionsInput,
    directorPoses: ArenaDirectorPoseSender,
    { pose, recentTotals }: ArenaPoseSample
): void {
    const currentSession = input.sessionRef.current;
    const currentRoomId = input.roomIdRef.current;
    if (!currentSession || !currentRoomId || !input.isNetworkEnabled() || isCurrentArenaSpectator()) {
        return;
    }
    const generation = input.networkGenerationRef.current;

    const nowMonotonicMs = input.nowMonotonicMs();
    if (!shouldSendRallarMotionSample(nowMonotonicMs, input.poseSendBudget.current, 50)) {
        return;
    }
    input.poseSendBudget.current = nowMonotonicMs + 50;

    const fullPose: PlayerPose = {
        ...pose,
        sessionId: currentSession.sessionId,
        username: currentSession.username,
        color: colorForId(currentSession.sessionId),
        avatarProfile: input.localAvatarProfileRef.current ??
            createDeterministicAvatarProfile(
                currentSession.sessionId,
                currentSession.username
            )
    };
    const poseIntent: ArenaPoseIntent = {
        protocol: GAME_PROTOCOL,
        kind: 'player-pose-intent',
        pose: fullPose,
        ...(recentTotals ? { recentTotals } : {})
    };
    const presence: GameRealtimeMessage = {
        protocol: GAME_PROTOCOL,
        kind: 'player-pose',
        pose: fullPose
    };
    const match = input.arenaMatchRef.current;
    if (match?.status().directorIsFresh) {
        input.runBestEffortNetworkTask(() => directorPoses.send(match, poseIntent), generation);
    }

    const own = match?.status() as any;
    if ((globalThis as any).__sendLess?.once && own?.directorIsFresh && (own?.directorPeerId === currentSession.sessionId || own?.director?.isDirector)) return;
    input.runBestEffortNetworkTask(() =>
        match?.sendPresence(presence, {
            laneId: GAME_MOTION_LANE_ID,
            key: `pose:${currentSession.sessionId}`,
            maxAgeMs: 250,
            openTimeoutMs: 1500
        }), generation);
}
