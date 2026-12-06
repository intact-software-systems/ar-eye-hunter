import { hasValidArenaRematch } from '@ar-eye-hunter/arena-rematch.ts';
import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

import type { ArenaEvent, ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { GameRealtimeMessage } from '../../arena-contracts.ts';
import { createArenaRallarGameMatch, type ArenaRallarGameMatchHandle } from '../../rallar-game-match-adapter.ts';
import { isCurrentArenaPlayerSession } from '../arena-participation.ts';
import type { ArenaPeerMessageAcceptance } from '../messages/use-arena-peer-message-acceptance.ts';
import { resolveArenaActiveEvent } from '../state/resolve-arena-active-event.ts';
import type { ArenaStateAcceptance } from '../state/use-arena-state-acceptance.ts';
import { acceptArenaMatchInput } from './acceptance/accept-arena-match-input.ts';
import { acceptArenaMatchIntent } from './acceptance/accept-arena-match-intent.ts';
import type { ArenaAcceptedPose } from './to-arena-director-pose-frame.ts';

export interface ArenaMatchRuntimeInput
    extends
        Pick<
            ArenaStateAcceptance,
            'acceptRematchIntent' | 'acceptMatchStartIntent' | 'acceptPickup' | 'acceptPlayerHit'
        >,
        ArenaPeerMessageAcceptance {
    readonly nowMs: () => number;
    readonly acceptDirectorOutput: (message: GameRealtimeMessage, isCurrent: () => boolean) => void;
    readonly arenaMatchRef: RefObject<ArenaRallarGameMatchHandle | undefined>;
    readonly arenaSnapshotRef: RefObject<ArenaSnapshot | undefined>;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setActiveEvent: Dispatch<SetStateAction<ArenaEvent | undefined>>;
    readonly setArenaSnapshot: Dispatch<SetStateAction<ArenaSnapshot | undefined>>;
    readonly setRemoteEvents: Dispatch<SetStateAction<readonly ArenaEvent[]>>;
}

export function createArenaMatchRuntime(
    input: ArenaMatchRuntimeInput,
    generation: number,
    roomId: string
): ArenaRallarGameMatchHandle {
    const isCurrent = () => input.isCurrentNetworkGeneration(generation);
    const acceptedPoses = new Map<string, ArenaAcceptedPose>();
    return createArenaRallarGameMatch({
        rallar,
        roomId,
        readSnapshot: () => input.arenaSnapshotRef.current,
        onPresence: (envelope) => {
            if (isCurrent()) {
                input.acceptMotionMessage(envelope.senderId, envelope.payload, isCurrent);
            }
        },
        onInput: (envelope) => acceptArenaMatchInput({ input, generation, acceptedPoses }, envelope),
        onIntent: (envelope) => acceptArenaMatchIntent(input, generation, envelope),
        onEvent: (envelope) => {
            if (isCurrent() && envelope.payload.kind !== 'director-pose-frame') {
                input.acceptDirectorOutput(envelope.payload, isCurrent);
            }
        },
        onLive: (envelope) => {
            // The handler's type names the pose frame; the match passes the director's payload on unchecked.
            if (isCurrent() && envelope.payload.kind === 'director-pose-frame') {
                input.acceptDirectorOutput(envelope.payload, isCurrent);
            }
        },
        onSnapshot: (envelope) => {
            if (!isCurrent() || !hasValidArenaRematch(envelope.payload.match)) {
                return;
            }
            const snapshot = {
                ...envelope.payload,
                players: envelope.payload.players.filter((player) =>
                    isCurrentArenaPlayerSession(player.sessionId, input.nowMs())
                )
            };
            input.arenaSnapshotRef.current = snapshot;
            input.setArenaSnapshot((previous) => isCurrent() ? snapshot : previous);
            const nowEpochMs = input.nowMs();
            input.setActiveEvent((previous) =>
                isCurrent() ? resolveArenaActiveEvent(previous, envelope.payload.activeEvent, nowEpochMs) : previous
            );
            input.setRemoteEvents((previous) => isCurrent() ? envelope.payload.events : previous);
        },
        onSyncRequest: async () => {
            if (!isCurrent()) {
                return;
            }
            const snapshot = input.arenaSnapshotRef.current;
            if (snapshot) {
                await input.arenaMatchRef.current?.publishSnapshot(snapshot, { reliable: true });
            }
        }
    });
}
