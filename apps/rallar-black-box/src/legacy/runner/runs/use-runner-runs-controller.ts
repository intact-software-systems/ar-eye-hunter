import type { RallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';
import type { RallarBlackBoxControlSnapshot } from '@shared-test/rallar-bb-test/control-client.ts';
import type {
    ControlDistributedRunArtifactBundle,
    ControlDistributedRunSnapshot,
    ControlRunSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { DistributedRunAnalysis } from '@shared-test/rallar-bb-test/distributed-artifact-analysis.ts';
import { isDistributedRunTerminalState } from '@shared-test/rallar-bb-test/distributed/distributed-run-rollup.ts';
import type { RallarBlackBoxTestState } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import {
    getRallarBlackBoxCommandHistory,
    getRallarBlackBoxFailures,
    getRallarBlackBoxLatestStats
} from '@shared-test/rallar-bb-test/test-state-accessors.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { CONTROL_AGENT_BOARD_STALE_AFTER_MS } from '../../../control-agent-board-contract.ts';
import {
    computeControlAgentBoardRows,
    computeControlAgentBoardSummary
} from '../../../control-agent-board.ts';
import {
    readDistributedRun,
    readDistributedRunArtifactBundle,
    readDistributedRuns
} from '../../../control-run-manager/control-distributed-run-endpoints.ts';
import {
    toControlHttpBaseUrl,
    type ControlEndpointRequest
} from '../../../control-run-manager/control-endpoint-request.ts';
import { readControlRunSnapshot } from '../../../control-run-manager/control-run-endpoints.ts';
import {
    compareDistributedRuns,
    deriveDistributedRunAnalysisReport,
    deriveDistributedRunMonitor,
    deriveRunVerdictView
} from '../../../distributed-recipes.ts';
import {
    createSyntheticDistributedRunSeed,
    resolveDistributedRunSeedId,
    type DistributedRunSeedId,
    type SyntheticDistributedRunSeed
} from '../../../distributed-run-seeds.ts';
import {
    computeRtcDiagnostics,
    computeRtcPerformanceView,
    DEFAULT_RTC_PERFORMANCE_HISTOGRAM_BUCKET_COUNT
} from '../../../rtc-diagnostics.ts';
import { runnerFriendlyErrorMessage } from '../../../runner-readiness.ts';
import { json } from '../../shared/json-presentation.ts';
import type { RunnerDistributedRunSelection } from '../runner-contracts.ts';
import { DISTRIBUTED_ANALYSIS_SNAPSHOT_BOUNDS } from '../shared/control-snapshot-bounds.ts';
import { useRunnerControlEndpointRequest } from '../shared/runner-control-access.tsx';
import { toRunnerFriendlyControlFailureMessage } from '../shared/to-runner-friendly-control-failure-message.ts';
import { useLatestRequestGuard } from '../shared/use-latest-request-guard.ts';
import {
    distributedArtifactImportStatus,
    type DistributedArtifactImportStatus
} from './distributed-artifact-import.ts';
import { readDistributedRunSeedFromUrl, writeDistributedRunSeedToUrl } from './distributed-run-seed-url.ts';
import { readLegacyRunsUrlSelection } from './legacy-run-url-selection.ts';
import { readAvailableControlValue } from './read-available-control-value.ts';
import { readDistributedArtifactFiles } from './read-distributed-artifact-files.ts';

const RUNNER_DISTRIBUTED_POLL_MS = 1_000;

export type UseRunnerRunsControllerInput = Readonly<{
    state: RallarBlackBoxTestState;
    bootstrap: RallarBlackBoxBootstrapConfig;
    control: RallarBlackBoxControlSnapshot;
    preferredDistributedRun?: RunnerDistributedRunSelection;
}>;

export function useRunnerRunsController({
    state,
    bootstrap,
    control,
    preferredDistributedRun
}: UseRunnerRunsControllerInput) {
    const toControlEndpointRequest = useRunnerControlEndpointRequest();
    const history = getRallarBlackBoxCommandHistory(state);
    const failures = getRallarBlackBoxFailures(state);
    const latestStats = getRallarBlackBoxLatestStats(state);
    const recentHistory = [...history].reverse().slice(0, 12);
    const initialSyntheticSeed = useMemo<SyntheticDistributedRunSeed | undefined>(
        () => {
            const distributedRunSeed = readDistributedRunSeedFromUrl();
            return distributedRunSeed
                ? createSyntheticDistributedRunSeed(distributedRunSeed)
                : undefined;
        },
        []
    );
    const [controlBaseUrl, setControlBaseUrl] = useState(() =>
        preferredDistributedRun?.controlBaseUrl ??
            toControlHttpBaseUrl(control.url ?? bootstrap.controlUrl)
    );
    const [controlToken, setControlToken] = useState(
        preferredDistributedRun?.controlToken ?? bootstrap.controlToken ?? ''
    );
    const [controlRunId, setControlRunId] = useState(() =>
        initialSyntheticSeed?.controlRun.runId ??
            readLegacyRunsUrlSelection()?.controlRunId ??
            preferredDistributedRun?.controlRunId ?? control.runId ??
            bootstrap.runId ?? ''
    );
    const [distributedRuns, setDistributedRuns] = useState<readonly ControlDistributedRunSnapshot[]>(() =>
        initialSyntheticSeed ? [initialSyntheticSeed.distributedRun] : []
    );
    const [selectedDistributedRunId, setSelectedDistributedRunId] = useState(() =>
        initialSyntheticSeed?.distributedRun.distributedRunId ??
            readLegacyRunsUrlSelection()?.distributedRunId ??
            preferredDistributedRun?.distributedRunId ?? ''
    );
    const [selectedDistributedRun, setSelectedDistributedRun] = useState<ControlDistributedRunSnapshot | undefined>(
        initialSyntheticSeed?.distributedRun
    );
    const [distributedControlRun, setDistributedControlRun] = useState<ControlRunSnapshot | undefined>(
        initialSyntheticSeed?.controlRun
    );
    const [artifactBundle, setArtifactBundle] = useState<ControlDistributedRunArtifactBundle | undefined>(
        initialSyntheticSeed?.artifactBundle
    );
    const [importedArtifactAnalysis, setImportedArtifactAnalysis] = useState<DistributedRunAnalysis | undefined>();
    const [importedArtifactStatus, setImportedArtifactStatus] = useState<DistributedArtifactImportStatus | undefined>();
    const [selectedSyntheticSeedId, setSelectedSyntheticSeedId] = useState<DistributedRunSeedId | ''>(
        initialSyntheticSeed?.id ?? ''
    );
    const [activeSyntheticSeed, setActiveSyntheticSeed] = useState<SyntheticDistributedRunSeed | undefined>(
        initialSyntheticSeed
    );
    const [distributedBusy, setDistributedBusy] = useState<string | undefined>();
    const [distributedError, setDistributedError] = useState<string | undefined>();
    const [lastDistributedRefresh, setLastDistributedRefresh] = useState<number | undefined>(
        initialSyntheticSeed?.generatedAtEpochMs
    );
    const [compareLeftId, setCompareLeftId] = useState(
        initialSyntheticSeed?.distributedRun.distributedRunId ?? ''
    );
    const [compareRightId, setCompareRightId] = useState('');
    const distributedRefreshRequests = useLatestRequestGuard();
    const manualDistributedRefreshActive = useRef(false);
    const activeSyntheticSeedRef = useRef<SyntheticDistributedRunSeed | undefined>(
        initialSyntheticSeed
    );
    const selectedMonitor = useMemo(
        () =>
            selectedDistributedRun
                ? deriveDistributedRunMonitor({
                    distributedRun: selectedDistributedRun,
                    controlRun: distributedControlRun,
                    artifactBundle
                })
                : undefined,
        [artifactBundle, distributedControlRun, selectedDistributedRun]
    );
    const runParticipantRows = useMemo(
        () =>
            selectedDistributedRun
                ? computeControlAgentBoardRows({
                    run: distributedControlRun,
                    group: selectedDistributedRun.manifest.group,
                    agentIds: selectedDistributedRun.targetAgentIds,
                    distributedRuns,
                    selectedDistributedRun,
                    monitorAgentProgress: selectedMonitor?.agentProgress ?? [],
                    requiredCommandKinds: [],
                    requiredRecipes: [],
                    nowEpochMs: Date.now(),
                    staleAfterMs: CONTROL_AGENT_BOARD_STALE_AFTER_MS
                })
                : [],
        [
            distributedControlRun,
            distributedRuns,
            selectedDistributedRun,
            selectedMonitor?.agentProgress
        ]
    );
    const runParticipantSummary = useMemo(
        () => computeControlAgentBoardSummary(runParticipantRows),
        [runParticipantRows]
    );
    const analysisReport = useMemo(
        () =>
            selectedDistributedRun
                ? deriveDistributedRunAnalysisReport({
                    distributedRun: selectedDistributedRun,
                    controlRun: distributedControlRun,
                    artifactBundle,
                    snapshotBounds: DISTRIBUTED_ANALYSIS_SNAPSHOT_BOUNDS,
                    monitor: selectedMonitor
                })
                : undefined,
        [artifactBundle, distributedControlRun, selectedDistributedRun, selectedMonitor]
    );
    const runVerdict = useMemo(
        () =>
            deriveRunVerdictView({
                distributedRun: selectedDistributedRun,
                monitor: selectedMonitor,
                report: analysisReport,
                artifactBundle,
                refreshedAtEpochMs: lastDistributedRefresh
            }),
        [
            analysisReport,
            artifactBundle,
            lastDistributedRefresh,
            selectedDistributedRun,
            selectedMonitor
        ]
    );
    const rtcDiagnostics = useMemo(() => computeRtcDiagnostics(state, Date.now()), [state]);
    const rtcPerformance = useMemo(
        () =>
            computeRtcPerformanceView({
                diagnostics: rtcDiagnostics,
                state,
                distributedMonitor: selectedMonitor,
                histogramBucketCount: DEFAULT_RTC_PERFORMANCE_HISTOGRAM_BUCKET_COUNT
            }),
        [rtcDiagnostics, selectedMonitor, state]
    );
    const compareLeftRun = useMemo(
        () =>
            distributedRuns.find(
                (item) => item.distributedRunId === compareLeftId
            ),
        [compareLeftId, distributedRuns]
    );
    const compareRightRun = useMemo(
        () =>
            distributedRuns.find(
                (item) => item.distributedRunId === compareRightId
            ),
        [compareRightId, distributedRuns]
    );
    const compareSummary = useMemo(
        () =>
            compareLeftRun && compareRightRun
                ? compareDistributedRuns({
                    left: compareLeftRun,
                    right: compareRightRun,
                    leftControlRun: compareLeftRun.controlRunId === distributedControlRun?.runId
                        ? distributedControlRun
                        : undefined,
                    rightControlRun: compareRightRun.controlRunId === distributedControlRun?.runId
                        ? distributedControlRun
                        : undefined
                })
                : undefined,
        [compareLeftRun, compareRightRun, distributedControlRun]
    );

    const refreshDistributedAnalysis = async (
        override?: RunnerDistributedRunSelection,
        options: Readonly<{ loadArtifact?: boolean; quiet?: boolean; }> = {}
    ): Promise<void> => {
        if (activeSyntheticSeedRef.current && !override) {
            return;
        }
        if (options.quiet && manualDistributedRefreshActive.current) {
            return;
        }
        const request = distributedRefreshRequests.begin();
        const baseUrl = override?.controlBaseUrl ?? controlBaseUrl;
        const token = override?.controlToken ?? controlToken;
        const controlEndpoint = toControlEndpointRequest({ baseUrl, token });
        const preferredRunId = override?.distributedRunId ?? selectedDistributedRunId;
        if (!options.quiet) {
            manualDistributedRefreshActive.current = true;
            setDistributedBusy(options.loadArtifact ? 'artifact' : 'refresh');
        }
        setDistributedError(undefined);
        try {
            const runsOutcome = await readDistributedRuns(controlEndpoint);
            if (!request.isCurrent()) {
                return;
            }
            const fetchedRuns = runsOutcome.right;
            if (fetchedRuns === undefined) {
                setDistributedError(toRunnerFriendlyControlFailureMessage(runsOutcome.left));
                return;
            }
            const list = [...fetchedRuns].sort(
                (left, right) => right.updatedAtEpochMs - left.updatedAtEpochMs
            );
            const nextDistributedRun = await readPreferredDistributedRun({
                controlEndpoint,
                preferredRunId,
                list
            });
            if (!request.isCurrent()) {
                return;
            }
            const nextControlRunId = nextDistributedRun?.controlRunId ?? override?.controlRunId ??
                controlRunId;
            const nextControlRun = nextControlRunId
                ? await readAvailableControlValue(readControlRunSnapshot({
                    ...controlEndpoint,
                    runId: nextControlRunId,
                    bounds: DISTRIBUTED_ANALYSIS_SNAPSHOT_BOUNDS
                }))
                : undefined;
            if (!request.isCurrent()) {
                return;
            }
            const shouldLoadArtifact = Boolean(
                nextDistributedRun &&
                    (options.loadArtifact ||
                        isDistributedRunTerminalState(nextDistributedRun.state))
            );
            const nextArtifact = shouldLoadArtifact && nextDistributedRun
                ? await readAvailableControlValue(readDistributedRunArtifactBundle({
                    ...controlEndpoint,
                    distributedRunId: nextDistributedRun.distributedRunId
                }))
                : preferredRunId === selectedDistributedRunId
                ? artifactBundle
                : undefined;

            if (
                !request.isCurrent() ||
                (activeSyntheticSeedRef.current && !override)
            ) {
                return;
            }
            setControlBaseUrl(baseUrl);
            setControlToken(token ?? '');
            setDistributedRuns(list);
            setSelectedDistributedRun(nextDistributedRun);
            setSelectedDistributedRunId(nextDistributedRun?.distributedRunId ?? '');
            setControlRunId(nextControlRunId ?? '');
            setDistributedControlRun(nextControlRun);
            setArtifactBundle(nextArtifact);
            setImportedArtifactAnalysis(undefined);
            setImportedArtifactStatus(undefined);
            setLastDistributedRefresh(Date.now());
            setCompareLeftId((current) => current || nextDistributedRun?.distributedRunId || '');
            setCompareRightId((current) => {
                if (current) {
                    return current;
                }
                const otherRun = list.find(
                    (item) =>
                        item.distributedRunId !==
                            nextDistributedRun?.distributedRunId
                );
                return otherRun?.distributedRunId ?? '';
            });
        }
        catch (error) {
            if (request.isCurrent()) {
                setDistributedError(runnerFriendlyErrorMessage(toError(error).message));
            }
        }
        finally {
            if (request.isCurrent() && !options.quiet) {
                manualDistributedRefreshActive.current = false;
                setDistributedBusy(undefined);
            }
        }
    };

    const applySyntheticDistributedRunSeed = (
        seedId: DistributedRunSeedId
    ): void => {
        const seed = createSyntheticDistributedRunSeed(seedId);
        activeSyntheticSeedRef.current = seed;
        setActiveSyntheticSeed(seed);
        setSelectedSyntheticSeedId(seed.id);
        setDistributedBusy(undefined);
        setDistributedError(undefined);
        setImportedArtifactAnalysis(undefined);
        setImportedArtifactStatus(undefined);
        setDistributedRuns([seed.distributedRun]);
        setSelectedDistributedRun(seed.distributedRun);
        setSelectedDistributedRunId(seed.distributedRun.distributedRunId);
        setControlRunId(seed.controlRun.runId);
        setDistributedControlRun(seed.controlRun);
        setArtifactBundle(seed.artifactBundle);
        setLastDistributedRefresh(seed.generatedAtEpochMs);
        setCompareLeftId(seed.distributedRun.distributedRunId);
        setCompareRightId('');
        writeDistributedRunSeedToUrl(seed.id);
    };

    const clearSyntheticDistributedRunSeed = (): void => {
        activeSyntheticSeedRef.current = undefined;
        setActiveSyntheticSeed(undefined);
        setSelectedSyntheticSeedId('');
        setDistributedRuns([]);
        setSelectedDistributedRun(undefined);
        setSelectedDistributedRunId('');
        setDistributedControlRun(undefined);
        setArtifactBundle(undefined);
        setLastDistributedRefresh(undefined);
        setCompareLeftId('');
        setCompareRightId('');
        setDistributedError(undefined);
        setImportedArtifactAnalysis(undefined);
        setImportedArtifactStatus(undefined);
        writeDistributedRunSeedToUrl(undefined);
    };

    const selectSyntheticDistributedRunSeed = (value: string): void => {
        const seedId = resolveDistributedRunSeedId(value);
        if (seedId) {
            applySyntheticDistributedRunSeed(seedId);
            return;
        }
        clearSyntheticDistributedRunSeed();
    };

    const loadDistributedArtifact = async (): Promise<void> => {
        if (activeSyntheticSeed) {
            setArtifactBundle(activeSyntheticSeed.artifactBundle);
            return;
        }
        await refreshDistributedAnalysis(undefined, {
            loadArtifact: true
        });
    };

    const onDistributedArtifactFilesChange = async (
        event: ChangeEvent<HTMLInputElement>
    ): Promise<void> => {
        const fileInput = event.currentTarget;
        const selectedFiles = Array.from(fileInput.files ?? []);
        if (selectedFiles.length === 0) {
            return;
        }
        setDistributedBusy('artifact import');
        setDistributedError(undefined);
        try {
            const generatedAtEpochMs = Date.now();
            const read = await readDistributedArtifactFiles(
                selectedFiles,
                generatedAtEpochMs
            );
            read.fold(
                (rejection) => setDistributedError(rejection.message),
                ({ artifactFiles, analysis, snapshots, artifactBundle }) => {
                    activeSyntheticSeedRef.current = undefined;
                    setActiveSyntheticSeed(undefined);
                    setSelectedSyntheticSeedId('');
                    setImportedArtifactAnalysis(analysis);
                    setImportedArtifactStatus(distributedArtifactImportStatus(
                        artifactFiles,
                        analysis.parseWarnings.length
                    ));
                    setDistributedRuns((current) => [
                        snapshots.distributedRun,
                        ...current.filter((item) => item.distributedRunId !== snapshots.distributedRun.distributedRunId)
                    ]);
                    setSelectedDistributedRun(snapshots.distributedRun);
                    setSelectedDistributedRunId(snapshots.distributedRun.distributedRunId);
                    setControlRunId(snapshots.controlRun.runId);
                    setDistributedControlRun(snapshots.controlRun);
                    setArtifactBundle(artifactBundle ?? snapshots.artifactBundle);
                    setLastDistributedRefresh(generatedAtEpochMs);
                    setCompareLeftId(snapshots.distributedRun.distributedRunId);
                    setCompareRightId('');
                    writeDistributedRunSeedToUrl(undefined);
                }
            );
        }
        catch (error) {
            setDistributedError(runnerFriendlyErrorMessage(toError(error).message));
        }
        finally {
            setDistributedBusy(undefined);
            fileInput.value = '';
        }
    };

    useEffect(() => {
        if (!preferredDistributedRun) {
            return;
        }
        activeSyntheticSeedRef.current = undefined;
        setActiveSyntheticSeed(undefined);
        setSelectedSyntheticSeedId('');
        writeDistributedRunSeedToUrl(undefined);
        setArtifactBundle(undefined);
        setControlBaseUrl(preferredDistributedRun.controlBaseUrl);
        setControlToken(preferredDistributedRun.controlToken ?? '');
        setControlRunId(preferredDistributedRun.controlRunId);
        setSelectedDistributedRunId(preferredDistributedRun.distributedRunId);
        void refreshDistributedAnalysis(preferredDistributedRun);
        // The preferred run object is the handoff from Recipes into Runs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        preferredDistributedRun?.controlBaseUrl,
        preferredDistributedRun?.controlRunId,
        preferredDistributedRun?.controlToken,
        preferredDistributedRun?.distributedRunId
    ]);

    useEffect(() => {
        if (
            preferredDistributedRun ||
            activeSyntheticSeedRef.current
        ) {
            return;
        }
        void refreshDistributedAnalysis(undefined, { quiet: true });
        // Initial distributed analysis uses first rendered control values.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (
            activeSyntheticSeed ||
            !selectedDistributedRun ||
            isDistributedRunTerminalState(selectedDistributedRun.state)
        ) {
            return;
        }
        const timer = window.setInterval(() => {
            void refreshDistributedAnalysis(undefined, { quiet: true });
        }, RUNNER_DISTRIBUTED_POLL_MS);
        return () => window.clearInterval(timer);
        // Poll the selected run while it is non-terminal.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        controlBaseUrl,
        controlToken,
        toControlEndpointRequest,
        selectedDistributedRun?.distributedRunId,
        selectedDistributedRun?.state
    ]);

    useEffect(() => {
        if (
            activeSyntheticSeed ||
            !selectedDistributedRun ||
            !isDistributedRunTerminalState(selectedDistributedRun.state) ||
            artifactBundle
        ) {
            return;
        }
        void refreshDistributedAnalysis(undefined, {
            loadArtifact: true,
            quiet: true
        });
        // Terminal runs should pull artifacts automatically.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        artifactBundle,
        selectedDistributedRun?.distributedRunId,
        selectedDistributedRun?.state
    ]);

    const selectDistributedRun = (distributedRunId: string): void => {
        setSelectedDistributedRunId(distributedRunId);
        setArtifactBundle(undefined);
        setImportedArtifactAnalysis(undefined);
        setImportedArtifactStatus(undefined);
        const selected = distributedRuns.find(
            (item) => item.distributedRunId === distributedRunId
        );
        void refreshDistributedAnalysis({
            distributedRunId,
            controlRunId: selected?.controlRunId ?? controlRunId,
            controlBaseUrl,
            controlToken
        });
    };

    const copyDistributedArtifact = async (): Promise<void> => {
        if (!artifactBundle) {
            return;
        }
        await navigator.clipboard?.writeText(json(artifactBundle.files));
    };

    return {
        runLabel: control.runId ?? bootstrap.runId ?? 'local',
        runVerdict,
        rtcPerformance,
        selectedDistributedRun,
        distributedBusy,
        activeSyntheticSeed,
        selectedSyntheticSeedId,
        selectSyntheticDistributedRunSeed,
        controlBaseUrl,
        setControlBaseUrl,
        controlToken,
        setControlToken,
        selectedDistributedRunId,
        selectDistributedRun,
        distributedRuns,
        refreshDistributedAnalysis,
        artifactBundle,
        loadDistributedArtifact,
        copyDistributedArtifact,
        onDistributedArtifactFilesChange,
        clearSyntheticDistributedRunSeed,
        lastDistributedRefresh,
        controlRunId,
        distributedError,
        runParticipantRows,
        runParticipantSummary,
        analysisReport,
        importedArtifactAnalysis,
        importedArtifactStatus,
        selectedMonitor,
        compareLeftId,
        compareRightId,
        compareSummary,
        setCompareLeftId,
        setCompareRightId,
        history,
        failures,
        latestStats,
        recentHistory
    };
}

export type RunnerRunsControllerModel = ReturnType<typeof useRunnerRunsController>;

/**
 * The distributed run the operator asked for, read fresh from the control server. A failed read
 * falls back to the copy the list already carries; with no preferred id the newest run is shown.
 */
async function readPreferredDistributedRun(
    input: Readonly<{
        controlEndpoint: ControlEndpointRequest;
        preferredRunId: string;
        list: readonly ControlDistributedRunSnapshot[];
    }>
): Promise<ControlDistributedRunSnapshot | undefined> {
    if (!input.preferredRunId) {
        return input.list[0];
    }
    const preferred = await readAvailableControlValue(readDistributedRun({
        ...input.controlEndpoint,
        distributedRunId: input.preferredRunId
    }));
    return preferred ??
        input.list.find((item) => item.distributedRunId === input.preferredRunId);
}
