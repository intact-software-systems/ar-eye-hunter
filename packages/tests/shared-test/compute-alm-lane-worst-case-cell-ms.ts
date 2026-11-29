import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import { computeAlmRecipeRunTimeoutMs } from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { toNestedRecipeCommands } from '@shared-test/rallar-bb-test/recipe/to-nested-recipe-commands.ts';

/**
 * The lane's ordinary recipe budget and the grace it gives a recipe's own result are private to
 * `tests/playwright/rallar-black-box/full-stack-helpers.ts`, which exports neither; their values are pinned through the
 * lane's behaviour by `full-stack-helper-boundaries.test.ts` and `full-stack-reload-pair.test.ts`, and are restated here.
 */
export const LANE_RECIPE_RUN_MS = 180_000;
const LANE_RESULT_GRACE_MS = 30_000;
/** The browser's lifetime for a send that states none. */
const DEFAULT_SEND_LIFETIME_MS = 30_000;

/**
 * The longest a cell holds its family's pages, the wait it leaves the next cell when it fails included: the longest
 * role's run budget, then the longer of the result grace and the cell's longest send lifetime. A send ends by its
 * recipe's deadline, and after a failed cell the next starts once that send expired.
 */
export function computeAlmLaneWorstCaseCellMs(recipes: readonly RallarBlackBoxTestRecipe[]): number {
    const budgetsMs = recipes.map((recipe) => computeAlmRecipeRunTimeoutMs(recipe, LANE_RECIPE_RUN_MS));
    const lifetimesMs = recipes.flatMap((recipe) => recipe.commands.flatMap(toSendLifetimesMs));
    return Math.max(...budgetsMs) + Math.max(LANE_RESULT_GRACE_MS, ...lifetimesMs);
}

function toSendLifetimesMs(command: RallarBlackBoxTestCommand): readonly number[] {
    return isRallarBlackBoxTestMessagesSendCommand(command)
        ? [command.ttlMs ?? DEFAULT_SEND_LIFETIME_MS]
        : toNestedRecipeCommands(command).flatMap(toSendLifetimesMs);
}
