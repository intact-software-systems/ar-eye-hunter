import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';

import { toTopologyPlanningGroup } from '../canonical-topology-planning-input.ts';
import { holdsLayoutAgainstAutomaticWork, type GroupTopologyReplanningRead } from '../resolve-topology-plan-action.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

/** One stay of a session in the room: a session that left and came back under its id has another. */
export interface DeadLinkPlayerPresence {
    readonly generationId: string;
    readonly generationVersion: number;
}

/** A report as its room's rows hold it. */
export interface TimedRtcDeadLinkReport extends RtcDeadLinkReport {
    readonly endsAtEpochMs: number;
    /** The stays that the report was accepted in. */
    readonly reporterPresence: DeadLinkPlayerPresence;
    readonly reportedPresence: DeadLinkPlayerPresence;
}

export interface ResolveCountingDeadLinkReportsInput {
    readonly reports: readonly TimedRtcDeadLinkReport[];
    readonly group: GroupSnapshot;
    readonly atEpochMs: number;
}

export interface ResolveDeadLinkReportsInForceInput extends ResolveCountingDeadLinkReportsInput {
    readonly replanning: GroupTopologyReplanningRead;
}

/** The reports that a plan at `atEpochMs` follows: none while the room's layout moves only on command, or stands still in its stage. */
export function resolveDeadLinkReportsInForce(
    { replanning, ...input }: ResolveDeadLinkReportsInForceInput
): readonly RtcDeadLinkReport[] {
    if (holdsLayoutAgainstAutomaticWork(input.group.group.lifecycleState, replanning)) {
        return [];
    }
    return resolveCountingDeadLinkReports(input)
        .map(({ reporterSessionId, reporterPrincipalId, reportedSessionId, acceptedAtEpochMs }) => ({
            reporterSessionId,
            reporterPrincipalId,
            reportedSessionId,
            acceptedAtEpochMs
        }));
}

/**
 * The reports that have not ended and whose two players are in the layout and have not left since. That is judged by their
 * presence, not by a time, so no server's clock can lose or revive a report.
 */
export function resolveCountingDeadLinkReports(
    { reports, group, atEpochMs }: ResolveCountingDeadLinkReportsInput
): readonly TimedRtcDeadLinkReport[] {
    const players = new Map(
        toTopologyPlanningGroup(group).activeSessions.map((session) => [session.sessionId, session])
    );
    return reports.filter((report) =>
        report.endsAtEpochMs > atEpochMs &&
        isSamePresence(players.get(report.reporterSessionId), report.reporterPresence) &&
        isSamePresence(players.get(report.reportedSessionId), report.reportedPresence)
    );
}

function isSamePresence(session: GroupPresenceSession | undefined, presence: DeadLinkPlayerPresence): boolean {
    return session?.generationId === presence.generationId && session.generationVersion === presence.generationVersion;
}
