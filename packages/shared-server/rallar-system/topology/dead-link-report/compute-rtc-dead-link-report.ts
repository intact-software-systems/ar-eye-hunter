import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { Either } from '@shared/resilience/Either.ts';
import { RTC_DEAD_LINK_REPORT_DURATION_MS } from '@shared/rtc/rtc-dead-link-report-request.ts';

import type { RuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletionFacts,
    type AppInboxCompletionComputed,
    type AppInboxCompletionFacts
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import { computeAppOutboxInsert, type AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { isLivePairInActiveGroupAt } from '../../rtc-rtt/policy/rtc-rtt-measurement-policy.ts';
import { computeRtcTopologyDeadLinkReportEntries } from '../mutation/rtc-topology-outbox-entry.ts';
import {
    resolveCountingDeadLinkReports,
    type DeadLinkPlayerPresence
} from '../planning/dead-link/resolve-dead-link-reports-in-force.ts';
import { resolveDeadLinkReportsOfOneEnd } from '../planning/dead-link/resolve-dead-link-reports-of-one-end.ts';
import { toRtcDeadLinkReportQueueIdentity, type RtcDeadLinkReportCommand } from './rtc-dead-link-report-command.ts';
import type { RtcDeadLinkReportRead, RtcDeadLinkReportRoomRead } from './rtc-dead-link-report-repository.ts';
import {
    computeRtcDeadLinkReportWrite,
    RTC_DEAD_LINK_REPORT_PLACES,
    type StoredRtcDeadLinkReport,
    type StoredRtcDeadLinkReportRow
} from './stored-rtc-dead-link-report.ts';

/**
 * A player about whom plans follow a report passes nothing on. A player who vanished is hung on one page after another,
 * and without a limit its reports take the places that those pages need for another link. Users are counted, not
 * reports, so that one liar cannot keep everyone else from reporting a player. A report that no plan follows, because
 * the other end's is followed, does not count: its player still passes messages on, and one more user can change that.
 */
const MAX_USERS_REPORTING_ONE_PLAYER = 2;

export type RtcDeadLinkReportRefusal =
    | 'not-live-in-room'
    | 'already-reported-by-two-users'
    | 'no-free-place'
    | 'not-neighbours';

/** What AppInbox keeps for the command and answers every copy of it with. */
export type RtcDeadLinkReportResult =
    | Readonly<{ status: 'accepted'; requestId: string; endsAtEpochMs: number; }>
    | Readonly<{ status: 'refused'; requestId: string; reason: RtcDeadLinkReportRefusal; }>;

export interface RtcDeadLinkReportPlaceInput {
    readonly command: RtcDeadLinkReportCommand;
    readonly read: RtcDeadLinkReportRoomRead;
    readonly atEpochMs: number;
}

/** A free place of the reporting user, and the ended report whose row still fills it. */
export interface FreeRtcDeadLinkReportPlace {
    readonly place: number;
    readonly ended: StoredRtcDeadLinkReportRow | null;
}

export interface RtcDeadLinkReportInput {
    readonly command: RtcDeadLinkReportCommand;
    readonly read: RtcDeadLinkReportRead;
    readonly completionFacts: AppInboxCompletionFacts;
    readonly traceId: string;
}

/** The rows that only an accepted report has. */
export interface RtcDeadLinkReportAcceptance {
    readonly reportWrite: RuntimeStateConditionalWrite;
    /** The room's topology work for the report's start and for its end. */
    readonly planWorkWrites: readonly AppOutboxInsert[];
}

export interface RtcDeadLinkReportComputed {
    /** Null for a refused report, which takes no place and changes no layout. */
    readonly acceptance: RtcDeadLinkReportAcceptance | null;
    readonly completion: AppInboxCompletionComputed<RtcDeadLinkReportResult>;
}

export function computeRtcDeadLinkReport(input: RtcDeadLinkReportInput): RtcDeadLinkReportComputed {
    const { command, completionFacts } = input;
    const requestId = toRtcDeadLinkReportQueueIdentity(command).resourceId;
    const times = computeReportTimes(input);
    return resolveAcceptedPlace(input).fold<RtcDeadLinkReportComputed>(
        (reason) => ({
            acceptance: null,
            completion: computeCompletion(completionFacts, { status: 'refused', requestId, reason })
        }),
        (freePlace) => ({
            acceptance: computeAcceptance(input, freePlace, times),
            completion: computeCompletion(completionFacts, {
                status: 'accepted',
                requestId,
                endsAtEpochMs: times.endsAtEpochMs
            })
        })
    );
}

export function validateRtcDeadLinkReport(
    input: RtcDeadLinkReportInput,
    computed: RtcDeadLinkReportComputed
): ReturnType<typeof validateComputedProjection> {
    const factIssues = validateAppInboxCompletionFacts({ ...input.completionFacts, status: EntityStatus.COMPLETED });
    return factIssues.length > 0
        ? factIssues
        : validateComputedProjection(computeRtcDeadLinkReport(input), computed, 'computed');
}

/**
 * The place a report would take, judged without a layout, so that none is read for a report that is refused anyway.
 * A report keeps its place until its time is over, also after its session left and for a link reported before.
 */
export function resolveRtcDeadLinkReportPlace(
    { command, read, atEpochMs }: RtcDeadLinkReportPlaceInput
): Either<RtcDeadLinkReportRefusal, FreeRtcDeadLinkReportPlace> {
    if (
        read.group === null || !isLivePairInActiveGroupAt({
            group: read.group,
            sessionIdFrom: command.reporterSessionId,
            sessionIdTo: command.reportedSessionId,
            requestedAtEpochMs: atEpochMs
        })
    ) {
        return Either.ofLeft('not-live-in-room');
    }
    const { group, reports } = read;
    const usersReportingPlayer = new Set(
        resolveDeadLinkReportsOfOneEnd(resolveCountingDeadLinkReports({ reports, group, atEpochMs }))
            .filter((report) => report.reportedSessionId === command.reportedSessionId)
            .map((report) => report.reporterPrincipalId)
    );
    if (usersReportingPlayer.size >= MAX_USERS_REPORTING_ONE_PLAYER) {
        return Either.ofLeft('already-reported-by-two-users');
    }
    const placeRows = new Map(
        reports
            .filter((report) => report.reporterPrincipalId === command.reporterPrincipalId)
            .map((report) => [report.place, report])
    );
    const [freePlace] = RTC_DEAD_LINK_REPORT_PLACES
        .map((place) => ({ place, ended: placeRows.get(place) ?? null }))
        .filter(({ ended }) => ended === null || ended.endsAtEpochMs <= atEpochMs)
        .sort((left, right) => computePlaceOrder(left, command) - computePlaceOrder(right, command));
    return Either.either(() => 'no-free-place', () => freePlace);
}

/**
 * The place of the same link's last report comes first, then one without a report, then the one whose report ended
 * first: a mesh still follows a report that ended a moment ago, until the next one about its link.
 */
function computePlaceOrder({ ended }: FreeRtcDeadLinkReportPlace, command: RtcDeadLinkReportCommand): number {
    if (ended === null) {
        return 0;
    }
    const isOfSameLink = ended.reporterSessionId === command.reporterSessionId &&
        ended.reportedSessionId === command.reportedSessionId;
    return isOfSameLink ? -1 : ended.endsAtEpochMs;
}

export function isDeadLinkInLayout(layout: RallarOverlayTopologySnapshot, command: RtcDeadLinkReportCommand): boolean {
    return layout.nextHopsBySessionId[command.reporterSessionId]?.includes(command.reportedSessionId) === true;
}

function resolveAcceptedPlace(
    input: RtcDeadLinkReportInput
): Either<RtcDeadLinkReportRefusal, FreeRtcDeadLinkReportPlace> {
    const { command, read, completionFacts } = input;
    const place = resolveRtcDeadLinkReportPlace({ command, read, atEpochMs: completionFacts.completedAtEpochMs });
    if (place.right === undefined) {
        return place;
    }
    return read.layouts.some((layout) => isDeadLinkInLayout(layout, command)) ? place : Either.ofLeft('not-neighbours');
}

type RtcDeadLinkReportTimes = Pick<StoredRtcDeadLinkReport, 'acceptedAtEpochMs' | 'endsAtEpochMs'>;

/**
 * A report counts for 150 seconds. If the other end of the link has reported it before, this report is the later one, also
 * by the clock of a server that is behind, so that a plan which followed the first one stays; and it ends with the first,
 * or it would take the role from the player at that end when the first one gives the role back.
 */
function computeReportTimes({ command, read, completionFacts }: RtcDeadLinkReportInput): RtcDeadLinkReportTimes {
    const atEpochMs = completionFacts.completedAtEpochMs;
    const reportsOfOtherEnd = read.group === null
        ? []
        : resolveCountingDeadLinkReports({ reports: read.reports, group: read.group, atEpochMs }).filter((report) =>
            report.reporterSessionId === command.reportedSessionId &&
            report.reportedSessionId === command.reporterSessionId
        );
    return {
        acceptedAtEpochMs: Math.max(atEpochMs, ...reportsOfOtherEnd.map((report) => report.acceptedAtEpochMs + 1)),
        endsAtEpochMs: Math.min(
            atEpochMs + RTC_DEAD_LINK_REPORT_DURATION_MS,
            ...reportsOfOtherEnd.map((report) => report.endsAtEpochMs)
        )
    };
}

function computeAcceptance(
    { command, read, completionFacts, traceId }: RtcDeadLinkReportInput,
    { place, ended }: FreeRtcDeadLinkReportPlace,
    times: RtcDeadLinkReportTimes
): RtcDeadLinkReportAcceptance {
    const { groupRef, reporterPrincipalId, reporterSessionId, reportedSessionId, reportId } = command;
    return {
        reportWrite: computeRtcDeadLinkReportWrite(groupRef, {
            ...times,
            place,
            reporterPrincipalId,
            reporterSessionId,
            reportedSessionId,
            reportId,
            reporterPresence: toPlayerPresence(read.group, reporterSessionId),
            reportedPresence: toPlayerPresence(read.group, reportedSessionId),
            replaced: ended && { reportedSessionId: ended.reportedSessionId, endsAtEpochMs: ended.endsAtEpochMs }
        }, ended?.revision ?? null),
        planWorkWrites: computeRtcTopologyDeadLinkReportEntries({
            ...times,
            place,
            groupRef,
            reporterSessionId,
            finishedRetentionMs: completionFacts.finishedRetentionMs,
            traceId
        }).map(computeAppOutboxInsert)
    };
}

/** An accepted report names two players that are live in the room it was judged by. */
function toPlayerPresence(group: GroupSnapshot | null, sessionId: string): DeadLinkPlayerPresence {
    const session = group?.activeSessions.find((active) => active.sessionId === sessionId);
    if (session === undefined) {
        throw new TypeError('An accepted RTC dead-link report requires both players in the room');
    }
    return { generationId: session.generationId, generationVersion: session.generationVersion };
}

function computeCompletion(
    completionFacts: AppInboxCompletionFacts,
    durableResult: RtcDeadLinkReportResult
): AppInboxCompletionComputed<RtcDeadLinkReportResult> {
    return computeAppInboxCompletion({ ...completionFacts, durableResult, status: EntityStatus.COMPLETED });
}
