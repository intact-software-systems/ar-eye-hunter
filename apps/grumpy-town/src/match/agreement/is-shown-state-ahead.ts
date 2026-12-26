import { isLaterCheckpoint } from './checkpoint-policy.ts';
import type { TownCheckpoint, TownMatchAuthority } from './match-checkpoints.ts';
import { isFromParticipant } from './recovery-policy.ts';

interface ShownState {
    readonly checkpoint: TownCheckpoint;
    readonly senderId: string;
    readonly authority: TownMatchAuthority;
    /** The latest state the host itself knows to be confirmed. */
    readonly known: TownCheckpoint | undefined;
}

/** Whether a host that is behind may go on from the state that a present player shows it. */
export function isShownStateAhead({ checkpoint, senderId, authority, known }: ShownState): boolean {
    return isFromParticipant(checkpoint, authority, senderId) && checkpoint.epoch <= authority.epoch &&
        (!known || isLaterCheckpoint(checkpoint, known));
}
