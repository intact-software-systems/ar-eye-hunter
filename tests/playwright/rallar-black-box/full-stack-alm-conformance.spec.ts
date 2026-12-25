import {
    expect,
    test as base,
    type APIRequestContext,
    type Frame,
    type TestInfo
} from '@playwright/test';
import { randomInt } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import path from 'node:path';

import type { ControlRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import { decodeApiConfigResponse } from '@shared-web/browser/connection/decode-api-config-response.ts';

import { toFullStackApiListenBaseUrl } from '../../../apps/rallar-black-box/playwright-full-stack-api-listen-address.ts';
import { readFullStackApiServerMode } from '../../../apps/rallar-black-box/playwright-full-stack-api-server.ts';
import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    ALM_CONFORMANCE_FOUR_ROLE_ROLES,
    ALM_CONFORMANCE_ROLES,
    ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
    ALM_CONFORMANCE_THREE_AGENT_ROLES,
    type AlmConformanceRole
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import {
    ALM_CONFORMANCE_LANE_FAMILIES,
    type AlmConformanceLaneFamily,
    type CreateAlmConformanceRecipesInput
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toAlmReloadCheckpoints } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import { ALM_CARRIER_MATRIX } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts';
import { validateAlmCarrierMatrixPlan } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/validate-alm-carrier-matrix-plan.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import {
    assessAlmConformanceIdentity,
    hasAlmIdentityEvidence,
    type AlmConformanceIdentityParticipant
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import { assessAlmLayoutHeld } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-layout-held.ts';
import {
    assessAlmUnconfirmedReceiptRole,
    toAlmUnconfirmedReceiptRole
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-unconfirmed-receipt-role.ts';
import { AlmLaneNetworkRelays } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import { validateAlmLaneNetworkRelayTraffic } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import {
    ALM_LANE_RESULT_DIRECTORY_NAME,
    toAlmLaneFamilyResultFileName,
    toAlmLanePlanFileName,
    type AlmLanePlanRecord,
    type AlmLaneRunIdentity
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-result/alm-lane-result.ts';
import { ALM_LANE_FAMILY_TIMEOUT_MS } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/alm-lane-family-timeout-ms.ts';
import {
    ALM_LANE_DEFAULT_SELECTION,
    decodeAlmLaneParameters,
    type AlmLaneParameters
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/decode-alm-lane-parameters.ts';
import { toAlmLaneUnselectedFamilyReason } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/is-alm-lane-cell-selected.ts';
import {
    isAlmLaneRoomLeftAfter,
    resolveAlmLanePlan,
    toAlmLaneCellGroup,
    type AlmLaneCellOrderRecord,
    type AlmLanePlan,
    type AlmLanePlannedCell,
    type AlmLaneRoomKey
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/resolve-alm-lane-plan.ts';
import { toAlmLaneEmptyPlanReason } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/to-alm-lane-empty-plan-reason.ts';
import { validateAlmLanePlanCoverage } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/lane/validate-alm-lane-plan-coverage.ts';
import {
    decodeALMObservationPageDiagnosticsFile,
    type ALMObservationPageDiagnosticsFile
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/observation/alm-observation-page-diagnostics.ts';
import { decodeALMObservationSnapshot } from '../../../packages/shared-test/rallar-bb-test/conformance/alm/observation/alm-observation-snapshot.ts';
import {
    computeALMObservationRegime,
    createUnreadableALMObservationRegime,
    toALMObservationRegimeSummary,
    type ALMObservationCellOutcome,
    type ALMObservationRegime
} from '../../../packages/shared-test/rallar-bb-test/conformance/alm/observation/compute-alm-observation-regime.ts';
import { parseControlClientMessage } from '../../../packages/shared-test/rallar-bb-test/control-protocol.ts';
import type { RallarBlackBoxTestRecipe } from '../../../packages/shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { announceAlmLaneProcessor, announceAlmLaneTimeToCell } from './announce-alm-lane-runner-speed.ts';
import {
    closeAgentConnections,
    createAgentRun,
    runRecipesOnAgents,
    toAgentRunPrincipalIds,
    type AgentRecipeRun,
    type AgentRun
} from './full-stack-agent-run.ts';
import { startCellGateRun } from './full-stack-cell-gate-run.ts';
import {
    createTwoAgentRun,
    readFullStackConfig,
    runRecipePairOnTwoAgents,
    uniqueSuffix,
    type RecipePairOutcome,
    type RecipeRun,
    type RecipeRunOutcome,
    type TwoAgentRun,
    type TwoAgentRunParticipant
} from './full-stack-helpers.ts';
import { openSuccessorPage, runRecipeTrioOnSameContext } from './full-stack-same-context-run.ts';
import { readDisposedResponse } from './read-disposed-response.ts';
import { runObservedFamily } from './run-observed-family.ts';
import {
    startLaneFamilyRecorder,
    writeLaneResultFile,
    type LaneFamilyRecorder,
    type LaneScenarioRun
} from './start-lane-family-recorder.ts';
import type { PageDiagnosticsCapture } from './start-page-diagnostics-capture.ts';
import { toPageDiagnosticsFile, type PageDiagnosticsFile } from './to-page-diagnostics-file.ts';
import {
    createDefaultWaitOutFailedCellSendsPorts,
    waitOutFailedCellSends,
    type CellRoleRoot
} from './wait-out-failed-cell-sends.ts';

type TwoAgentScenarioFamily = Extract<AlmConformanceLaneFamily, 'two-agent' | 'addressed'>;

type AgentScenarioFamily = Extract<AlmConformanceLaneFamily, 'three-agent' | 'same-principal' | 'four-role'>;

interface ObservationCell {
    readonly run: TwoAgentRun;
    readonly family: AlmConformanceLaneFamily;
    /** Every page of the run, whose captured page diagnostics the cell records. */
    readonly participants: readonly TwoAgentRunParticipant[];
    readonly testInfo: TestInfo;
    readonly carrier: AlmConformanceCarrier;
    readonly cellOutcome: ALMObservationCellOutcome;
    readonly cellOrder: AlmLaneCellOrderRecord;
    /** The relays the family ran behind, whose traffic the cell records; undefined for an unrelayed lane. */
    readonly networkRelays: AlmLaneNetworkRelays | undefined;
}

interface PlannedScenario {
    readonly cell: AlmLanePlannedCell;
    readonly scenario: AlmConformanceScenario;
}

/** A recipe's outcome under the name a scenario's failure message gives it: its role, or its role's continuation. */
interface LabelledRecipeRunOutcome {
    readonly label: string;
    readonly outcome: RecipeRunOutcome;
}

interface ScenarioRoleEvidence {
    readonly role: AlmConformanceRole;
    readonly agent: TwoAgentRunParticipant;
    readonly outcome: RecipeRunOutcome;
}

interface ScenarioSelectionInput
    extends
        Pick<
            CreateAlmConformanceRecipesInput,
            'group' | 'senderConnection' | 'receiverConnection' | 'principalIdsByRole' | 'cellSettle'
        > {}

interface ObservationRegimeInput {
    readonly snapshot: ControlRunSnapshot;
    readonly carrier: AlmConformanceCarrier;
    readonly cellOutcome: ALMObservationCellOutcome;
    readonly cellOrder: AlmLaneCellOrderRecord;
    readonly pageDiagnosticsFile: ALMObservationPageDiagnosticsFile | undefined;
}

interface ObservationFiles {
    readonly testInfo: TestInfo;
    readonly fileName: string;
    readonly regime: ALMObservationRegime;
    readonly snapshot: ControlRunSnapshot;
    readonly pageDiagnosticsFile: PageDiagnosticsFile;
}

interface SameContextCell {
    readonly run: TwoAgentRun;
    readonly carrier: AlmConformanceCarrier;
    readonly plan: AlmLanePlan;
    readonly testInfo: TestInfo;
    /** The cell's pages; each scenario's successor joins them, so the observation reads every page that ran. */
    readonly participants: TwoAgentRunParticipant[];
    readonly recorder: LaneFamilyRecorder;
}

interface FamilyScenariosRun<Run, Family extends AlmConformanceLaneFamily> {
    readonly run: Run;
    readonly carrier: AlmConformanceCarrier;
    readonly family: Family;
    readonly plan: AlmLanePlan;
    readonly recorder: LaneFamilyRecorder;
}

interface AgentScenariosRun extends FamilyScenariosRun<AgentRun, AgentScenarioFamily> {
    /** When the family announced its plan, before its pages opened. */
    readonly startedAtEpochMs: number;
}

interface StartFamilyRecorderInput {
    readonly testInfo: TestInfo;
    readonly carrier: AlmConformanceCarrier;
    readonly family: AlmConformanceLaneFamily;
    readonly plan: AlmLanePlan;
}

/** The roles of each family that runs on an agent per role; each scenario of the family declares exactly these. */
const AGENT_FAMILY_ROLES: Readonly<Record<AgentScenarioFamily, readonly AlmConformanceRole[]>> = {
    'three-agent': ALM_CONFORMANCE_THREE_AGENT_ROLES,
    'same-principal': ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
    'four-role': ALM_CONFORMANCE_FOUR_ROLE_ROLES
};

const config = readFullStackConfig();

const CONFORMANCE_TYPE_ID = 'alm.conformance';
const CONFORMANCE_DEADLINE_MS = 18_000;
const laneParameters = config.enabled ? readLaneParameters() : undefined;
/** A disabled lane decodes nothing: every test skips, so its titles name the lane's default selection. */
const { scope, carriers } = laneParameters ?? ALM_LANE_DEFAULT_SELECTION;
/**
 * The backend the full-stack configuration starts the API server on, read the way that configuration reads it, and
 * only by an enabled lane, as its parameters are.
 */
const backend = config.enabled ? readFullStackApiServerMode() : undefined;

/**
 * Playwright clears the output root once at the start of a run and deletes each passing test's own
 * output directory at the end, so a green cell's evidence only survives beside those directories,
 * not inside one. The lane uploads the whole root, which carries this directory with it.
 */
const OBSERVATION_DIRECTORY_NAME = 'alm-observation';

interface LaneFixtures {
    /** Opens the relays a family runs behind, before its first page; none on an unrelayed lane. */
    readonly openNetworkRelays: () => Promise<AlmLaneNetworkRelays | undefined>;
}

/**
 * The relays close in the fixture's teardown, which Playwright runs before it reports the test as over, a test
 * that timed out included. A `finally` in the body is not enough: a body that timed out is abandoned where it
 * waits, and the next family may start in a new worker while the old one still holds the advertised port.
 */
const test = base.extend<LaneFixtures>({
    openNetworkRelays: async ({}, use) => {
        const opened: AlmLaneNetworkRelays[] = [];
        await use(async () => {
            const networkRelays = await openFamilyNetworkRelays();
            if (networkRelays !== undefined) {
                opened.push(networkRelays);
            }
            return networkRelays;
        });
        await Promise.all(opened.map((networkRelays) => networkRelays.close()));
    }
});

test.describe('ALM conformance lane', () => {
    test.skip(!config.enabled, 'RALLAR_BLACK_BOX_FULL_STACK is not set');

    for (const carrier of carriers) {
        test(`lane plan over ${carrier} (${scope})`, async ({}, testInfo) => {
            const identity = requireRunIdentity(carrier);
            const plan: AlmLanePlanRecord = {
                ...identity,
                families: ALM_CONFORMANCE_LANE_FAMILIES.map((family) => ({
                    family,
                    scenarioKeys: planFamily(carrier, family).plan.cellOrder.scenarioKeys
                }))
            };
            await writeLaneResultFile(toLaneResultDirectory(testInfo), toAlmLanePlanFileName(identity), plan);
            const { only, skip } = requireLaneParameters();
            expect(validateAlmLanePlanCoverage({ ...identity, families: plan.families, only, skip })).toEqual([]);
            expect(validateAlmCarrierMatrixPlan({ matrix: ALM_CARRIER_MATRIX, plan: { ...plan, only, skip } }))
                .toEqual([]);
        });

        for (const family of ['two-agent', 'addressed'] as const) {
            const title = family === 'two-agent' ? 'baseline' : family;
            test(
                `${title} family over ${carrier} (${scope})`,
                async ({ browser, request, openNetworkRelays }, testInfo) => {
                    skipUnselectedFamily(family);
                    const familyPlan = planFamily(carrier, family);
                    const { plan } = familyPlan;
                    test.skip(
                        plan.cells.length === 0,
                        toFamilyEmptyPlanReason(familyPlan, `no ${scope} ${title} ALM scenario runs over ${carrier}`)
                    );
                    test.setTimeout(ALM_LANE_FAMILY_TIMEOUT_MS);
                    announcePlan(carrier, family, plan);
                    const recorder = await startFamilyRecorder({ testInfo, carrier, family, plan });

                    await recorder.runFamily(async () => {
                        const networkRelays = await openNetworkRelays();
                        const run = await createTwoAgentRun({
                            browser,
                            request,
                            testInfo,
                            runId: family === 'two-agent'
                                ? `alm-${carrier}-${uniqueSuffix()}`
                                : `alm-${carrier}-${family}-${uniqueSuffix()}`,
                            relayedPeerEndpoints: networkRelays?.getPeerEndpoints()
                        });
                        await runObservedFamily({
                            run,
                            testInfo,
                            body: async () => {
                                await startCellGateRun({
                                    run,
                                    cellKey: undefined,
                                    agentsByRole: new Map([['sender', run.sender], ['receiver', run.receiver]])
                                });
                                await runAlmConformanceScenarios({ run, carrier, family, plan, recorder });
                            },
                            observe: async (cellOutcome) =>
                                await recordObservation({
                                    run,
                                    family,
                                    participants: [run.sender, run.receiver],
                                    testInfo,
                                    carrier,
                                    cellOutcome,
                                    cellOrder: plan.cellOrder,
                                    networkRelays
                                })
                        });
                    });
                }
            );
        }

        for (const family of ['three-agent', 'same-principal', 'four-role'] as const) {
            test(
                `${family} family over ${carrier} (${scope})`,
                async ({ browser, request, openNetworkRelays }, testInfo) => {
                    skipUnselectedFamily(family);
                    const familyPlan = planFamily(carrier, family);
                    const { plan } = familyPlan;
                    test.skip(
                        plan.cells.length === 0,
                        toFamilyEmptyPlanReason(
                            familyPlan,
                            `no ${scope} ALM scenario over ${carrier} declares the ${
                                AGENT_FAMILY_ROLES[family].join(', ')
                            } roles`
                        )
                    );
                    test.setTimeout(ALM_LANE_FAMILY_TIMEOUT_MS);
                    announcePlan(carrier, family, plan);
                    const startedAtEpochMs = Date.now();
                    const recorder = await startFamilyRecorder({ testInfo, carrier, family, plan });

                    await recorder.runFamily(async () => {
                        const networkRelays = await openNetworkRelays();
                        const run = await createAgentRun({
                            browser,
                            request,
                            testInfo,
                            runId: `alm-${carrier}-${family}-${uniqueSuffix()}`,
                            roles: AGENT_FAMILY_ROLES[family],
                            relayedPeerEndpoints: networkRelays?.getPeerEndpoints()
                        });
                        await runObservedFamily({
                            run,
                            testInfo,
                            body: async () => {
                                await startCellGateRun({ run, cellKey: undefined, agentsByRole: run.agents });
                                await runAgentScenarios({ run, carrier, family, plan, recorder, startedAtEpochMs });
                            },
                            observe: async (cellOutcome) =>
                                await recordObservation({
                                    run,
                                    family,
                                    participants: [...run.agents.values()],
                                    testInfo,
                                    carrier,
                                    cellOutcome,
                                    cellOrder: plan.cellOrder,
                                    networkRelays
                                })
                        });
                    });
                }
            );
        }

        test(
            `same-context family over ${carrier} (${scope})`,
            async ({ browser, request, openNetworkRelays }, testInfo) => {
                skipUnselectedFamily('same-context');
                const familyPlan = planFamily(carrier, 'same-context');
                const { plan } = familyPlan;
                test.skip(
                    plan.cells.length === 0,
                    toFamilyEmptyPlanReason(
                        familyPlan,
                        `no ${scope} ALM scenario over ${carrier} runs on two pages of one context`
                    )
                );
                test.setTimeout(ALM_LANE_FAMILY_TIMEOUT_MS);
                announcePlan(carrier, 'same-context', plan);
                const recorder = await startFamilyRecorder({ testInfo, carrier, family: 'same-context', plan });

                await recorder.runFamily(async () => {
                    const networkRelays = await openNetworkRelays();
                    const run = await createTwoAgentRun({
                        browser,
                        request,
                        testInfo,
                        runId: `alm-${carrier}-same-context-${uniqueSuffix()}`,
                        relayedPeerEndpoints: networkRelays?.getPeerEndpoints()
                    });
                    const participants: TwoAgentRunParticipant[] = [run.sender, run.receiver];
                    await runObservedFamily({
                        run,
                        testInfo,
                        body: async () =>
                            await runSameContextScenarios({ run, carrier, plan, testInfo, participants, recorder }),
                        observe: async (cellOutcome) =>
                            await recordObservation({
                                run,
                                family: 'same-context',
                                participants,
                                testInfo,
                                carrier,
                                cellOutcome,
                                cellOrder: plan.cellOrder,
                                networkRelays
                            })
                    });
                });
            }
        );
    }
});

function createFamilyScenarios(
    selection: ScenarioSelectionInput,
    carrier: AlmConformanceCarrier,
    family: AlmConformanceLaneFamily
): readonly AlmConformanceScenario[] {
    return createAlmConformanceRecipes({
        ...selection,
        carrier,
        typeId: CONFORMANCE_TYPE_ID,
        deadlineMs: CONFORMANCE_DEADLINE_MS,
        laneFamilies: [family],
        recoveryOwner: 'record',
        trackBreakListener: 'record'
    });
}

/**
 * An unknown value of any lane parameter, or a named cell this selection cannot run, is refused when the spec loads,
 * before any browser starts.
 */
function readLaneParameters(): AlmLaneParameters {
    const catalog = ALM_CONFORMANCE_CARRIERS.flatMap((carrier) =>
        ALM_CONFORMANCE_LANE_FAMILIES.flatMap((family) =>
            createFamilyScenarios(toPlanningSelection(), carrier, family)
                .map(({ scenarioId, scenarioKey, tags }) => ({ carrier, family, scenarioId, scenarioKey, tags }))
        )
    );
    const values = {
        scope: process.env.RALLAR_BLACK_BOX_ALM_SCOPE,
        carriers: process.env.RALLAR_BLACK_BOX_ALM_CARRIERS,
        families: process.env.RALLAR_BLACK_BOX_ALM_FAMILIES,
        order: process.env.RALLAR_BLACK_BOX_ALM_ORDER,
        seed: process.env.RALLAR_BLACK_BOX_ALM_SEED,
        rooms: process.env.RALLAR_BLACK_BOX_ALM_ROOMS,
        only: process.env.RALLAR_BLACK_BOX_ALM_ONLY,
        skip: process.env.RALLAR_BLACK_BOX_ALM_SKIP,
        relayedApiPort: process.env.RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT,
        networkImpairment: process.env.RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT,
        apiBaseUrl: config.apiBaseUrl
    };
    return decodeAlmLaneParameters({ values, catalog }).fold(
        (issues) => {
            throw new RangeError(`The ALM lane parameters are refused: ${issues.join(' ')}`);
        },
        (parameters) => parameters
    );
}

/** Only an enabled lane decodes its parameters, so no other full-stack run reads them. */
function requireLaneParameters(): AlmLaneParameters {
    if (laneParameters === undefined) {
        throw new Error('The ALM conformance lane plans no cell while RALLAR_BLACK_BOX_FULL_STACK is not set.');
    }
    return laneParameters;
}

/**
 * The lane's relays for the family that asks, or none for an unrelayed lane. A relay that cannot open fails the
 * family: its port is taken.
 */
async function openFamilyNetworkRelays(): Promise<AlmLaneNetworkRelays | undefined> {
    const { networkRelays: parameters } = requireLaneParameters();
    if (parameters === 'unrelayed') {
        return undefined;
    }
    return (await AlmLaneNetworkRelays.openDefault(parameters)).fold(
        ({ relay, reason }) => {
            throw new Error(`The ALM lane's ${relay} relay did not open: ${reason}`);
        },
        (opened) => opened
    );
}

/** Only an enabled lane reads its backend, so the identity is read inside a test, which a disabled lane skips. */
function requireRunIdentity(carrier: AlmConformanceCarrier): AlmLaneRunIdentity {
    if (backend === undefined) {
        throw new Error('The ALM conformance lane has no backend while RALLAR_BLACK_BOX_FULL_STACK is not set.');
    }
    return { carrier, scope, backend };
}

interface FamilyPlan {
    readonly carrier: AlmConformanceCarrier;
    readonly family: AlmConformanceLaneFamily;
    readonly plan: AlmLanePlan;
    /** The family's catalog on the carrier that the plan was resolved from. */
    readonly scenarios: readonly AlmConformanceScenario[];
}

/**
 * The family's one plan, which decides its skip and is announced and run: a shuffled family that names no seed mints
 * one here, once, so the seed printed is the seed used. The plan and its empty reason read the one catalog built here.
 */
function planFamily(carrier: AlmConformanceCarrier, family: AlmConformanceLaneFamily): FamilyPlan {
    const parameters = requireLaneParameters();
    const scenarios = createFamilyScenarios(toPlanningSelection(), carrier, family);
    return {
        carrier,
        family,
        scenarios,
        plan: resolveAlmLanePlan({
            family,
            carrier,
            scenarios,
            scope,
            parameters,
            mintSeed: () => randomInt(0, 2 ** 31)
        })
    };
}

/**
 * A family the run does not select is skipped before it plans, announces or records anything, so it writes no result
 * file; the plan file still names it.
 */
function skipUnselectedFamily(family: AlmConformanceLaneFamily): void {
    const reason = toAlmLaneUnselectedFamilyReason(requireLaneParameters().families, family);
    test.skip(reason !== undefined, reason ?? '');
}

/** Why the family plans no cell over the carrier; `otherwise` is the reason when the catalog alone left it none. */
function toFamilyEmptyPlanReason(familyPlan: FamilyPlan, otherwise: string): string {
    const { only, skip } = requireLaneParameters();
    const { carrier, family, scenarios } = familyPlan;
    return toAlmLaneEmptyPlanReason({ only, family, carrier, scope, skip, scenarios, otherwise });
}

/** Printed before the first cell, so a run that dies mid-way can be replayed with the same seed. */
function announcePlan(carrier: AlmConformanceCarrier, family: AlmConformanceLaneFamily, plan: AlmLanePlan): void {
    const { mode, seed, rooms, scenarioKeys } = plan.cellOrder;
    console.info(
        `ALM lane plan ${toLaneName(carrier, family)}: order=${mode} seed=${seed ?? 'none'} rooms=${rooms} ` +
            `cells=${scenarioKeys.join(',')}`
    );
    announceAlmLaneProcessor(toLaneName(carrier, family), cpus());
}

function toLaneName(carrier: AlmConformanceCarrier, family: AlmConformanceLaneFamily): string {
    return `${carrier}-${scope} family=${family}`;
}

/** Started before the run opens, so a family test that dies opening its pages still records every scenario not run. */
async function startFamilyRecorder(input: StartFamilyRecorderInput): Promise<LaneFamilyRecorder> {
    const { testInfo, carrier, family, plan } = input;
    return await startLaneFamilyRecorder({
        testInfo,
        identity: requireRunIdentity(carrier),
        family,
        scenarioKeys: plan.cellOrder.scenarioKeys,
        writeResult: async (result) =>
            await writeLaneResultFile(toLaneResultDirectory(testInfo), toAlmLaneFamilyResultFileName(result), result)
    });
}

/** Beside the test output directories, like the observation, so a passing test's result survives Playwright's cleanup. */
function toLaneResultDirectory(testInfo: TestInfo): string {
    return path.join(testInfo.project.outputDir, ALM_LANE_RESULT_DIRECTORY_NAME);
}

/**
 * Each planned cell with its scenario for the run's agents. The family's scenarios are created once per planned room,
 * for that room's group.
 */
async function toPlannedScenarios(
    run: TwoAgentRun | AgentRun,
    carrier: AlmConformanceCarrier,
    planned: Readonly<{ family: AlmConformanceLaneFamily; plan: AlmLanePlan; }>
): Promise<readonly PlannedScenario[]> {
    const selection: ScenarioSelectionInput = {
        ...toRunSelection(run),
        cellSettle: {
            kind: 'barriered',
            rtcReplacedLayoutOverlapMs: await readStatedReplacedLayoutOverlapMs(run.request)
        }
    };
    const createdByRoom = new Map<AlmLaneRoomKey, readonly AlmConformanceScenario[]>();
    return planned.plan.cells.map((cell) => {
        const created = createdByRoom.get(cell.room) ??
            createFamilyScenarios(
                { ...selection, group: toAlmLaneCellGroup(selection.group, cell) },
                carrier,
                planned.family
            );
        createdByRoom.set(cell.room, created);
        const scenario = created.find((candidate) => candidate.scenarioKey === cell.scenarioKey);
        if (scenario === undefined) {
            throw new Error(`${cell.scenarioKey} is planned but not created over ${carrier}.`);
        }
        return { cell, scenario };
    });
}

/**
 * The overlap the API server states in `/api/config`, decoded as the browser decodes it. The lane's own read goes to
 * the port the API listens on, so a relay's counts hold the pages' traffic alone.
 */
async function readStatedReplacedLayoutOverlapMs(request: APIRequestContext): Promise<number> {
    const { networkRelays } = requireLaneParameters();
    const apiListenBaseUrl = networkRelays === 'unrelayed'
        ? config.apiBaseUrl
        : toFullStackApiListenBaseUrl(config.apiBaseUrl, networkRelays.apiListenPort);
    const response = await request.get(`${apiListenBaseUrl}/api/config`);
    const body = await readDisposedResponse(response, async (read) => await read.json());
    return decodeApiConfigResponse(body, new URL(config.apiBaseUrl)).fold(
        (issue) => {
            throw new Error(`The ALM lane cannot read the server's replaced-layout overlap: ${issue}`);
        },
        (served) => served.rtcReplacedLayoutOverlapMs
    );
}

/** A same-context successor is the sender's own principal on a second page of its context. */
function toRunSelection(run: TwoAgentRun | AgentRun): ScenarioSelectionInput {
    return {
        group: run.group,
        senderConnection: run.sender.connection,
        receiverConnection: run.receiver.connection,
        principalIdsByRole: 'agents' in run ? toAgentRunPrincipalIds(run) : {
            sender: run.sender.principalId,
            successor: run.sender.principalId,
            receiver: run.receiver.principalId
        }
    };
}

/**
 * Only the roles decide the selection, so a placeholder group, connections and principals plan a cell before its agents
 * open, and its cells are created without the settle they run with.
 */
function toPlanningSelection(): ScenarioSelectionInput {
    return {
        group: { applicationId: config.applicationId, workspaceId: config.workspaceId, groupId: config.roomId },
        senderConnection: 'planning-sender',
        receiverConnection: 'planning-receiver',
        principalIdsByRole: Object.fromEntries(ALM_CONFORMANCE_ROLES.map((role) => [role, `planning-${role}`]))
    };
}

function toObservationRegime(
    input: ObservationRegimeInput
): ALMObservationRegime {
    const { carrier, cellOutcome, cellOrder, pageDiagnosticsFile } = input;
    return decodeALMObservationSnapshot(input.snapshot).fold(
        (snapshotIssues) =>
            createUnreadableALMObservationRegime({
                carrier,
                scope,
                cellOutcome,
                cellOrder,
                snapshotIssues,
                pageDiagnosticsFile
            }),
        (decoded) =>
            computeALMObservationRegime({
                snapshot: decoded,
                carrier,
                scope,
                cellOutcome,
                cellOrder,
                pageDiagnosticsFile
            })
    );
}

/** Every completed participant owns the capture attached when its real page was created. */
function toRunPageDiagnosticsFile(
    participants: readonly TwoAgentRunParticipant[],
    snapshot: ControlRunSnapshot
): PageDiagnosticsFile {
    const captures = participants.map((participant) => participant.diagnostics);
    if (captures.length === 0) {
        throw new Error('A completed ALM run must retain participant diagnostics.');
    }
    return toPageDiagnosticsFile(captures, toPageDiagnosticsReferenceEpochMs(snapshot, captures));
}

/** The cell's first control event when the snapshot decoded, else the earliest page's own creation. */
function toPageDiagnosticsReferenceEpochMs(
    snapshot: ControlRunSnapshot,
    captures: readonly PageDiagnosticsCapture[]
): number {
    return decodeALMObservationSnapshot(snapshot).fold(
        () => Math.min(...captures.map((capture) => capture.pageCreatedAtEpochMs)),
        (decoded) => decoded.firstEventAtEpochMs
    );
}

/** Decodes the file the lane is about to write, so the cell JSON reads it through the same contract a later re-read would. */
function toDecodedPageDiagnosticsFile(
    raw: PageDiagnosticsFile
): ALMObservationPageDiagnosticsFile | undefined {
    return decodeALMObservationPageDiagnosticsFile(raw).fold(() => undefined, (decoded) => decoded);
}

/**
 * An unsuffixed name would let a retried cell overwrite the regime and snapshot of the first attempt, or the
 * three-agent cell overwrite the two-agent one.
 */
function toObservationFileName(
    carrier: AlmConformanceCarrier,
    family: AlmConformanceLaneFamily,
    retry: number
): string {
    const cell = family === 'two-agent' ? `${carrier}-${scope}` : `${carrier}-${scope}-${family}`;
    return retry === 0 ? cell : `${cell}-retry${retry}`;
}

function toJsonText(value: ALMObservationRegime | ControlRunSnapshot | PageDiagnosticsFile): string {
    return JSON.stringify(value, null, 2);
}

/** Soft assertions so one run exercises every planned scenario and reports all of them. */
async function runAlmConformanceScenarios(
    scenarios: FamilyScenariosRun<TwoAgentRun, TwoAgentScenarioFamily>
): Promise<void> {
    const { run, carrier, family, plan, recorder } = scenarios;
    const planned = await toPlannedScenarios(run, carrier, { family, plan });
    for (const [index, { cell, scenario }] of planned.entries()) {
        const ran = await recorder.runScenario(cell.scenarioKey, async () => {
            const roleRoots = await runPairCell(run, scenario);
            if (isAlmLaneRoomLeftAfter(plan, index)) {
                await closeAgentConnections(toPairAgentRun(run), cell.scenarioKey);
            }
            return roleRoots;
        });
        if (index < planned.length - 1) {
            await waitOutFailedCell(run, cell.scenarioKey, ran);
        }
    }
}

/**
 * The next cell runs on the same pages, so after a failed cell it starts only once the failed cell's sends can no
 * longer hold their origins' durable lanes; after a passed cell it starts at once.
 */
async function waitOutFailedCell(
    run: RecipeRun,
    scenarioKey: string,
    ran: LaneScenarioRun<readonly CellRoleRoot[]>
): Promise<void> {
    await waitOutFailedCellSends(
        { scenarioKey, outcome: ran.outcome, roleRoots: ran.value },
        createDefaultWaitOutFailedCellSendsPorts(run)
    );
}

/** The cell's two roots, which a failed cell's wait reads. */
async function runPairCell(run: TwoAgentRun, scenario: AlmConformanceScenario): Promise<readonly CellRoleRoot[]> {
    const outcome = await runPairWatchingReloads(run, scenario);
    expectRecipeRunsPassed(scenario, [
        { label: 'receiver', outcome: outcome.receiver },
        { label: 'sender', outcome: outcome.sender }
    ]);
    if (hasAlmIdentityEvidence(scenario.sender)) {
        await assertScenarioIdentity(run, scenario, [
            { role: 'sender', agent: run.sender, outcome: outcome.sender },
            { role: 'receiver', agent: run.receiver, outcome: outcome.receiver }
        ]);
    }
    return [
        { recipe: scenario.sender, commandId: outcome.sender.commandId },
        { recipe: scenario.receiver, commandId: outcome.receiver.commandId }
    ];
}

/** A reload cell replaces the sender's main-frame document once and leaves the receiver's. */
async function runPairWatchingReloads(run: TwoAgentRun, scenario: AlmConformanceScenario): Promise<RecipePairOutcome> {
    if (toAlmReloadCheckpoints(scenario.sender.metadata?.almReloadCheckpoints) === undefined) {
        return await runRecipePairOnTwoAgents(run, scenario);
    }
    let senderNavigations = 0;
    let receiverNavigations = 0;
    const onSenderNavigation = (frame: Frame): void => {
        if (frame === run.sender.page.mainFrame()) {
            senderNavigations += 1;
        }
    };
    const onReceiverNavigation = (frame: Frame): void => {
        if (frame === run.receiver.page.mainFrame()) {
            receiverNavigations += 1;
        }
    };
    run.sender.page.on('framenavigated', onSenderNavigation);
    run.receiver.page.on('framenavigated', onReceiverNavigation);
    let outcome: RecipePairOutcome;
    try {
        outcome = await runRecipePairOnTwoAgents(run, scenario);
    }
    finally {
        run.sender.page.off('framenavigated', onSenderNavigation);
        run.receiver.page.off('framenavigated', onReceiverNavigation);
    }
    expect.soft(senderNavigations, 'reload replaces the actual sender main-frame document once').toBe(1);
    expect.soft(receiverNavigations, 'receiver retains its document and subscriptions').toBe(0);
    return outcome;
}

/** The pair's two agents by role, so a change of room closes their connections as any family's. */
function toPairAgentRun(run: TwoAgentRun): AgentRecipeRun {
    return { ...run, agents: new Map([['sender', run.sender], ['receiver', run.receiver]]) };
}

async function runAgentScenarios(scenarios: AgentScenariosRun): Promise<void> {
    const { run, carrier, family, plan, recorder, startedAtEpochMs } = scenarios;
    const planned = await toPlannedScenarios(run, carrier, { family, plan });
    for (const [index, { cell, scenario }] of planned.entries()) {
        announceAlmLaneTimeToCell({
            lane: toLaneName(carrier, family),
            scenarioKey: cell.scenarioKey,
            startedAtEpochMs,
            nowEpochMs: Date.now()
        });
        const ran = await recorder.runScenario(cell.scenarioKey, async () => {
            const roleRoots = await runAgentScenario(run, scenario);
            if (isAlmLaneRoomLeftAfter(plan, index)) {
                await closeAgentConnections(run, cell.scenarioKey);
            }
            return roleRoots;
        });
        if (index < planned.length - 1) {
            await waitOutFailedCell(run, cell.scenarioKey, ran);
        }
    }
}

/** Every role's root and the continuation's, which a failed cell's wait reads. */
async function runAgentScenario(run: AgentRun, scenario: AlmConformanceScenario): Promise<readonly CellRoleRoot[]> {
    const recipes = new Map(scenario.roles.map((role) => [role, requireRoleRecipe(scenario, role)] as const));
    const outcomes = await runRecipesOnAgents(run, recipes, scenario.continuation);
    const evidence = scenario.roles.map((role) => ({
        role,
        agent: requireRoleAgent(run, role),
        outcome: requireRoleOutcome(outcomes.roles, role)
    }));
    expectRecipeRunsPassed(scenario, [
        ...evidence.map(({ role, outcome }) => ({ label: role, outcome })),
        ...(outcomes.continuation === undefined
            ? []
            : [{ label: `${scenario.continuation?.role} continuation`, outcome: outcomes.continuation }])
    ]);
    await assertScenarioEvidence(run, scenario, evidence);
    return [
        ...evidence.map(({ role, outcome }) => ({
            recipe: requireRoleRecipe(scenario, role),
            commandId: outcome.commandId
        })),
        ...(scenario.continuation === undefined || outcomes.continuation === undefined
            ? []
            : [{ recipe: scenario.continuation.recipe, commandId: outcomes.continuation.commandId }])
    ];
}

/**
 * A recipe cancelled after a peer's failure reports after the recipes that ended on their own, so the scenario's first
 * failure is the one that caused the others.
 */
function expectRecipeRunsPassed(scenario: AlmConformanceScenario, runs: readonly LabelledRecipeRunOutcome[]): void {
    const cancelledLast = [
        ...runs.filter(({ outcome }) => outcome.cancelledAfter === undefined),
        ...runs.filter(({ outcome }) => outcome.cancelledAfter !== undefined)
    ];
    for (const { label, outcome } of cancelledLast) {
        const cause = outcome.cancelledAfter === undefined ? '' : ` (after ${outcome.cancelledAfter} ended not ok)`;
        expect.soft(outcome.ok, `${scenario.scenarioKey} ${label}: ${outcome.summary}${cause}`).toBe(true);
    }
}

/** The identity rules and the unconfirmed-role receipt check, each selected by the sender recipe's metadata. */
async function assertScenarioEvidence(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    evidence: readonly ScenarioRoleEvidence[]
): Promise<void> {
    if (hasAlmIdentityEvidence(scenario.sender)) {
        await assertScenarioIdentity(run, scenario, evidence);
    }
    const unconfirmedRole = toAlmUnconfirmedReceiptRole(scenario.sender);
    if (unconfirmedRole !== undefined) {
        await assertUnconfirmedReceiptRole(run, scenario, { evidence, unconfirmedRole });
    }
}

/** No receipt of the cell may confirm the role its sender's recipe names. */
async function assertUnconfirmedReceiptRole(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    unconfirmed: Readonly<{ evidence: readonly ScenarioRoleEvidence[]; unconfirmedRole: AlmConformanceRole; }>
): Promise<void> {
    const participants = toIdentityParticipants(await run.readSnapshot(), scenario, unconfirmed.evidence);
    const issues = assessAlmUnconfirmedReceiptRole({
        runId: run.runId,
        sender: requireRoleParticipant(participants, 'sender'),
        unconfirmed: requireRoleParticipant(participants, unconfirmed.unconfirmedRole)
    });
    expect.soft(issues, `${scenario.scenarioKey}: no receipt confirms the ${unconfirmed.unconfirmedRole}`).toEqual([]);
}

function requireRoleParticipant(
    participants: readonly AlmConformanceIdentityParticipant[],
    role: AlmConformanceRole
): AlmConformanceIdentityParticipant {
    const participant = participants.find((candidate) => candidate.role === role);
    if (participant === undefined) {
        throw new Error(`The run recorded no participant for ${role}.`);
    }
    return participant;
}

function requireRoleRecipe(scenario: AlmConformanceScenario, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    const recipe = toAlmConformanceRoleRecipe(scenario, role);
    if (recipe === undefined) {
        throw new Error(`${scenario.scenarioKey} declares ${role} without its recipe.`);
    }
    return recipe;
}

function requireRoleAgent(run: AgentRun, role: AlmConformanceRole): TwoAgentRunParticipant {
    const agent = run.agents.get(role);
    if (agent === undefined) {
        throw new Error(`The run opened no agent for ${role}.`);
    }
    return agent;
}

function requireRoleOutcome(
    outcomes: ReadonlyMap<AlmConformanceRole, RecipeRunOutcome>,
    role: AlmConformanceRole
): RecipeRunOutcome {
    const outcome = outcomes.get(role);
    if (outcome === undefined) {
        throw new Error(`The run reported no outcome for ${role}.`);
    }
    return outcome;
}

/**
 * Each scenario ends the page that owns the sender's session, as its definition declares, so its successor owns the
 * session for the next one. The cells follow the plan's order; each starts its own gate run, because its owner page
 * changes every cell.
 */
async function runSameContextScenarios(cell: SameContextCell): Promise<void> {
    const { run, carrier, plan, testInfo, participants, recorder } = cell;
    let owner = run.sender;
    const planned = await toPlannedScenarios(run, carrier, { family: 'same-context', plan });
    for (const [index, { scenario }] of planned.entries()) {
        const ran = await recorder.runScenario(scenario.scenarioKey, async () => {
            if (scenario.successor === undefined || scenario.ownerEnd === undefined) {
                throw new Error(`${scenario.scenarioKey} runs on one context without a successor recipe.`);
            }
            const successor = await openSuccessorPage({ testInfo, run, owner });
            participants.push(successor);
            await startCellGateRun({
                run,
                cellKey: scenario.scenarioKey,
                agentsByRole: new Map([['sender', owner], ['receiver', run.receiver]])
            });
            const successorGate = scenario.successorGate?.commandId;
            const pages = { owner, successor, ownerEnd: scenario.ownerEnd, successorGate };
            const outcome = await runRecipeTrioOnSameContext(run, pages, {
                ...scenario,
                successor: scenario.successor
            });
            const roles = ['receiver', 'sender', 'successor'] as const;
            expectRecipeRunsPassed(scenario, roles.map((role) => ({ label: role, outcome: outcome[role] })));
            owner = successor;
            const recipes = { receiver: scenario.receiver, sender: scenario.sender, successor: scenario.successor };
            return roles.map((role) => ({ recipe: recipes[role], commandId: outcome[role].commandId }));
        });
        if (index < planned.length - 1) {
            await waitOutFailedCell(run, scenario.scenarioKey, ran);
        }
    }
}

async function assertScenarioIdentity(
    run: TwoAgentRun,
    scenario: AlmConformanceScenario,
    evidence: readonly ScenarioRoleEvidence[]
): Promise<void> {
    const participants = toIdentityParticipants(await run.readSnapshot(), scenario, evidence);
    const issues = [
        ...assessAlmConformanceIdentity({ runId: run.runId, roles: scenario.roles, participants }),
        ...assessAlmLayoutHeld(participants)
    ];
    expect.soft(issues, 'ALM actual identity evidence for every declared role').toEqual([]);
}

/** Each declared role's recipe joined to the result envelope its run recorded in the control snapshot. */
function toIdentityParticipants(
    snapshot: ControlRunSnapshot,
    scenario: AlmConformanceScenario,
    evidence: readonly ScenarioRoleEvidence[]
): readonly AlmConformanceIdentityParticipant[] {
    return evidence.flatMap(({ role, agent, outcome }) => {
        const recipe = toAlmConformanceRoleRecipe(scenario, role);
        const recorded = snapshot.results.find((result) => result.commandId === outcome.commandId);
        const decoded = parseControlClientMessage(recorded);
        return recipe === undefined ? [] : [{
            role,
            agentId: agent.agentId,
            recipe,
            commandId: outcome.commandId,
            result: decoded.ok && decoded.envelope.kind === 'result' ? decoded.envelope : undefined
        }];
    });
}

/**
 * What a family records while its pages are open: its regime, and behind relays the traffic they carried, which fails
 * the family when it does not show the carrier's path going through them.
 */
async function recordObservation(cell: ObservationCell): Promise<void> {
    await recordRegime(cell);
    if (cell.networkRelays !== undefined) {
        await recordRelayTraffic(cell, cell.networkRelays);
    }
}

/**
 * Written beside the regime under a name of its own. A bypass must not pass in silence, so the issues are the
 * family's failure unless its body already failed.
 */
async function recordRelayTraffic(cell: ObservationCell, networkRelays: AlmLaneNetworkRelays): Promise<void> {
    const { carrier, family, testInfo } = cell;
    const traffic = networkRelays.getTraffic();
    const issues = validateAlmLaneNetworkRelayTraffic(traffic, carrier);
    const directory = path.join(testInfo.project.outputDir, OBSERVATION_DIRECTORY_NAME);
    await mkdir(directory, { recursive: true });
    await writeFile(
        path.join(directory, `${toObservationFileName(carrier, family, testInfo.retry)}-network-relays.json`),
        JSON.stringify({ carrier, scope, family, ...traffic, issues }, null, 2),
        'utf8'
    );
    console.info(
        `ALM lane relays ${
            toLaneName(carrier, family)
        }: stream released ${traffic.stream.total.released.bytes} bytes, ` +
            `datagram released ${traffic.datagram.total.released.units} packets ` +
            `(lost ${traffic.datagram.total.lost.units}, queue-dropped ${traffic.datagram.total.queueDropped.units}) ` +
            `over ${traffic.standInOwnerLabels.length} stand-ins`
    );
    expect(issues, `${toLaneName(carrier, family)}: the traffic went through the lane's relays`).toEqual([]);
}

/** A cell records its regime whether it passed or failed, and never fails the cell for doing so. */
async function recordRegime(
    cell: ObservationCell
): Promise<void> {
    try {
        const snapshot = await cell.run.readSnapshot();
        const pageDiagnosticsFile = toRunPageDiagnosticsFile(cell.participants, snapshot);
        const regime = toObservationRegime({
            snapshot,
            carrier: cell.carrier,
            cellOutcome: cell.cellOutcome,
            cellOrder: cell.cellOrder,
            pageDiagnosticsFile: toDecodedPageDiagnosticsFile(pageDiagnosticsFile)
        });
        const fileName = toObservationFileName(cell.carrier, cell.family, cell.testInfo.retry);
        await writeObservationFiles({
            testInfo: cell.testInfo,
            fileName,
            regime,
            snapshot,
            pageDiagnosticsFile
        });
        if (cell.cellOutcome === 'failed') {
            await attachRunSnapshot(snapshot, cell.testInfo, `alm-${fileName}.json`);
        }
        const summary = toALMObservationRegimeSummary(regime);
        console.info(cell.family === 'two-agent' ? summary : `${summary} family=${cell.family}`);
    }
    catch (observationError) {
        console.warn('Failed to record the ALM conformance observation', {
            carrier: cell.carrier,
            runId: cell.run.runId,
            observationError
        });
    }
}

async function writeObservationFiles(
    observation: ObservationFiles
): Promise<void> {
    const directory = path.join(
        observation.testInfo.project.outputDir,
        OBSERVATION_DIRECTORY_NAME
    );
    await mkdir(directory, { recursive: true });
    const { fileName } = observation;
    await writeFile(
        path.join(directory, `${fileName}.json`),
        toJsonText(observation.regime),
        'utf8'
    );
    await writeFile(
        path.join(directory, `${fileName}-snapshot.json`),
        toJsonText(observation.snapshot),
        'utf8'
    );
    await writeFile(
        path.join(directory, `${fileName}-page-diagnostics.json`),
        toJsonText(observation.pageDiagnosticsFile),
        'utf8'
    );
}

/** Kept for a failed cell's convenience: the snapshot is one click away in the Playwright report. */
async function attachRunSnapshot(
    snapshot: ControlRunSnapshot,
    testInfo: TestInfo,
    fileName: string
): Promise<void> {
    const attachmentPath = testInfo.outputPath(fileName);
    await writeFile(attachmentPath, toJsonText(snapshot), 'utf8');
    await testInfo.attach(fileName, { path: attachmentPath, contentType: 'application/json' });
}
