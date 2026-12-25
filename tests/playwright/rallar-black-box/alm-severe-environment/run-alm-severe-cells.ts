import type { Page } from '@playwright/test';

import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toAlmReloadCheckpoints } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import { toAlmCellBarrierCommandId } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-barrier.ts';
import { toAlmCellCommandPrefix } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-command-prefix.ts';
import type { AlmConformanceScenario } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { AlmLaneNetworkRelays } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import {
    createNotRunAlmSevereCellRecord,
    type AlmSevereCellRecord
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cell-record.ts';
import {
    resolveAlmSevereCells,
    type AlmSevereCell
} from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cells.ts';
import { runAlmSevereCell } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cell.ts';
import { decodeAlmSeverePageEvents } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-page-events.ts';
import type { AlmSevereRunParameters } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/run/decode-alm-severe-run-parameters.ts';
import type { AlmLaneCellClaim } from '../alm-lane-cell/check-alm-lane-cell-evidence.ts';
import { createAlmLaneScenarios, toAlmLaneRunSelection } from '../alm-lane-cell/create-alm-lane-scenarios.ts';
import {
    readStatedReplacedLayoutOverlapMs,
    type ReadStatedReplacedLayoutOverlapInput
} from '../alm-lane-cell/read-stated-replaced-layout-overlap-ms.ts';
import { runAlmLaneAgentCell, runAlmLanePairCell } from '../alm-lane-cell/run-alm-lane-cell.ts';
import { createAgentRun, type AgentRun, type CreateAgentRunInput } from '../full-stack-agent-run.ts';
import { startCellGateRun } from '../full-stack-cell-gate-run.ts';
import { readRunEventRows } from './run-journal.ts';
import { startPassedCommandWatch } from './start-passed-command-watch.ts';

export interface RunAlmSevereCellsInput
    extends
        Pick<CreateAgentRunInput, 'browser' | 'request' | 'testInfo'>,
        Pick<ReadStatedReplacedLayoutOverlapInput, 'apiListenBaseUrl' | 'apiBaseUrl'> {
    /** Of the profile's run; each cell has a control run of its own, named after it. */
    readonly runId: string;
    readonly parameters: AlmSevereRunParameters;
    /** The run's relays, unimpaired. */
    readonly relays: AlmLaneNetworkRelays;
    /** Told after each cell with every cell of the run: one that is still to run is `not-run`. */
    readonly recordCells: (cells: readonly AlmSevereCellRecord[]) => Promise<void>;
}

/** No cell starts later than this after the first, so a run in which cells wait out their limits still ends. */
export const ALM_SEVERE_CELLS_START_LIMIT_MS = 4 * 60_000;

/** The record of a run whose cells are still to run, which is what a run cut off before them leaves. */
export function createNotRunAlmSevereCells(
    { carrier }: Pick<AlmSevereRunParameters, 'carrier'>,
    reason: string
): readonly AlmSevereCellRecord[] {
    return resolveAlmSevereCells(carrier).map((cell) => createNotRunAlmSevereCellRecord(cell, carrier, reason));
}

/**
 * Runs the carrier's cells one after another, each on pages opened for it and in a room of its own, so that no cell
 * fails for what an earlier one left. Whatever becomes of a cell is recorded, and the next one runs.
 */
export async function runAlmSevereCells(input: RunAlmSevereCellsInput): Promise<void> {
    const { parameters: { carrier } } = input;
    const timers = createDefaultElapsedTimers();
    const startedAtMs = timers.nowMs();
    const records = [...createNotRunAlmSevereCells(input.parameters, 'the run ended before it')];
    for (const [index, cell] of resolveAlmSevereCells(carrier).entries()) {
        const record = timers.nowMs() - startedAtMs > ALM_SEVERE_CELLS_START_LIMIT_MS
            ? createNotRunAlmSevereCellRecord(
                cell,
                carrier,
                `the cells before it took more than ${ALM_SEVERE_CELLS_START_LIMIT_MS / 1000} s`
            )
            : await runCell(input, cell);
        records[index] = record;
        console.info(`Severe-environment cell ${cell.scenarioKey} over ${carrier}: ${JSON.stringify(record.outcome)}`);
        await input.recordCells(records);
    }
}

/** A cell without its pages, or whose harness broke, says nothing of the condition. */
async function runCell(input: RunAlmSevereCellsInput, cell: AlmSevereCell): Promise<AlmSevereCellRecord> {
    const { parameters: { carrier } } = input;
    try {
        return await runCellOnPages(input, cell);
    }
    catch (error) {
        return createNotRunAlmSevereCellRecord(cell, carrier, `the harness failed: ${toError(error).message}`);
    }
}

async function runCellOnPages(input: RunAlmSevereCellsInput, cell: AlmSevereCell): Promise<AlmSevereCellRecord> {
    const run = await createAgentRun({
        ...input,
        runId: `${input.runId}-${cell.scenarioKey}`,
        roles: cell.roles,
        relayedPeerEndpoints: input.relays.getPeerEndpoints()
    });
    try {
        return await runCellOfRun(input, cell, run);
    }
    finally {
        // The cell has its outcome; pages that do not close cost the next cell nothing, which opens its own.
        await run.close().catch((error) => console.warn(`The pages of ${cell.scenarioKey} did not close`, error));
    }
}

async function runCellOfRun(
    input: RunAlmSevereCellsInput,
    cell: AlmSevereCell,
    run: AgentRun
): Promise<AlmSevereCellRecord> {
    const { parameters, relays } = input;
    const { carrier, recorderDirectory } = parameters;
    const scenario = await createScenario(input, cell, run);
    await startCellGateRun({ run, cellKey: undefined, agentsByRole: run.agents });
    const cellPrefix = toAlmCellCommandPrefix(carrier, cell.scenarioKey);
    const armed = await startPassedCommandWatch([...run.agents].map(([role, { page }]) => ({
        page,
        commandId: toAlmCellBarrierCommandId({ cellPrefix, role, phase: 'armed' })
    })));
    try {
        return await runAlmSevereCell({
            cell,
            carrier,
            parameters,
            relays,
            timers: createDefaultElapsedTimers(),
            armed: armed.allPassed,
            readEvents: async () =>
                decodeAlmSeverePageEvents(await readRunEventRows({ recorderDirectory, runId: run.runId })),
            runCell: async (pageReloads) => await runLaneCell(run, scenario, pageReloads)
        });
    }
    finally {
        await armed.stop();
    }
}

/** The cell as the lane creates it for its own agents. */
async function createScenario(
    input: RunAlmSevereCellsInput,
    { scenarioKey, laneFamily }: AlmSevereCell,
    run: AgentRun
): Promise<AlmConformanceScenario> {
    const { parameters: { carrier } } = input;
    const rtcReplacedLayoutOverlapMs = await readStatedReplacedLayoutOverlapMs(input);
    const selection = {
        ...toAlmLaneRunSelection(run),
        cellSettle: { kind: 'barriered', rtcReplacedLayoutOverlapMs }
    } as const;
    const scenario = createAlmLaneScenarios(selection, carrier, laneFamily)
        .find((candidate) => candidate.scenarioKey === scenarioKey);
    if (scenario === undefined) {
        throw new Error(`the lane has no ${scenarioKey} over ${carrier}`);
    }
    return scenario;
}

/** The lane's own run of the cell, with every claim that does not hold kept instead of asserted. */
async function runLaneCell(
    run: AgentRun,
    scenario: AlmConformanceScenario,
    pageReloads: () => void
): Promise<readonly string[]> {
    const failedChecks: string[] = [];
    const check = (claim: AlmLaneCellClaim): void => {
        failedChecks.push(...toFailedCheckTexts(claim));
    };
    if (toAlmReloadCheckpoints(scenario.sender.metadata?.almReloadCheckpoints) !== undefined) {
        await announceReload(run.sender.page, pageReloads);
    }
    if (scenario.laneFamily === 'two-agent') {
        await runAlmLanePairCell(run, scenario, check);
    }
    else {
        await runAlmLaneAgentCell(run, scenario, check);
    }
    return failedChecks;
}

/** Holds the page's next document back until the call returned, so no part of the reloaded page runs before it. */
async function announceReload(page: Page, pageReloads: () => void): Promise<void> {
    const { origin, pathname } = new URL(page.url());
    await page.route((url) => url.origin === origin && url.pathname === pathname, async (route) => {
        if (route.request().isNavigationRequest()) {
            pageReloads();
        }
        await route.continue();
    });
}

/** The claim of a recipe that did not pass already holds the recipe's own error. */
function toFailedCheckTexts({ claim, actual, expected }: AlmLaneCellClaim): readonly string[] {
    if (typeof actual === 'object') {
        return actual.map((issue) => `${claim}: ${issue}`);
    }
    if (actual === expected) {
        return [];
    }
    return [typeof actual === 'boolean' ? claim : `${claim}: ${actual}, not ${expected}`];
}
