import { compareRtcTopologyIdentifiers } from '../../persistence/rtc-topology-identifiers.ts';
import type { RtcDeadLinkReport } from './rtc-dead-link-report.ts';

/**
 * The reports without the second one of each link that both ends reported: one player without a role takes the link out
 * of the layout. The end that more users report has likely lost more than this link, so it is the one to lose the role;
 * if the numbers are equal, it is the end that was reported first.
 */
export function resolveDeadLinkReportsOfOneEnd<Report extends RtcDeadLinkReport>(
    reports: readonly Report[]
): readonly Report[] {
    return reports.filter(({ reporterSessionId, reportedSessionId }) => {
        const answers = resolveReportsOfLink(reports, reportedSessionId, reporterSessionId);
        const precedence = countReportingUsers(reports, reportedSessionId) -
                countReportingUsers(reports, reporterSessionId) ||
            computeFirstAcceptance(answers) -
                computeFirstAcceptance(resolveReportsOfLink(reports, reporterSessionId, reportedSessionId)) ||
            compareRtcTopologyIdentifiers(reportedSessionId, reporterSessionId);
        return answers.length === 0 || precedence > 0;
    });
}

function resolveReportsOfLink(
    reports: readonly RtcDeadLinkReport[],
    reporterSessionId: string,
    reportedSessionId: string
): readonly RtcDeadLinkReport[] {
    return reports.filter((report) =>
        report.reporterSessionId === reporterSessionId && report.reportedSessionId === reportedSessionId
    );
}

function countReportingUsers(reports: readonly RtcDeadLinkReport[], reportedSessionId: string): number {
    return new Set(
        reports
            .filter((report) => report.reportedSessionId === reportedSessionId)
            .map((report) => report.reporterPrincipalId)
    ).size;
}

function computeFirstAcceptance(reports: readonly RtcDeadLinkReport[]): number {
    return Math.min(...reports.map((report) => report.acceptedAtEpochMs));
}
