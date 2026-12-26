import type { TownMatchIdentity } from '../town-match.ts';
import { isLaterCheckpoint } from './checkpoint-policy.ts';
import type { TownCheckpoint, TownMatchAuthority, TownMatchCheckpoints } from './match-checkpoints.ts';

interface RecoveryReports {
    readonly authority: TownMatchAuthority;
    readonly checkpoint: TownCheckpoint | undefined;
    /** At least one of the reports says that all had confirmed it. */
    readonly confirmed: boolean;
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

export function isAcknowledgedByAll(
    authority: TownMatchAuthority,
    pending: TownMatchCheckpoints.Pending | undefined
): boolean {
    return pending !== undefined &&
        authority.members.every((member) => pending.acknowledgements.includes(member.sessionId));
}

/** Whether every present player of the recovery checkpoint has reported it, the host among them. */
export function isReportedByEveryone({ authority, checkpoint, confirmed, reportedBy }: RecoveryReports): boolean {
    const present = authority.members.filter((member) =>
        checkpoint?.state.members.some((previous) =>
            previous.sessionId === member.sessionId && previous.id === member.id
        )
    );
    return confirmed && present.length >= 2 && present.some((member) => member.sessionId === authority.sessionId) &&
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

interface HostState {
    readonly checkpoint: TownCheckpoint | undefined;
    readonly authority: TownMatchAuthority;
    readonly localSessionId: string;
    /** The host lost its connection since it confirmed the state, so the others can have gone on without it. */
    readonly wasAway: boolean;
}

/**
 * Whether this page hosts, another player is there to confirm the next state, and nobody who may know a later one is
 * missing.
 */
export function canHostGoOnFrom({ checkpoint, authority, localSessionId, wasAway }: HostState): boolean {
    return checkpoint !== undefined && authority.sessionId === localSessionId && authority.members.length >= 2 &&
        !(wasAway && checkpoint.state.members.some((member) => !isPresent(member, authority)));
}

function isPresent({ id }: TownMatchIdentity, authority: TownMatchAuthority): boolean {
    return authority.members.some((member) => member.id === id);
}
