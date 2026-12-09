import type { ControlServerSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import {
    createFleetReportAnalysisCollection,
    deriveFleetReportAnalysisFromCollection,
    type FleetReportAnalysis,
    type FleetReportAnalysisCollection
} from '@shared-test/rallar-bb-test/fleet-report-analysis.ts';
import {
    decodeControlFleetRunReportCollection,
    type ControlFleetReportValidationIssue,
    type ControlFleetRunReportCollectionRefusal
} from '@shared-test/rallar-bb-test/fleet-report-validation.ts';
import type { ControlFleetRegionSummary, ControlFleetRunReport } from '@shared-test/rallar-bb-test/fleet-report.ts';
import type { Either } from '@shared/resilience/Either.ts';
import type { ControlAgentBoardRow } from '../../control-agent-board.ts';
import type { ControlQuerySnapshot } from '../control/control-query.ts';
import type { RecipeConsoleUrlState } from '../routing/url-state-contract.ts';

export type FleetWorkspaceStatus =
    | 'connecting'
    | 'live'
    | 'partial'
    | 'stale'
    | 'offline'
    | 'empty'
    | 'schema-error';

export type FleetWorkspaceSelectionIssue = Readonly<{
    field: 'distributedRunId' | 'controlRunId' | 'fleetRegion' | 'agentId';
    code: 'unavailable' | 'incompatible' | 'ambiguous';
    message: string;
    value: string;
}>;

export type FleetWorkspaceModel = Readonly<{
    status: FleetWorkspaceStatus;
    collection: 'absent' | 'present';
    reports: Readonly<{
        items: readonly ControlFleetRunReport[];
        sourceCount: number;
        acceptedCount: number;
        quarantinedCount: number;
    }>;
    validationIssues: readonly ControlFleetReportValidationIssue[];
    omittedValidationIssueCount: number;
    analysisCollection?: FleetReportAnalysisCollection;
    analysis?: FleetReportAnalysis;
    selectedReport?: ControlFleetRunReport;
    selectedRegionRows: readonly ControlFleetRegionSummary[];
    selectedLiveAgent?: ControlAgentBoardRow;
    selectionIssues: readonly FleetWorkspaceSelectionIssue[];
}>;

export type FleetWorkspaceModelInput = Readonly<{
    query: ControlQuerySnapshot<ControlServerSnapshot>;
    selection: Readonly<{
        agentId?: string;
        boardRows: readonly ControlAgentBoardRow[];
    }>;
    urlState: RecipeConsoleUrlState;
}>;

export type FleetWorkspaceReportEvidence =
    | Readonly<{ collection: 'absent'; }>
    | Readonly<{
        collection: 'present';
        decoded: Either<ControlFleetRunReportCollectionRefusal, readonly ControlFleetRunReport[]>;
        /** The accepted reports, including those a refused collection still accepted. */
        reports: readonly ControlFleetRunReport[];
        analysisCollection: FleetReportAnalysisCollection;
    }>;

/** What the workspace reads from the evidence: an absent collection accepts no reports and refuses nothing. */
interface FleetWorkspaceAcceptedEvidence {
    readonly reports: readonly ControlFleetRunReport[];
    readonly analysisCollection: FleetReportAnalysisCollection | undefined;
    readonly refusal: ControlFleetRunReportCollectionRefusal | undefined;
    readonly completeCollection: boolean;
}

export function decodeFleetWorkspaceReportEvidence(
    rawReports: unknown
): FleetWorkspaceReportEvidence {
    if (rawReports === undefined) {
        return { collection: 'absent' };
    }
    const decoded = decodeControlFleetRunReportCollection(rawReports);
    const reports = decoded.fold((refusal) => refusal.acceptedReports, (accepted) => accepted);
    return {
        collection: 'present',
        decoded,
        reports,
        analysisCollection: createFleetReportAnalysisCollection({ reports })
    };
}

export function deriveFleetWorkspaceModel(
    input: FleetWorkspaceModelInput
): FleetWorkspaceModel {
    const evidence = decodeFleetWorkspaceReportEvidence(
        input.query.snapshot?.fleetReports
    );
    const analysis = evidence.collection === 'absent'
        ? undefined
        : deriveFleetReportAnalysisFromCollection(evidence.analysisCollection, {
            selectedAgentId: input.selection.agentId
        });
    return deriveFleetWorkspaceModelFromEvidence(input, evidence, analysis);
}

export function deriveFleetWorkspaceModelFromEvidence(
    input: FleetWorkspaceModelInput,
    evidence: FleetWorkspaceReportEvidence,
    analysis: FleetReportAnalysis | undefined
): FleetWorkspaceModel {
    const { analysisCollection, completeCollection, refusal, reports } = toFleetWorkspaceAcceptedEvidence(evidence);
    const sourceCount = refusal?.sourceCount ?? reports.length;
    const selectionIssues: FleetWorkspaceSelectionIssue[] = [];
    const currentCompleteEvidence = input.query.status === 'live' &&
        input.query.completeness === 'complete';
    const reportSelectionAuthoritative = currentCompleteEvidence && completeCollection;
    const reportsById = new Map(
        reports.map((report) => [report.distributedRunId, report])
    );
    const selectedReport = selectReport(
        input.urlState,
        reports,
        reportsById,
        selectionIssues,
        reportSelectionAuthoritative
    );
    const regionRows = analysisCollection?.regions ?? [];
    const selectedRegionRows = input.urlState.fleetRegion
        ? regionRows.filter((row) => row.region === input.urlState.fleetRegion)
        : [];
    if (
        reportSelectionAuthoritative &&
        input.urlState.fleetRegion && selectedRegionRows.length === 0
    ) {
        selectionIssues.push({
            field: 'fleetRegion',
            code: 'unavailable',
            value: input.urlState.fleetRegion,
            message: 'The requested Fleet region is not present in the accepted reports.'
        });
    }
    const liveAgentsById = new Map(
        input.selection.boardRows.map((row) => [row.agentId, row])
    );
    const selectedLiveAgent = input.selection.agentId
        ? liveAgentsById.get(input.selection.agentId)
        : undefined;
    if (
        input.selection.agentId &&
        !selectedLiveAgent &&
        !analysis?.selectedAgent &&
        reportSelectionAuthoritative
    ) {
        selectionIssues.push({
            field: 'agentId',
            code: 'unavailable',
            value: input.selection.agentId,
            message: 'The requested Fleet agent is not present in live or accepted historical evidence.'
        });
    }

    return {
        status: workspaceStatus(input.query, evidence),
        collection: evidence.collection,
        reports: {
            items: reports,
            sourceCount,
            acceptedCount: reports.length,
            quarantinedCount: sourceCount - reports.length
        },
        validationIssues: refusal?.issues ?? [],
        omittedValidationIssueCount: refusal?.omittedIssueCount ?? 0,
        analysisCollection,
        analysis,
        selectedReport,
        selectedRegionRows,
        selectedLiveAgent,
        selectionIssues
    };
}

function toFleetWorkspaceAcceptedEvidence(evidence: FleetWorkspaceReportEvidence): FleetWorkspaceAcceptedEvidence {
    if (evidence.collection === 'absent') {
        return { reports: [], analysisCollection: undefined, refusal: undefined, completeCollection: false };
    }
    return {
        reports: evidence.reports,
        analysisCollection: evidence.analysisCollection,
        refusal: evidence.decoded.left,
        completeCollection: evidence.decoded.right !== undefined
    };
}

function workspaceStatus(
    query: ControlQuerySnapshot<ControlServerSnapshot>,
    evidence: FleetWorkspaceReportEvidence
): FleetWorkspaceStatus {
    if (query.status === 'connecting') {
        return 'connecting';
    }
    if (query.status === 'offline') {
        return 'offline';
    }
    if (query.status === 'stale') {
        return 'stale';
    }
    if (evidence.collection === 'absent') {
        return 'partial';
    }
    if (evidence.decoded.left !== undefined) {
        return 'schema-error';
    }
    if (query.status === 'partial') {
        return 'partial';
    }
    if (evidence.reports.length === 0) {
        return 'empty';
    }
    return 'live';
}

function selectReport(
    state: RecipeConsoleUrlState,
    reports: readonly ControlFleetRunReport[],
    reportsById: ReadonlyMap<string, ControlFleetRunReport>,
    issues: FleetWorkspaceSelectionIssue[],
    authoritative: boolean
): ControlFleetRunReport | undefined {
    if (!state.distributedRunId) {
        if (state.controlRunId) {
            const matches = reports.filter(
                (report) => report.controlRunId === state.controlRunId
            );
            if (matches.length === 1) {
                return matches[0];
            }
            if (authoritative) {
                issues.push({
                    field: 'controlRunId',
                    code: matches.length === 0 ? 'unavailable' : 'ambiguous',
                    value: state.controlRunId,
                    message: matches.length === 0
                        ? 'The requested control run is not present in the accepted Fleet reports.'
                        : `The requested control run matches ${matches.length} accepted Fleet reports; select an exact distributed run.`
                });
            }
            return undefined;
        }
        return reports[0];
    }
    const report = reportsById.get(state.distributedRunId);
    if (!report) {
        if (authoritative) {
            issues.push({
                field: 'distributedRunId',
                code: 'unavailable',
                value: state.distributedRunId,
                message: 'The requested Fleet report is not present in the accepted reports.'
            });
        }
        return undefined;
    }
    if (state.controlRunId && report.controlRunId !== state.controlRunId) {
        if (authoritative) {
            issues.push({
                field: 'controlRunId',
                code: 'incompatible',
                value: state.controlRunId,
                message: 'The requested Fleet report belongs to another control run.'
            });
        }
        return undefined;
    }
    return report;
}
