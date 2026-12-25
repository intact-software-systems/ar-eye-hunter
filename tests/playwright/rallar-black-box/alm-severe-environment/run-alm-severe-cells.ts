import type { Page } from '@playwright/test';

import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toAlmReloadCheckpoints } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/alm-reload-pair.ts';
import { toAlmCellBarrierCommandId } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-barrier.ts';
import { toAlmCellCommandPrefix } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-command-prefix.ts';
import type { AlmConformanceScenario } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { AlmLaneNetworkRelays } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/lane-network-relays/alm-lane-network-relays.ts';
import type { AlmSevereCellRecord } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cell-record.ts';
import type { AlmSevereCell } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/alm-severe-cells.ts';
import { runAlmSevereCell } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cell.ts';
import { runAlmSevereCellsInTurn } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/cells/run-alm-severe-cells-in-turn.ts';
import { decodeAlmSeverePageEvents } from '../../../../packages/shared-test/rallar-bb-test/conformance/alm/severe-environment/record/decode-alm-severe-page-events.ts';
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
import { RecipeRunStillLiveError } from '../full-stack-helpers.ts';
import { readRunEventRows } from './run-journal.ts';
import { startPassedCommandWatch } from './start-passed-command-watch.ts';
import { toFailedCheckTexts } from './to-failed-check-texts.ts';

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

/**
 * Runs the carrier's cells one after another, each on pages opened for it and in a room of its own, so that no cell
 * fails for what an earlier one left.
 */
export async function runAlmSevereCells(input: RunAlmSevereCellsInput): Promise<void> {
    const { parameters: { carrier }, recordCells } = input;
    await runAlmSevereCellsInTurn({
        carrier,
        timers: createDefaultElapsedTimers(),
        runCell: async (cell) => await runCellOnPages(input, cell),
        recordCells
    });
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
    try {
        await (scenario.laneFamily === 'two-agent'
            ? runAlmLanePairCell(run, scenario, check)
            : runAlmLaneAgentCell(run, scenario, check));
    }
    catch (error) {
        // A check that failed before the harness did is the cell's own failure.
        if (!(error instanceof RecipeRunStillLiveError) && failedChecks.length === 0) {
            throw error;
        }
        failedChecks.push(toError(error).message);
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
