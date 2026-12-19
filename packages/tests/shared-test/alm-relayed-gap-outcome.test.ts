import { describe, expect, it } from 'vitest';

import { toAlmReceivedOutcome } from '@shared-test/rallar-bb-test/alm/messages-received/to-alm-received-outcome.ts';
import { ALM_TOLD_SKIP_TOPIC } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-diagnostic-waits.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

const CELL = 'relayed-unreceipted-gap-renewal';
const ORDERING_KEY = `alm-rtc-${CELL}`;
const SEQS_PER_TRACK = 3;

/** What one page holds of one heard track's held send once the track's third send was released. */
type HeldOutcome = 'delivered' | 'told' | 'silence' | 'both';

interface ReceivingPage {
    readonly recipe: RallarBlackBoxTestRecipe;
    /** The origins whose tracks the page hears. */
    readonly heard: readonly AlmConformanceRole[];
}

function toReceivingPages(): readonly ReceivingPage[] {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === CELL);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${CELL} scenario must declare recipient-b.`);
    }
    return [
        { recipe: scenario.sender, heard: ['receiver'] },
        { recipe: scenario.receiver, heard: ['sender'] },
        { recipe: scenario.recipientB, heard: ['sender', 'receiver'] }
    ];
}

/** The page's outcome commands: the branches and the assertion that exactly one passed. */
function toOutcomeCommands(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    const first = recipe.commands.findIndex((command) => command.commandId === `${recipe.recipeId}-gap-outcomes`);
    const commands = recipe.commands.slice(first, first + 2);
    expect(commands.map((command) => command.kind), recipe.recipeId).toEqual(['parallel', 'assert']);
    return commands;
}

function toDeliveredCount(outcomes: readonly HeldOutcome[]): number {
    return outcomes.reduce(
        (sum, outcome) => sum + SEQS_PER_TRACK - (outcome === 'told' || outcome === 'silence' ? 1 : 0),
        0
    );
}

/**
 * Runs the page's outcome commands against a page that holds the copies and told skips the outcomes leave. The told
 * skips are real events the real waits read; the count reads the copies the way the page's count judges them.
 */
async function runOutcome(page: ReceivingPage, outcomes: readonly HeldOutcome[]): Promise<boolean> {
    const delivered = toDeliveredCount(outcomes);
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command, context) =>
            command.kind === 'messages.received'
                ? toAlmReceivedOutcome({
                    command,
                    received: Array.from({ length: delivered }, (_, index) => ({
                        msgId: `copy-${index}`,
                        traceId: `trace-${index}`,
                        corrId: `corr-${index}`,
                        transport: 'rtc'
                    })),
                    ascending: undefined,
                    sampleAge: undefined,
                    stalled: false,
                    currentStatus: context.state().status
                }).outcome
                : undefined
    });
    const commands = toOutcomeCommands(page.recipe);
    writeAlmCellStartEvents(runtime, commands);
    page.heard.forEach((origin, index) => {
        if (outcomes[index] === 'told' || outcomes[index] === 'both') {
            runtime.recordEvent({
                kind: 'diagnostic',
                topic: ALM_TOLD_SKIP_TOPIC,
                payload: {
                    data: {
                        orderingKey: `${ORDERING_KEY}:${origin}`,
                        senderId: `${origin}-session`,
                        epoch: 0,
                        fromSeq: 2,
                        throughSeq: 2,
                        reason: 'gave-up',
                        carrier: 'rtc'
                    }
                }
            });
        }
    });
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...page.recipe, commands } })).ok;
}

describe('the relayed unreceipted gap renewal cell: each held send delivered or told skipped', () => {
    const pages = toReceivingPages();

    it.each(pages.map((page) => [page.recipe.recipeId, page] as const))(
        '%s passes when each heard held send is delivered, or told skipped in its place',
        async (_, page) => {
            for (const outcome of ['delivered', 'told'] as const) {
                expect(await runOutcome(page, page.heard.map(() => outcome)), outcome).toBe(true);
            }
            if (page.heard.length === 2) {
                expect(await runOutcome(page, ['delivered', 'told'])).toBe(true);
                expect(await runOutcome(page, ['told', 'delivered'])).toBe(true);
            }
        }
    );

    it.each(pages.map((page) => [page.recipe.recipeId, page] as const))(
        '%s fails on silence (no copy and no skip) and on both (the copy and a skip)',
        async (_, page) => {
            for (const outcome of ['silence', 'both'] as const) {
                expect(await runOutcome(page, page.heard.map(() => outcome)), outcome).toBe(false);
            }
            if (page.heard.length === 2) {
                expect(await runOutcome(page, ['delivered', 'silence'])).toBe(false);
                expect(await runOutcome(page, ['both', 'told'])).toBe(false);
            }
        }
    );

    it('records the skips on every page, so the zero-told-skips guard reads none of them', () => {
        for (const { recipe } of pages) {
            const names = recipe.commands.map((command) => command.commandId?.replace(`${recipe.recipeId}-`, ''));
            expect(recipe.commands.find((command) => command.kind === 'rtc.connect'), recipe.recipeId)
                .toMatchObject({ rallar: { trackBreakListener: 'record' } });
            expect(names, recipe.recipeId).not.toContain('none-told-on-track');
            expect(names, recipe.recipeId).not.toContain('none-told-on-key');
        }
    });

    it('leaves the receipted cell\'s count of every copy as it was', () => {
        const scenario = createAlmConformanceRecipes({ ...toConformanceInput('rtc'), trackBreakListener: 'record' })
            .find((candidate) => candidate.scenarioKey === 'relayed-gap-renewal');
        const recipientB = scenario?.recipientB;
        expect(recipientB?.commands.find((command) => command.commandId === `${recipientB.recipeId}-received-6`))
            .toMatchObject({ kind: 'messages.received', count: 6, absent: false });
        expect(recipientB?.commands.some((command) => command.commandId?.endsWith('-gap-outcomes'))).toBe(false);
    });
});
