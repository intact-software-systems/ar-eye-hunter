import { isLaterCheckpoint } from './checkpoint-policy.ts';
import type { TownCheckpoint, TownMatchAuthority } from './match-checkpoints.ts';

interface RecoveryReports {
    readonly authority: TownMatchAuthority;
    readonly checkpoint: TownCheckpoint | undefined;
    readonly reportedBy: ReadonlySet<string>;
}

/** Whether a player who is present, and not alone, took part in the state it speaks for. */
export function isFromParticipant(
    checkpoint: TownCheckpoint | undefined,
    authority: TownMatchAuthority,
    senderId: string
): checkpoint is TownCheckpoint {
    return checkpoint !== undefined && authority.members.length >= 2 &&
        [authority.members, checkpoint.state.members].every((members) =>
            members.some((member) => member.sessionId === senderId)
        );
}

/** Whether every present player of the recovery checkpoint has reported it, the host among them. */
export function isReportedByEveryone({ authority, checkpoint, reportedBy }: RecoveryReports): boolean {
    const present = authority.members.filter((member) =>
        checkpoint?.state.members.some((previous) =>
            previous.sessionId === member.sessionId && previous.id === member.id
        )
    );
    return present.length >= 2 && present.some((member) => member.sessionId === authority.sessionId) &&
        present.every((member) => reportedBy.has(member.sessionId));
}

/** The two latest proposals this player accepted, because another player can name one of them as confirmed. */
export function computeRetainedProposals(
    retained: readonly TownCheckpoint[],
    accepted: TownCheckpoint | undefined
): readonly TownCheckpoint[] {
    const latest = retained[0];
    return accepted && (!latest || isLaterCheckpoint(accepted, latest))
        ? [accepted, ...retained].slice(0, 2)
        : retained;
}
