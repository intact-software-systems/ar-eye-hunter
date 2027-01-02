import type { RallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';
import type { RallarBlackBoxControlSnapshot } from '@shared-test/rallar-bb-test/control-client.ts';
import type {
    ControlDistributedRunArtifactBundle,
    ControlDistributedRunSnapshot,
    ControlRunSnapshot,
    ControlServerSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { RallarBlackBoxTestState } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import {
    getRallarBlackBoxCommandHistory,
    getRallarBlackBoxFailures,
    getRallarBlackBoxFirstFailure
} from '@shared-test/rallar-bb-test/test-state-accessors.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useMemo, useState } from 'react';
import { CONTROL_AGENT_BOARD_STALE_AFTER_MS } from '../../../control-agent-board-contract.ts';
import {
    computeControlAgentBoardRows,
    computeControlAgentBoardSummary
} from '../../../control-agent-board.ts';
import { resolveBlackBoxControlToken, type BlackBoxControlTokenSession } from '../../../control-operator-token.ts';
import {
    createDistributedRun,
    readDistributedRun,
    stageDistributedRun,
    startDistributedRun
} from '../../../control-run-manager/control-distributed-run-endpoints.ts';
import {
    toControlHttpBaseUrl
} from '../../../control-run-manager/control-endpoint-request.ts';
import type { ControlRequestFailure } from '../../../control-run-manager/control-request-failure.ts';
import {
    readControlRunSnapshot,
    readControlServerSnapshot
} from '../../../control-run-manager/control-run-endpoints.ts';
import {
    createDistributedRunManifest,
    defaultDistributedRecipeTargetIds,
    distributedRecipePreflight,
    distributedRecipeTargetRows
} from '../../../distributed-recipes.ts';
import {
    runnerDisabledReason,
    runnerFriendlyErrorMessage,
    runnerReadinessStatus,
    type RecipeLaunchState,
    type RunnerTurnProbeStatus
} from '../../../runner-readiness.ts';
import { rallarBlackBoxRuntimeStore } from '../../../runtime-store.ts';
import { json } from '../../shared/json-presentation.ts';
import { safeIdSegment } from '../../shared/safe-id-segment.ts';
import type { CommandCenterGlobalValues } from '../../shell/global-context-model.ts';
import { validateDistributedRecipeManifest } from '../distributed-recipes/distributed-manifest-validation.ts';
import type { RunnerDistributedRunSelection } from '../runner-contracts.ts';
import { RUN_MANAGER_SNAPSHOT_BOUNDS } from '../shared/control-snapshot-bounds.ts';
import { useRunnerControlCredentialPolicy, useRunnerControlEndpointRequest } from '../shared/runner-control-access.tsx';
import { toRunnerFriendlyControlFailureMessage } from '../shared/to-runner-friendly-control-failure-message.ts';
import { useLatestRequestGuard } from '../shared/use-latest-request-guard.ts';
import { createRunnerAgentLaunchActions } from './runner-agent-launch-actions.ts';
import { runnerApiEndpointUrl, runnerApiProbeUrl } from './runner-endpoints.ts';
import { runnerLaunchStateFromRunState, type RunnerServiceProbe } from './runner-launch-presentation.ts';
import { useRunnerAgentLaunchState } from './use-runner-agent-launch-state.ts';
import { useRunnerRecipeCatalog } from './use-runner-recipe-catalog.ts';

export type UseRunnerRecipesControllerInput = Readonly<{
    state: RallarBlackBoxTestState;
    bootstrap: RallarBlackBoxBootstrapConfig;
    control: RallarBlackBoxControlSnapshot;
    authSession?: AuthSession;
    globalValues: CommandCenterGlobalValues;
    busy: boolean;
    runState: string;
    lastError?: string;
    onDistributedRunStarted(selection: RunnerDistributedRunSelection): void;
}>;

export function useRunnerRecipesController({
    state,
    bootstrap,
    control,
    authSession,
    globalValues,
    busy,
    runState,
    lastError,
    onDistributedRunStarted
}: UseRunnerRecipesControllerInput) {
    const credentialPolicy = useRunnerControlCredentialPolicy();
    const toControlEndpointRequest = useRunnerControlEndpointRequest();
    const [controlBaseUrl, setControlBaseUrl] = useState(() =>
        toControlHttpBaseUrl(control.url ?? bootstrap.controlUrl)
    );
    const [controlToken, setControlToken] = useState(
        bootstrap.controlToken ?? ''
    );
    const controlEndpoint = toControlEndpointRequest({
        baseUrl: controlBaseUrl,
        token: controlToken
    });
    const [brokeredControlToken, setBrokeredControlToken] = useState<BlackBoxControlTokenSession | undefined>();
    const [brokeredControlTokenError, setBrokeredControlTokenError] = useState<string | undefined>();
    const [controlRunId, setControlRunId] = useState(
        control.runId ?? bootstrap.runId ?? ''
    );
    const {
        agentRunId,
        setAgentRunId,
        getOperatorRunId,
        claimAgentRunId,
        typeAgentRunId,
        releaseUntypedAgentRunId,
        agentPrefix,
        setAgentPrefix,
        agentCount,
        setAgentCount,
        agentLaunchSuffix,
        setAgentLaunchSuffix,
        agentRestoreSession,
        setAgentRestoreSession,
        agentLaunchMessage,
        setAgentLaunchMessage,
        agentControlWsUrl,
        agentIds
    } = useRunnerAgentLaunchState({
        control,
        bootstrap,
        authSession,
        controlBaseUrl
    });
    const [apiProbe, setApiProbe] = useState<RunnerServiceProbe>({
        status: 'checking',
        detail: 'Checking API'
    });
    const [controlProbe, setControlProbe] = useState<RunnerServiceProbe>({
        status: 'checking',
        detail: 'Checking control server'
    });
    const [turnProbe, setTurnProbe] = useState<
        Readonly<{
            status: RunnerTurnProbeStatus;
            detail?: string;
        }> | undefined
    >();
    const [controlRun, setControlRun] = useState<ControlRunSnapshot | undefined>();
    const [controlSnapshot, setControlSnapshot] = useState<ControlServerSnapshot | undefined>();
    const [distributedRun, setDistributedRun] = useState<ControlDistributedRunSnapshot | undefined>();
    const [artifactBundle, setArtifactBundle] = useState<ControlDistributedRunArtifactBundle | undefined>();
    const {
        query,
        setQuery,
        profile,
        setProfile,
        sourceFilter,
        setSourceFilter,
        selectedRecipeId,
        setSelectedRecipeId,
        showEditor,
        setShowEditor,
        groupRef,
        catalog,
        profileOptions,
        filteredRecipes,
        selectedRecipe,
        recipePreflight
    } = useRunnerRecipeCatalog({ globalValues });
    const [busyAction, setBusyAction] = useState<string | undefined>();
    const [launchState, setLaunchState] = useState<RecipeLaunchState>('idle');
    const [launchMessage, setLaunchMessage] = useState(
        'Choose a recipe and run it from this page.'
    );
    const [launchError, setLaunchError] = useState<string | undefined>();
    const readinessRequests = useLatestRequestGuard();
    const targetRows = useMemo(
        () =>
            distributedRecipeTargetRows({
                run: controlRun,
                group: groupRef,
                requiredCommandKinds: recipePreflight?.commandKinds ?? [],
                requiredRecipes: selectedRecipe?.recipe ? [selectedRecipe.recipe] : [],
                nowEpochMs: Date.now(),
                staleAfterMs: CONTROL_AGENT_BOARD_STALE_AFTER_MS
            }),
        [controlRun, groupRef, recipePreflight, selectedRecipe?.recipe]
    );
    const recipeAgentRows = useMemo(
        () =>
            computeControlAgentBoardRows({
                run: controlRun,
                group: groupRef,
                requiredCommandKinds: recipePreflight?.commandKinds ?? [],
                requiredRecipes: selectedRecipe?.recipe ? [selectedRecipe.recipe] : [],
                distributedRuns: [
                    ...(controlSnapshot?.distributedRuns ?? []),
                    ...(distributedRun ? [distributedRun] : [])
                ],
                selectedDistributedRun: undefined,
                monitorAgentProgress: [],
                nowEpochMs: Date.now(),
                staleAfterMs: CONTROL_AGENT_BOARD_STALE_AFTER_MS
            }),
        [
            controlRun,
            controlSnapshot?.distributedRuns,
            distributedRun,
            groupRef,
            recipePreflight,
            selectedRecipe?.recipe
        ]
    );
    const recipeAgentSummary = useMemo(
        () => computeControlAgentBoardSummary(recipeAgentRows),
        [recipeAgentRows]
    );
    const targetableRows = targetRows.filter((row) => row.targetable);
    const connectedAgentCount = controlRun?.agents.filter((agent) => agent.connected).length ?? 0;
    const recipePrerequisiteIssues = selectedRecipe?.recipe
        ? recipePreflight?.errors ?? []
        : ['Recipe JSON is not bundled for browser execution yet. Use Copy command.'];
    const selectedRecipeNeedsLiveRuntime = bootstrap.providerMode === 'browser-rallar';
    const readiness = runnerReadinessStatus({
        apiStatus: apiProbe.status,
        apiRequired: selectedRecipeNeedsLiveRuntime,
        authenticated: bootstrap.providerMode !== 'browser-rallar' || Boolean(authSession),
        authRequired: selectedRecipeNeedsLiveRuntime,
        groupId: globalValues.roomId,
        controlStatus: controlProbe.status,
        controlRunId,
        connectedAgentCount,
        targetableAgentCount: targetableRows.length,
        turnStatus: turnProbe?.status,
        turnDetail: turnProbe?.detail,
        recipePrerequisiteIssues
    });
    const localDisabledReason = selectedRecipe?.recipe === undefined
        ? recipePrerequisiteIssues[0]
        : runnerDisabledReason(readiness, 'local-browser');
    const distributedDisabledReason = selectedRecipe?.distributedItem === undefined
        ? 'This shared-test catalog entry is CLI-only from the SPA. Use Copy command or Advanced artifact import.'
        : runnerDisabledReason(readiness, 'connected-agents');
    const localRunning = busy || launchState === 'preparing' || launchState === 'running';
    const history = getRallarBlackBoxCommandHistory(state);
    const failures = getRallarBlackBoxFailures(state);
    const firstFailure = getRallarBlackBoxFirstFailure(state) ?? failures[0];
    const latestResult = history.at(-1);

    useEffect(() => {
        if (!selectedRecipeId && catalog[0]) {
            setSelectedRecipeId(catalog[0].id);
        }
    }, [catalog, selectedRecipeId]);

    useEffect(() => {
        if (!authSession || agentPrefix !== 'agent-agent') {
            return;
        }
        setAgentPrefix(`${safeIdSegment(authSession.username)}-agent`);
    }, [agentPrefix, authSession]);

    useEffect(() => {
        setBrokeredControlToken(undefined);
        setBrokeredControlTokenError(undefined);
    }, [authSession?.clientId, authSession?.sessionId]);

    const resolveDistributedControlToken = async (): Promise<string> => {
        try {
            if (!controlToken.trim() && !credentialPolicy.allowBrokeredToken) {
                throw new Error(credentialPolicy.blockedMessage);
            }
            const resolved = await resolveBlackBoxControlToken({
                manualToken: controlToken,
                brokeredToken: brokeredControlToken,
                apiBaseUrl: globalValues.apiBaseUrl,
                authSession
            });
            if (resolved.source === 'brokered') {
                setBrokeredControlToken(resolved.session);
            }
            setBrokeredControlTokenError(undefined);
            return resolved.token;
        }
        catch (error) {
            const message = runnerFriendlyErrorMessage(toError(error).message);
            setBrokeredControlTokenError(message);
            throw error;
        }
    };

    /** The run to use among those the control server knows. A run that a person chose is never replaced by another one. */
    const resolveKnownRunId = (serverSnapshot: ControlServerSnapshot, operatorRunId: string | undefined): string => {
        const knownRunIds = new Set(serverSnapshot.runs.map((run) => run.runId));
        const candidates = operatorRunId === undefined
            ? [controlRunId, agentRunId, control.runId, bootstrap.runId, serverSnapshot.runs[0]?.runId]
            : [operatorRunId];
        return candidates.find((candidate) => candidate && knownRunIds.has(candidate)) ?? '';
    };

    const isAnotherRunChosen = (runId: string): boolean => (getOperatorRunId() ?? runId) !== runId;

    const refreshReadiness = async (): Promise<void> => {
        releaseUntypedAgentRunId();
        const request = readinessRequests.begin();
        setBusyAction('refresh-readiness');
        setApiProbe({ status: 'checking', detail: 'Checking API' });
        setControlProbe({
            status: 'checking',
            detail: 'Checking control server'
        });
        const shouldCheckTurn = bootstrap.providerMode === 'browser-rallar' &&
            Boolean(authSession?.accessToken);
        if (shouldCheckTurn) {
            setTurnProbe({ status: 'checking' });
        }
        else {
            setTurnProbe(undefined);
        }
        setLaunchError(undefined);
        const apiPromise = fetch(
            runnerApiProbeUrl(globalValues.apiBaseUrl),
            {
                method: 'GET',
                headers: authSession?.accessToken
                    ? { Authorization: `Bearer ${authSession.accessToken}` }
                    : undefined
            }
        )
            .then((response) => {
                if (!request.isCurrent()) {
                    return;
                }
                setApiProbe({
                    status: response.status < 500 ? 'online' : 'offline',
                    detail: `HTTP ${response.status}`
                });
            })
            .catch((error) => {
                if (!request.isCurrent()) {
                    return;
                }
                setApiProbe({
                    status: 'offline',
                    detail: runnerFriendlyErrorMessage(toError(error).message)
                });
            });
        const turnPromise = shouldCheckTurn && authSession
            ? fetch(
                runnerApiEndpointUrl(globalValues.apiBaseUrl, '/api/webrtc/ice'),
                {
                    method: 'GET',
                    headers: {
                        Authorization: `Bearer ${authSession.accessToken}`,
                        'x-client-id': authSession.clientId
                    }
                }
            )
                .then(async (response) => {
                    if (!request.isCurrent()) {
                        return;
                    }
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status}`);
                    }
                    const payload: ApiJsonValue = await response.json();
                    if (!request.isCurrent()) {
                        return;
                    }
                    const iceServerCount = isApiJsonObject(payload) && Array.isArray(payload.iceServers)
                        ? payload.iceServers.length
                        : 0;
                    setTurnProbe({
                        status: iceServerCount > 0 ? 'ready' : 'empty',
                        detail: iceServerCount > 0
                            ? `${iceServerCount} ICE server${iceServerCount === 1 ? '' : 's'} returned`
                            : undefined
                    });
                })
                .catch((error) => {
                    if (!request.isCurrent()) {
                        return;
                    }
                    setTurnProbe({
                        status: 'error',
                        detail: runnerFriendlyErrorMessage(toError(error).message)
                    });
                })
            : Promise.resolve();
        const controlPromise = readControlServerSnapshot({
            ...controlEndpoint,
            bounds: RUN_MANAGER_SNAPSHOT_BOUNDS
        })
            .then(async (snapshotOutcome) => {
                if (!request.isCurrent()) {
                    return;
                }
                const serverSnapshot = snapshotOutcome.right;
                if (serverSnapshot === undefined) {
                    setControlSnapshot(undefined);
                    setControlRun(undefined);
                    setControlProbe({
                        status: 'offline',
                        detail: toRunnerFriendlyControlFailureMessage(snapshotOutcome.left)
                    });
                    return;
                }
                setControlSnapshot(serverSnapshot);
                setControlProbe({
                    status: 'online',
                    detail: `${serverSnapshot.runs.length} run(s)`
                });
                const operatorRunId = getOperatorRunId();
                const knownPreferredRunId = resolveKnownRunId(serverSnapshot, operatorRunId);
                setControlRunId(knownPreferredRunId || (operatorRunId ?? agentRunId));
                if (knownPreferredRunId) {
                    if (operatorRunId === undefined) {
                        setAgentRunId(knownPreferredRunId);
                    }
                    const controlRunOutcome = await readControlRunSnapshot({
                        ...controlEndpoint,
                        runId: knownPreferredRunId,
                        bounds: RUN_MANAGER_SNAPSHOT_BOUNDS
                    });
                    if (!request.isCurrent() || isAnotherRunChosen(knownPreferredRunId)) {
                        return;
                    }
                    const nextControlRun = controlRunOutcome.right;
                    if (nextControlRun === undefined) {
                        setControlSnapshot(undefined);
                        setControlRun(undefined);
                        setControlProbe({
                            status: 'offline',
                            detail: toRunnerFriendlyControlFailureMessage(controlRunOutcome.left)
                        });
                        return;
                    }
                    setControlRun(nextControlRun);
                }
                else {
                    setControlRun(undefined);
                }
            })
            .catch((error) => {
                if (!request.isCurrent()) {
                    return;
                }
                setControlSnapshot(undefined);
                setControlRun(undefined);
                setControlProbe({
                    status: 'offline',
                    detail: runnerFriendlyErrorMessage(toError(error).message)
                });
            });

        await Promise.allSettled([apiPromise, controlPromise, turnPromise]);
        if (request.isCurrent()) {
            setBusyAction(undefined);
        }
    };

    useEffect(() => {
        void refreshReadiness();
        // The initial readiness probe intentionally uses the first rendered form values.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const copyText = async (text: string, message: string): Promise<void> => {
        await navigator.clipboard?.writeText(text);
        setLaunchMessage(message);
    };
    const { copyAgentLinks, openAgentTabs } = createRunnerAgentLaunchActions({
        agentRestoreSession,
        providerMode: bootstrap.providerMode,
        authSession,
        apiBaseUrl: globalValues.apiBaseUrl,
        agentIds,
        agentControlWsUrl,
        agentRunId,
        groupId: globalValues.roomId,
        applicationId: globalValues.applicationId,
        workspaceId: globalValues.workspaceId,
        controlEndpoint,
        copyText,
        setBusyAction,
        setAgentLaunchMessage,
        setAgentLaunchSuffix,
        setControlRunId
    });

    const runLocalRecipe = async (): Promise<void> => {
        if (!selectedRecipe?.recipe) {
            setLaunchError(recipePrerequisiteIssues[0]);
            return;
        }
        setBusyAction('local-run');
        setLaunchState('preparing');
        setLaunchError(undefined);
        setLaunchMessage(`Loading ${selectedRecipe.title}.`);
        try {
            const loaded = await rallarBlackBoxRuntimeStore.loadRecipeFromJson(
                json(selectedRecipe.recipe),
                selectedRecipe.id
            );
            if (loaded.left !== undefined) {
                setLaunchState('failed');
                setLaunchError(runnerFriendlyErrorMessage(loaded.left));
                setLaunchMessage('Local recipe failed.');
                return;
            }
            setLaunchState('running');
            setLaunchMessage(`Running ${selectedRecipe.title} in this browser.`);
            await rallarBlackBoxRuntimeStore.runLoadedRecipe();
            const snapshot = rallarBlackBoxRuntimeStore.getSnapshot();
            const nextLaunchState = runnerLaunchStateFromRunState(
                snapshot.runState
            );
            setLaunchState(nextLaunchState);
            setLaunchMessage(
                snapshot.lastError
                    ? runnerFriendlyErrorMessage(snapshot.lastError)
                    : snapshot.lastAction ??
                        `${selectedRecipe.title} finished.`
            );
            setLaunchError(
                snapshot.lastError
                    ? runnerFriendlyErrorMessage(snapshot.lastError)
                    : undefined
            );
        }
        catch (error) {
            setLaunchState('failed');
            setLaunchError(runnerFriendlyErrorMessage(toError(error).message));
            setLaunchMessage('Local recipe failed.');
        }
        finally {
            setBusyAction(undefined);
        }
    };

    const reportDistributedLaunchFailure = (
        failure: ControlRequestFailure | undefined
    ): void => {
        setLaunchState('failed');
        setLaunchError(toRunnerFriendlyControlFailureMessage(failure));
        setLaunchMessage('Distributed recipe failed to start.');
    };

    const runDistributedRecipe = async (): Promise<void> => {
        if (!selectedRecipe?.distributedItem) {
            setLaunchError(distributedDisabledReason);
            return;
        }
        const operatorRunId = getOperatorRunId();
        setBusyAction('distributed-run');
        setLaunchState('preparing');
        setLaunchError(undefined);
        setArtifactBundle(undefined);
        try {
            const snapshotOutcome = await readControlServerSnapshot({
                ...controlEndpoint,
                bounds: RUN_MANAGER_SNAPSHOT_BOUNDS
            });
            const serverSnapshot = snapshotOutcome.right;
            if (serverSnapshot === undefined) {
                reportDistributedLaunchFailure(snapshotOutcome.left);
                return;
            }
            setControlSnapshot(serverSnapshot);
            const nextRunId = resolveKnownRunId(serverSnapshot, operatorRunId);
            if (!nextRunId) {
                throw new Error('Control run missing.');
            }
            const controlRunOutcome = await readControlRunSnapshot({
                ...controlEndpoint,
                runId: nextRunId,
                bounds: RUN_MANAGER_SNAPSHOT_BOUNDS
            });
            const latestControlRun = controlRunOutcome.right;
            if (latestControlRun === undefined) {
                reportDistributedLaunchFailure(controlRunOutcome.left);
                return;
            }
            if (!isAnotherRunChosen(nextRunId)) {
                setControlRunId(nextRunId);
                setControlRun(latestControlRun);
            }
            const preflight = distributedRecipePreflight(
                selectedRecipe.distributedItem.recipe
            );
            if (preflight.errors.length > 0) {
                throw new Error(preflight.errors[0]);
            }
            const resolvedRows = distributedRecipeTargetRows({
                run: latestControlRun,
                group: groupRef,
                requiredCommandKinds: preflight.commandKinds,
                requiredRecipes: [selectedRecipe.distributedItem.recipe]
            });
            const agentIds = defaultDistributedRecipeTargetIds(resolvedRows);
            if (agentIds.length === 0) {
                throw new Error('No agents connected for this group.');
            }
            const distributedRunId = `dist-${safeIdSegment(groupRef.groupId || 'group')}-${Date.now()}`;
            const manifest = createDistributedRunManifest({
                distributedRunId,
                controlRunId: nextRunId,
                displayName: selectedRecipe.title,
                group: groupRef,
                recipes: [selectedRecipe.distributedItem],
                targetAgentIds: agentIds,
                targetPolicyMode: 'selected-agents',
                rolePattern: 'all-agents',
                ackTimeoutMs: 15_000,
                barrier: { enabled: false },
                startMode: 'manual',
                expectedParticipantCount: agentIds.length,
                groupAssertions: [],
                createdBy: 'rallar-black-box-spa'
            });
            const manifestError = validateDistributedRecipeManifest(manifest);
            if (manifestError) {
                throw new Error(manifestError);
            }

            const distributedControlToken = await resolveDistributedControlToken();
            const distributedControlEndpoint = toControlEndpointRequest({
                baseUrl: controlBaseUrl,
                token: distributedControlToken
            });
            setLaunchMessage(
                `Creating ${distributedRunId} for ${agentIds.length} agent(s).`
            );
            const createdOutcome = await createDistributedRun({
                ...distributedControlEndpoint,
                manifest
            });
            const created = createdOutcome.right;
            if (created === undefined) {
                reportDistributedLaunchFailure(createdOutcome.left);
                return;
            }
            setLaunchMessage(`Staging ${created.distributedRunId}.`);
            const stagedOutcome = await stageDistributedRun({
                ...distributedControlEndpoint,
                distributedRunId: created.distributedRunId
            });
            const staged = stagedOutcome.right;
            if (staged === undefined) {
                reportDistributedLaunchFailure(stagedOutcome.left);
                return;
            }
            setLaunchMessage(`Starting ${staged.distributedRunId}.`);
            const startedOutcome = await startDistributedRun({
                ...distributedControlEndpoint,
                distributedRunId: staged.distributedRunId
            });
            const started = startedOutcome.right;
            if (started === undefined) {
                reportDistributedLaunchFailure(startedOutcome.left);
                return;
            }
            setDistributedRun(started);
            setLaunchState(
                started.state === 'passed'
                    ? started.rollup.ok
                        ? 'passed'
                        : 'failed'
                    : 'running'
            );
            setLaunchMessage(
                `Started ${started.distributedRunId}. Watch progress in Runs or Event Stream; artifact export is available after agents report.`
            );
            onDistributedRunStarted({
                distributedRunId: started.distributedRunId,
                controlRunId: nextRunId,
                controlBaseUrl,
                controlToken
            });
            void readDistributedRun({
                ...controlEndpoint,
                distributedRunId: started.distributedRunId
            })
                .then((outcome) => {
                    const nextDistributedRun = outcome.right;
                    if (nextDistributedRun !== undefined) {
                        setDistributedRun(nextDistributedRun);
                    }
                })
                .catch(() => undefined);
        }
        catch (error) {
            setLaunchState('failed');
            setLaunchError(runnerFriendlyErrorMessage(toError(error).message));
            setLaunchMessage('Distributed recipe failed to start.');
        }
        finally {
            setBusyAction(undefined);
        }
    };

    return {
        selectedRecipe,
        launchState,
        busyAction,
        localDisabledReason,
        localRunning,
        distributedDisabledReason,
        runLocalRecipe,
        runDistributedRecipe,
        readiness,
        refreshReadiness,
        openAgentTabs,
        groupRef,
        recipeAgentRows,
        recipeAgentSummary,
        agentRunId,
        agentPrefix,
        agentCount,
        agentRestoreSession,
        agentControlWsUrl,
        controlRun,
        agentIds,
        agentLaunchMessage,
        claimAgentRunId,
        typeAgentRunId,
        setControlRunId,
        setControlRun,
        setAgentPrefix,
        setAgentCount,
        setAgentRestoreSession,
        copyAgentLinks,
        query,
        setQuery,
        profile,
        setProfile,
        profileOptions,
        sourceFilter,
        setSourceFilter,
        controlBaseUrl,
        setControlBaseUrl,
        controlToken,
        setControlToken,
        brokeredControlToken,
        brokeredControlTokenError,
        filteredRecipes,
        catalog,
        apiProbe,
        controlProbe,
        targetableRows,
        connectedAgentCount,
        setSelectedRecipeId,
        setShowEditor,
        controlRunId,
        recipePreflight,
        launchMessage,
        launchError,
        history,
        failures,
        latestResult,
        firstFailure,
        distributedRun,
        artifactBundle,
        showEditor,
        copyText,
        runState,
        lastError
    };
}

export type RunnerRecipesControllerModel = ReturnType<typeof useRunnerRecipesController>;
