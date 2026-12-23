import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import type { RuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletionFacts,
    type AppInboxCompletionComputed,
    type AppInboxCompletionFacts
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import { validateComputedProjection } from '../../computed-data-validation.ts';
import { isLivePairInActiveGroupAt } from '../../rtc-rtt/policy/rtc-rtt-measurement-policy.ts';
import { toRtcDeadLinkReportQueueIdentity, type RtcDeadLinkReportCommand } from './rtc-dead-link-report-command.ts';
import type { RtcDeadLinkReportRead } from './rtc-dead-link-report-repository.ts';
import { computeRtcDeadLinkReportWrite, RTC_DEAD_LINK_REPORT_PLACES } from './stored-rtc-dead-link-report.ts';

/** Longer than another server takes to close a page that vanished with its own server (about 126 s). */
export const RTC_DEAD_LINK_REPORT_DURATION_MS = 150_000;

export type RtcDeadLinkReportRefusal = 'not-live-in-room' | 'not-neighbours' | 'no-free-place';

/** What AppInbox keeps for the command and answers every copy of it with. */
export type RtcDeadLinkReportResult =
    | Readonly<{ status: 'accepted'; requestId: string; endsAtEpochMs: number; }>
    | Readonly<{ status: 'refused'; requestId: string; reason: RtcDeadLinkReportRefusal; }>;

export interface RtcDeadLinkReportInput {
    readonly command: RtcDeadLinkReportCommand;
    readonly read: RtcDeadLinkReportRead;
    readonly completionFacts: AppInboxCompletionFacts;
}

export interface RtcDeadLinkReportComputed {
    /** Null for a refused report, which takes no place. */
    readonly reportWrite: RuntimeStateConditionalWrite | null;
    readonly completion: AppInboxCompletionComputed<RtcDeadLinkReportResult>;
}

export function computeRtcDeadLinkReport(input: RtcDeadLinkReportInput): RtcDeadLinkReportComputed {
    const { command, completionFacts } = input;
    const requestId = toRtcDeadLinkReportQueueIdentity(command).resourceId;
    const acceptedAtEpochMs = completionFacts.completedAtEpochMs;
    const refusal = resolveRefusal(input);
    const place = refusal === null ? resolveFreePlace(input) : undefined;
    if (place === undefined) {
        return {
            reportWrite: null,
            completion: computeCompletion(completionFacts, {
                status: 'refused',
                requestId,
                reason: refusal ?? 'no-free-place'
            })
        };
    }
    const endsAtEpochMs = acceptedAtEpochMs + RTC_DEAD_LINK_REPORT_DURATION_MS;
    return {
        reportWrite: computeRtcDeadLinkReportWrite(command.groupRef, {
            place,
            reporterPrincipalId: command.reporterPrincipalId,
            reporterSessionId: command.reporterSessionId,
            reportedSessionId: command.reportedSessionId,
            layoutVersion: command.layoutVersion,
            acceptedAtEpochMs,
            endsAtEpochMs
        }),
        completion: computeCompletion(completionFacts, { status: 'accepted', requestId, endsAtEpochMs })
    };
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

export function isDeadLinkInLayout(layout: RallarOverlayTopologySnapshot, command: RtcDeadLinkReportCommand): boolean {
    return layout.nextHopsBySessionId[command.reporterSessionId]?.includes(command.reportedSessionId) === true;
}

function resolveRefusal({ command, read, completionFacts }: RtcDeadLinkReportInput): RtcDeadLinkReportRefusal | null {
    if (
        read.group === null || !isLivePairInActiveGroupAt({
            group: read.group,
            sessionIdFrom: command.reporterSessionId,
            sessionIdTo: command.reportedSessionId,
            requestedAtEpochMs: completionFacts.completedAtEpochMs
        })
    ) {
        return 'not-live-in-room';
    }
    return read.layouts.some((layout) => isDeadLinkInLayout(layout, command)) ? null : 'not-neighbours';
}

/** Every report that still counts keeps its place, also after its session left and for a link reported before. */
function resolveFreePlace({ read, completionFacts }: RtcDeadLinkReportInput): number | undefined {
    const taken = new Set(
        read.reportsOfUser
            .filter((report) => report.endsAtEpochMs > completionFacts.completedAtEpochMs)
            .map((report) => report.place)
    );
    return RTC_DEAD_LINK_REPORT_PLACES.find((place) => !taken.has(place));
}

function computeCompletion(
    completionFacts: AppInboxCompletionFacts,
    durableResult: RtcDeadLinkReportResult
): AppInboxCompletionComputed<RtcDeadLinkReportResult> {
    return computeAppInboxCompletion({ ...completionFacts, durableResult, status: EntityStatus.COMPLETED });
}
