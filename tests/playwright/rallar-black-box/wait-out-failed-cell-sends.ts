import { setTimeout as sleep } from 'node:timers/promises';

import type { AlmLaneSettledScenarioOutcome } from '@shared-test/rallar-bb-test/conformance/alm/lane-result/alm-lane-result.ts';
import { computeAlmLaneCellSendsLiveMs } from '@shared-test/rallar-bb-test/conformance/alm/lane/compute-alm-lane-cell-sends-live-ms.ts';
import type { ControlRunSnapshot } from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { findControlResult, type RecipeRun } from './full-stack-helpers.ts';

/** A role's recipe in a cell and the id of the root the lane ran it under. */
export interface CellRoleRoot {
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly commandId: string;
}

export interface WaitOutFailedCellSendsInput {
    readonly scenarioKey: string;
    readonly outcome: AlmLaneSettledScenarioOutcome;
    readonly roleRoots: readonly CellRoleRoot[];
}

export interface WaitOutFailedCellSendsPorts {
    readonly readSnapshot: () => Promise<ControlRunSnapshot>;
    readonly sleep: (ms: number) => Promise<void>;
    /** The clock the pages stamp their results with: the same machine's. */
    readonly now: () => number;
}

/**
 * Runs between a cell and the next on the same pages. A passed cell's sends settled within it, so nothing is read and
 * the next starts at once. A failed cell can leave live sends whose receipt timers, repairs and held copies hold their
 * origin's durable lane, and the next cell would then fail at its first send for the failed cell's reason, so the lane
 * waits until the last of them expired. A root the snapshot holds no result for counts as sending now: a root held
 * back never ran, but a missing result cannot tell that apart from one that did.
 */
export async function waitOutFailedCellSends(
    cell: WaitOutFailedCellSendsInput,
    ports: WaitOutFailedCellSendsPorts
): Promise<void> {
    if (cell.outcome === 'passed') {
        return;
    }
    const snapshot = await ports.readSnapshot();
    const waitMs = computeAlmLaneCellSendsLiveMs({
        roleRuns: cell.roleRoots.map(({ recipe, commandId }) => ({
            recipe,
            result: findControlResult(snapshot, commandId)
        })),
        nowEpochMs: ports.now()
    });
    if (waitMs > 0) {
        console.info(
            `ALM lane: ${cell.scenarioKey} failed; the next cell starts in ${waitMs} ms, once its sends expired.`
        );
        await ports.sleep(waitMs);
    }
}

/** The lane's ports: the run's snapshot, a timer sleep and the machine's clock. */
export function createDefaultWaitOutFailedCellSendsPorts(
    run: Pick<RecipeRun, 'readSnapshot'>
): WaitOutFailedCellSendsPorts {
    return {
        readSnapshot: () => run.readSnapshot(),
        sleep: async (ms) => {
            await sleep(ms);
        },
        now: () => Date.now()
    };
}
