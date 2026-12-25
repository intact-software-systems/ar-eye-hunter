import { readGroupMemberSessionIds } from '@shared/api/group-client-views.ts';
import type { GroupPresenceSession, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    RTC_DEAD_LINK_REPORT_DURATION_MS,
    RTC_DEAD_LINK_REPORT_INTERVAL_MS,
    RTC_DEAD_LINK_REPORT_TTL_MS
} from '@shared/rtc/rtc-dead-link-report-request.ts';

import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import { toTopologyPlanningGroup } from '../canonical-topology-planning-input.ts';
import { holdsLayoutAgainstAutomaticWork, type GroupTopologyReplanningRead } from '../resolve-topology-plan-action.ts';
import { resolveDeadLinkReportsOfOneEnd } from './resolve-dead-link-reports-of-one-end.ts';
import type { RtcDeadLinkReport, RtcDeadLinkReportInForce } from './rtc-dead-link-report.ts';

/** From the end of a report until the next one about the same link has arrived, unless the page or a server was slow. */
const NEXT_REPORT_LIMIT_MS = RTC_DEAD_LINK_REPORT_INTERVAL_MS + RTC_DEAD_LINK_REPORT_TTL_MS -
    RTC_DEAD_LINK_REPORT_DURATION_MS;

/** One stay of a session in the room: a session that left and came back under its id has another. */
export interface DeadLinkPlayerPresence {
    readonly generationId: string;
    readonly generationVersion: number;
}

/** What a plan still needs of a report that has ended. */
export interface EndedRtcDeadLinkReport {
    readonly reportedSessionId: string;
    readonly endsAtEpochMs: number;
}

/** A report as its room's rows hold it. */
export interface TimedRtcDeadLinkReport extends RtcDeadLinkReport {
    readonly endsAtEpochMs: number;
    /** The stays that the report was accepted in. */
    readonly reporterPresence: DeadLinkPlayerPresence;
    readonly reportedPresence: DeadLinkPlayerPresence;
    /** The ended report that had this one's place, in case no plan has followed its end yet. */
    readonly replaced: EndedRtcDeadLinkReport | null;
}

export interface ResolveCountingDeadLinkReportsInput {
    readonly reports: readonly TimedRtcDeadLinkReport[];
    readonly group: GroupSnapshot;
    readonly atEpochMs: number;
}

export interface ResolveDeadLinkReportsInForceInput extends ResolveCountingDeadLinkReportsInput {
    readonly replanning: GroupTopologyReplanningRead;
}

export interface ResolveDeadLinkEndSessionIdsInput extends ResolveDeadLinkReportsInForceInput {
    readonly layoutUpdatedAtEpochMs: number;
}

/**
 * The reports that a plan at `atEpochMs` follows: one end's of each link that counts, and none while the room's layout moves only on
 * command, or stands still in its stage. Those that ended a moment ago follow, marked, for a mesh. They change nothing
 * about the others but whether a player has answered.
 */
export function resolveDeadLinkReportsInForce(
    input: ResolveDeadLinkReportsInForceInput
): readonly RtcDeadLinkReportInForce[] {
    const { atEpochMs } = input;
    const reports = resolveFollowableDeadLinkReports({ ...input, atEpochMs: atEpochMs - NEXT_REPORT_LIMIT_MS });
    const hasEnded = (report: TimedRtcDeadLinkReport): boolean => report.endsAtEpochMs <= atEpochMs;
    return [
        ...resolveDeadLinkReportsOfOneEnd(reports.filter((report) => !hasEnded(report))),
        ...reports.filter(hasEnded)
    ].map((report) => ({
        reporterSessionId: report.reporterSessionId,
        reporterPrincipalId: report.reporterPrincipalId,
        reportedSessionId: report.reportedSessionId,
        acceptedAtEpochMs: report.acceptedAtEpochMs,
        answered: reports.some((answer) =>
            answer.reporterSessionId === report.reportedSessionId &&
            (answer.reportedSessionId === report.reporterSessionId ||
                answer.acceptedAtEpochMs > report.acceptedAtEpochMs)
        ),
        ended: hasEnded(report)
    }));
}

function resolveFollowableDeadLinkReports(
    { replanning, ...input }: ResolveDeadLinkReportsInForceInput
): readonly TimedRtcDeadLinkReport[] {
    return holdsLayoutAgainstAutomaticWork(input.group.group.lifecycleState, replanning)
        ? []
        : resolveCountingDeadLinkReports(input);
}

/**
 * The players in the room about whom no plan can follow a report any more that the stored layout may have been planned
 * with. A tree, the one layout that gives a role back, follows a report only before its end, and a plan stamps the layout with the time it judged by, so one from after
 * the end was planned without it, whatever the clock of the server that accepted it. One from before the end may never
 * have followed the report.
 */
export function resolveDeadLinkEndSessionIds(
    { layoutUpdatedAtEpochMs, ...input }: ResolveDeadLinkEndSessionIdsInput
): readonly string[] {
    const followable = new Set(resolveFollowableDeadLinkReports(input));
    const ended = input.reports.flatMap((report): readonly EndedRtcDeadLinkReport[] => [
        ...(followable.has(report) ? [] : [report]),
        ...(report.replaced === null ? [] : [report.replaced])
    ]);
    const endedSessionIds = new Set(
        ended.filter((report) => report.endsAtEpochMs > layoutUpdatedAtEpochMs).map((report) =>
            report.reportedSessionId
        )
    );
    return readGroupMemberSessionIds(toTopologyPlanningGroup(input.group))
        .filter((sessionId) => endedSessionIds.has(sessionId))
        .sort(compareRtcTopologyIdentifiers);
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
