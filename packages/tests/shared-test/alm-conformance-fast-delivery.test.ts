import { afterEach, describe, expect, it, vi } from 'vitest';

import { toAlmReceivedOutcome } from '@shared-test/rallar-bb-test/alm/messages-received/to-alm-received-outcome.ts';
import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { createAlmConformanceRecipes } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { toNestedCommands } from './to-nested-commands.ts';

const WS_CARRIERS = ['ws', 'rtc-with-ws-fallback'] as const;

/** Written by hand from the dispatch, never read from the matrix: a cell that drifts from it fails here. */
const ONE_WS_ATTEMPT = { state: 'transport-accepted', attempts: 1, attemptCarriers: ['ws'] } as const;
const REFUSED_UNSUPPORTED = { state: 'rejected', attempts: 0, failure: { kind: 'refused', reason: 'unsupported' } } as const;

function requireFastCell(carrier: AlmConformanceCarrier) {
    const input = toConformanceInput(carrier);
    const cell = createAlmConformanceRecipes(input).find((scenario) => scenario.scenarioId === 'fast-delivery');
    if (cell?.recipientB === undefined) {
        throw new Error(`The catalogue holds no fast-delivery on three agents over ${carrier}.`);
    }
    return { sender: cell.sender, receiver: cell.receiver, recipientB: cell.recipientB, recipientConnection: input.receiverConnection };
}

function toExpectedArrivals(recipe: RallarBlackBoxTestRecipe) {
    return recipe.commands
        .filter((command) => command.kind === 'messages.received')
        .map((command) => ({ count: command.count, absent: command.absent === true }));
}

/** Runs the recipe's verdict as the lane would, the page answering the observation of each send with `answer`. */
async function runVerdict(recipe: RallarBlackBoxTestRecipe, answer: object): Promise<boolean> {
    const body = recipe.commands.filter((command) => command.kind === 'messages.observe' || command.kind === 'assert');
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command) => command.kind === 'messages.observe' ? { status: 'ok', value: answer } : undefined
    });
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...recipe, commands: body } })).ok;
}

/** Runs a recipient's recipe on a page that got `arrivals`, each a send of the cell by its place. */
async function runRecipientVerdict(
    cell: ReturnType<typeof requireFastCell>,
    role: 'receiver' | 'recipientB',
    arrivals: readonly number[]
): Promise<boolean> {
    vi.useFakeTimers();
    const sends = cell.sender.commands.filter((command) => command.kind === 'messages.send' && 'payload' in command);
    const body = cell[role].commands.filter((command) => command.kind === 'messages.received' || command.kind === 'wait');
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandRunner: (command) =>
            command.kind === 'messages.received'
                ? toAlmReceivedOutcome({
                    command,
                    received: arrivals.map((index) => ({ msgId: `send-${index}`, traceId: `send-${index}`, corrId: `send-${index}`, transport: 'ws' })),
                    ascending: undefined,
                    sampleAge: undefined,
                    stalled: false,
                    currentStatus: 'running'
                }).outcome
                : undefined
    });
    // A wait of the cell reads what came since the first event of the cell's own commands.
    runtime.recordEvent({ kind: 'event', topic: 'rallar.browser.connected', commandId: cell[role].commands[0].commandId });
    for (const index of arrivals) {
        runtime.recordEvent({
            kind: 'message',
            topic: 'rallar.browser.message',
            connection: cell.recipientConnection,
            payload: { data: { payload: sends[index].payload } }
        });
    }
    const run = runtime.run({ kind: 'recipe.run', recipe: { ...cell[role], commands: body } });
    await vi.runAllTimersAsync();
    return (await run).ok;
}

const [TO_THE_ROOM, TO_THE_RECEIVER] = [0, 1];

afterEach(() => vi.useRealTimers());

describe('fast delivery in the lane', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)('over %s sends one fast message to the room and one to the receiver alone', (carrier) => {
        const { sender, receiver, recipientB } = requireFastCell(carrier);
        const sends = sender.commands.filter((command) => command.kind === 'messages.send');

        expect(sends).toHaveLength(2);
        expect(sends).toMatchObject([
            { carrier, topicId: 'app.alm-conformance-fast', reliability: 'fast', ack: 'none' },
            { carrier, reliability: 'fast', ack: 'none', recipientPrincipalIds: ['principal-bob'] }
        ]);
        expect(sends[0]).not.toHaveProperty('recipientPrincipalIds');
        const commands = toNestedCommands([...sender.commands, ...receiver.commands, ...recipientB.commands]);
        expect(commands.filter((command) => !validateRallarBlackBoxTestCommand(command).ok)).toEqual([]);
    });

    it.each(WS_CARRIERS)('over %s passes on one WS attempt each and nothing else', async (carrier) => {
        const { sender } = requireFastCell(carrier);

        expect(await runVerdict(sender, ONE_WS_ATTEMPT)).toBe(true);
        expect(await runVerdict(sender, { ...ONE_WS_ATTEMPT, attempts: 2 })).toBe(false);
        expect(await runVerdict(sender, REFUSED_UNSUPPORTED)).toBe(false);
    });

    it.each(WS_CARRIERS)('over %s has each recipient get what names it, once', (carrier) => {
        const { sender, receiver, recipientB } = requireFastCell(carrier);

        expect(toExpectedArrivals(receiver)).toEqual([{ count: 2, absent: false }, { count: 3, absent: true }]);
        expect(toExpectedArrivals(recipientB)).toEqual([{ count: 1, absent: false }, { count: 2, absent: true }]);
        expect(toExpectedArrivals(sender)).toEqual([{ count: 1, absent: true }]);
    });

    it.each(WS_CARRIERS)('over %s passes only where each recipient got the messages that name it', async (carrier) => {
        const cell = requireFastCell(carrier);

        expect(await runRecipientVerdict(cell, 'receiver', [TO_THE_ROOM, TO_THE_RECEIVER])).toBe(true);
        expect(await runRecipientVerdict(cell, 'recipientB', [TO_THE_ROOM])).toBe(true);
    });

    it.each(WS_CARRIERS)('over %s fails where the message to one member reached another in place of the room\'s', async (carrier) => {
        expect(await runRecipientVerdict(requireFastCell(carrier), 'recipientB', [TO_THE_RECEIVER])).toBe(false);
    });

    it.each(WS_CARRIERS)('over %s fails where one message came twice and the other was lost', async (carrier) => {
        const cell = requireFastCell(carrier);

        expect(await runRecipientVerdict(cell, 'receiver', [TO_THE_ROOM, TO_THE_ROOM])).toBe(false);
        expect(await runRecipientVerdict(cell, 'receiver', [TO_THE_RECEIVER, TO_THE_RECEIVER])).toBe(false);
    });

    it.each(WS_CARRIERS)('over %s fails where the message to one member reached another beside the room\'s', async (carrier) => {
        expect(await runRecipientVerdict(requireFastCell(carrier), 'recipientB', [TO_THE_ROOM, TO_THE_RECEIVER])).toBe(false);
    });

    it('over rtc passes on a refusal before any attempt, with no arrival anywhere', async () => {
        const { sender, receiver, recipientB } = requireFastCell('rtc');

        expect(await runVerdict(sender, REFUSED_UNSUPPORTED)).toBe(true);
        expect(await runVerdict(sender, ONE_WS_ATTEMPT)).toBe(false);
        for (const recipe of [sender, receiver, recipientB]) {
            expect(toExpectedArrivals(recipe)).toEqual([{ count: 1, absent: true }]);
        }
    });
});
