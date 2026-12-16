import { describe, expect, it } from 'vitest';

import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

/** Written by hand: every cell whose recipients receive a hop-ordered track. */
const HOP_ORDERED_SCENARIO_KEYS = [
    'ordering-resync',
    'ordered-track-rate',
    'room-rtc-forged-ordered-sequence',
    'hand-over-mid-stream',
    'hand-over-late-joiner',
    'hand-over-left-out',
    'hand-over-reload',
    'hand-over-reload-checkpoint',
    'hand-over-ws-leg-reorder',
    'hand-over-track-order',
    'granted-rtc-ordered-relay',
    'buffered-track-drains',
    'churn-bounded-tracks',
    'lost-stream-start',
    'lost-stream-start-bounded',
    'seeded-loss-stream',
    'seeded-loss-unreceipted-stream',
    'seeded-jitter-stream',
    'ordering-gap-repair',
    'repair-exhausted',
    'relayed-gap-renewal',
    'relayed-unreceipted-gap-renewal',
    'relayed-loss-repair',
    'subscription-ordered-entry',
    'subscription-ordered-omission',
    'subscription-ordered-reconnect'
] as const;

/** Written by hand: the carriers on which a cell's receiver gives a message up by design (D1109). */
const SKIPS_BY_DESIGN: Readonly<Record<string, readonly AlmConformanceCarrier[]>> = {
    'repair-exhausted': ['rtc'],
    'lost-stream-start-bounded': ['rtc'],
    'relayed-gap-renewal': ['rtc'],
    'relayed-unreceipted-gap-renewal': ['rtc']
};

const SKIPPED_FIELD = 'value.rallar.alm.ordering.skipped';

function toRecipientRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [scenario.receiver, scenario.recipientB, scenario.sibling]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

function toProducerRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [scenario.sender, scenario.successor, scenario.publisherB]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

function toCommandNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    const prefix = `${recipe.recipeId}-`;
    return recipe.commands.map((command) => (command.commandId ?? '').replace(prefix, ''));
}

function isHopOrdered(scenario: AlmConformanceScenario): boolean {
    return HOP_ORDERED_SCENARIO_KEYS.some((key) => key === scenario.scenarioKey);
}

describe('the skip guard of a hop-ordered cell (D1109)', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'reads each %s recipient\'s skipped count before its commands and proves it unchanged after them',
        (carrier) => {
            const guarded = createAlmConformanceRecipes(toConformanceInput(carrier))
                .filter((scenario) => isHopOrdered(scenario) && !(SKIPS_BY_DESIGN[scenario.scenarioKey] ?? []).includes(carrier));
            expect(guarded.length).toBeGreaterThan(0);

            for (const recipe of guarded.flatMap(toRecipientRecipes)) {
                const names = toCommandNames(recipe);
                expect(names.indexOf('skipped-before'), recipe.recipeId).toBeGreaterThan(names.indexOf('connect'));
                expect(names.indexOf('assert-none-skipped'), recipe.recipeId).toBe(names.indexOf('stats') + 1);
                expect(recipe.commands.find((command) => command.commandId === `${recipe.recipeId}-skipped-before`))
                    .toMatchObject({ kind: 'stats' });
                expect(recipe.commands.find((command) => command.commandId === `${recipe.recipeId}-assert-none-skipped`))
                    .toMatchObject({
                        kind: 'assert',
                        source: `resultCache.${recipe.recipeId}-stats.${SKIPPED_FIELD}`,
                        operator: 'equals',
                        comparisonSource: `resultCache.${recipe.recipeId}-skipped-before.${SKIPPED_FIELD}`
                    });
            }
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('guards no %s producer, and no recipient of a cell that orders no track by hop', (carrier) => {
        const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
        const unguarded = [
            ...scenarios.flatMap(toProducerRecipes),
            ...scenarios.filter((scenario) => !isHopOrdered(scenario)).flatMap(toRecipientRecipes)
        ];

        for (const recipe of unguarded) {
            expect(toCommandNames(recipe), recipe.recipeId).not.toContain('skipped-before');
            expect(toCommandNames(recipe), recipe.recipeId).not.toContain('assert-none-skipped');
        }
    });

    it('leaves a carrier on which the cell gives a message up by design unguarded', () => {
        for (const [scenarioKey, carriers] of Object.entries(SKIPS_BY_DESIGN)) {
            for (const carrier of carriers) {
                const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
                    .find((candidate) => candidate.scenarioKey === scenarioKey);
                if (scenario === undefined) {
                    throw new Error(`Missing ${scenarioKey} over ${carrier}.`);
                }
                expect(toCommandNames(scenario.receiver)).not.toContain('assert-none-skipped');
            }
        }
    });

    it('names every hop-ordered cell of the catalog', () => {
        const keys = new Set(
            ALM_CONFORMANCE_CARRIERS.flatMap((carrier) => createAlmConformanceRecipes(toConformanceInput(carrier)).map((scenario) => scenario.scenarioKey))
        );

        expect(HOP_ORDERED_SCENARIO_KEYS.filter((key) => !keys.has(key))).toEqual([]);
    });
});
