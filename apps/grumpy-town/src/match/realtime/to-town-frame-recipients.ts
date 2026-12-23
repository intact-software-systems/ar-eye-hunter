import type { TownMatchFrame } from '../match-protocol.ts';
import type { TownMatchIdentity } from '../town-match.ts';

export interface TownFrameRecipientsInput {
    readonly frame: TownMatchFrame;
    readonly members: readonly TownMatchIdentity[];
    readonly senderId: string;
    readonly directorId: string | undefined;
}

/** Everyone else in the round, except that only the director uses a player's controls. */
export function toTownFrameRecipients(input: TownFrameRecipientsInput): readonly string[] {
    const { frame, members, senderId, directorId } = input;
    return members
        .map((member) => member.sessionId)
        .filter((sessionId) =>
            sessionId !== senderId && (frame.action.kind !== 'controls' || sessionId === directorId)
        );
}
