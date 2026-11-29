import { computeAlmRecipeRunTimeoutMs } from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import { computeAlmRecipeLongestSendLifetimeMs } from '@shared-test/rallar-bb-test/conformance/alm/lane/compute-alm-recipe-longest-send-lifetime-ms.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

/**
 * The lane's ordinary recipe budget and the grace it gives a recipe's own result are private to
 * `tests/playwright/rallar-black-box/full-stack-helpers.ts`, which exports neither; their values are pinned through the
 * lane's behaviour by `full-stack-helper-boundaries.test.ts` and `full-stack-reload-pair.test.ts`, and are restated here.
 */
export const LANE_RECIPE_RUN_MS = 180_000;
const LANE_RESULT_GRACE_MS = 30_000;

/**
 * The longest a cell holds its family's pages, the wait it leaves the next cell when it fails included. The lane reads
 * a root's result until its deadline and one grace, and cancels a root without one by then and gives the cancel a
 * second grace. A send cut off by that end may still create its message, so the wait counts its lifetime from the
 * cell's end: the longest role's run budget, two graces, then the cell's longest send lifetime.
 */
export function computeAlmLaneWorstCaseCellMs(recipes: readonly RallarBlackBoxTestRecipe[]): number {
    const budgetMs = Math.max(...recipes.map((recipe) => computeAlmRecipeRunTimeoutMs(recipe, LANE_RECIPE_RUN_MS)));
    const lifetimeMs = Math.max(...recipes.map((recipe) => computeAlmRecipeLongestSendLifetimeMs(recipe.commands)));
    return budgetMs + 2 * LANE_RESULT_GRACE_MS + lifetimeMs;
}
