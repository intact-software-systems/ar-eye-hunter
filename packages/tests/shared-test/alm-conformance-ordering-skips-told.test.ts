import { describe, expect, it } from 'vitest';

import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { CreateAlmConformanceRecipesInput } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const KEY = 'ordering-skips-told';
const CUES = `alm-rtc-${KEY}-cues`;
/** The earliest and the latest a session gives a gap up after it opens. */
const EARLIEST_GIVE_UP_MS = AL_MESSAGE_RESOURCE_LIMITS.gapRenewalIntervalsMs.reduce((sum, intervalMs) => sum + intervalMs, 0);
const LATEST_GIVE_UP_MS = EARLIEST_GIVE_UP_MS * AL_MESSAGE_RESOURCE_LIMITS.gapRenewalMaxStretch;
/** A held copy's rows outlive its lifetime by one work claim. */
const WORK_CLAIM_MS = 10_000;

function findCell(input: CreateAlmConformanceRecipesInput): AlmConformanceScenario | undefined {
    return createAlmConformanceRecipes(input).find((scenario) => scenario.scenarioKey === KEY);
}

function requireCell(input: CreateAlmConformanceRecipesInput): AlmConformanceScenario {
    const cell = findCell(input);
    if (cell === undefined) {
        throw new Error(`Missing ${KEY} over ${input.carrier}.`);
    }
    return cell;
}

function toNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.map((command) => (command.commandId ?? '').replace(`${recipe.recipeId}-`, ''));
}

function findCommand(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === `${recipe.recipeId}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

/** Every place is in the recipe, each after the one before it. */
function expectAscending(places: readonly number[]): void {
    expect(places.every((place) => place >= 0)).toBe(true);
    expect([...places].sort((left, right) => left - right)).toEqual(places);
    expect(new Set(places).size).toBe(places.length);
}

/** The sends of the cell's own type: a cue travels on a type of its own. */
function toTrackSends(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestMessagesSendCommand[] {
    return recipe.commands
        .filter((command): command is RallarBlackBoxTestMessagesSendCommand => command.kind === 'messages.send')
        .filter((send) => !send.typeId.endsWith('-cues'));
}

describe('ordering-skips-told', () => {
    it.each(['ws', 'rtc-with-ws-fallback'] as const satisfies readonly AlmConformanceCarrier[])(
        'runs over rtc alone, never over %s, where the WS server orders the track',
        (carrier) => {
            expect(findCell(toConformanceInput(carrier))).toBeUndefined();
        }
    );

    it('sends four on its track, holds the second by its message id once the receiver cued the first, and releases it only after the receiver cued the fourth', () => {
        const { sender } = requireCell(toConformanceInput('rtc'));
        const names = toNames(sender);
        const place = (name: string) => names.indexOf(name);

        expect(toTrackSends(sender).map((send) => [send.seq, send.orderingKey])).toEqual(
            [1, 2, 3, 4].map((seq) => [seq, `alm-rtc-${KEY}`])
        );
        const deliveredCue = sender.commands.findIndex((command) => command.commandId === `${CUES}-sender-cue-delivered-1-received`);
        const skippedCue = sender.commands.findIndex((command) => command.commandId === `${CUES}-sender-cue-skipped-2-3-received`);
        expectAscending([place('send-1'), deliveredCue, place('hold-rtc'), place('send-2'), place('hold-message-2-rtc')]);
        expect(deliveredCue).toBeGreaterThan(place('assert-admitted-1'));
        expect(place('send-3')).toBeGreaterThan(place('hold-message-2-rtc'));
        expectAscending([place('send-4'), skippedCue, place('release-message-2-rtc')]);
        expect(findCommand(sender, 'hold-message-2-rtc')).toMatchObject({ kind: 'fault.inject', remaining: 'until-cleared' });
        expect(findCommand(sender, 'release-message-2-rtc')).toMatchObject({ kind: 'fault.inject', remaining: 0 });
        expect(sender.commands[skippedCue]?.timeoutMs).toBeGreaterThan(LATEST_GIVE_UP_MS);
    });

    it('gives the third a lifetime that ends before the earliest give-up while its rows outlast the latest', () => {
        const { sender } = requireCell(toConformanceInput('rtc'));
        const [first, second, third, fourth] = toTrackSends(sender);

        expect([first, second, fourth].map((send) => send?.ttlMs)).toEqual([undefined, undefined, undefined]);
        expect(third?.ttlMs).toBeLessThan(EARLIEST_GIVE_UP_MS);
        expect((third?.ttlMs ?? 0) + WORK_CLAIM_MS).toBeGreaterThan(LATEST_GIVE_UP_MS);
    });

    it('has the receiver read the first, cue it, then read the fourth after it in order, cue it, and read nothing more', () => {
        const { receiver } = requireCell(toConformanceInput('rtc'));
        const names = toNames(receiver);
        const cueSent = (cue: string) => receiver.commands.findIndex((command) => command.commandId === `${CUES}-receiver-cue-${cue}-sent`);

        expect(names).not.toContain('told-gave-up-2-2');
        expectAscending([
            names.indexOf('received-1'),
            cueSent('delivered-1'),
            names.indexOf('received-2'),
            cueSent('skipped-2-3'),
            names.indexOf('received-3')
        ]);
        expect(findCommand(receiver, 'received-1')).toMatchObject({ kind: 'messages.received', count: 1, absent: false });
        expect(findCommand(receiver, 'received-2')).toMatchObject({ kind: 'messages.received', count: 2, absent: false, ascendingBy: 'seq' });
        expect(findCommand(receiver, 'received-2')).toMatchObject({
            windowMs: 27_000 + LATEST_GIVE_UP_MS,
            timeoutMs: 28_000 + LATEST_GIVE_UP_MS
        });
        expect(findCommand(receiver, 'received-3')).toMatchObject({ kind: 'messages.received', count: 3, absent: true });
    });

    it('waits, where the lane records track breaks, for the receiver\'s app to be told 2 given up and then 3 expired, before the fourth', () => {
        const { receiver, sender } = requireCell({ ...toConformanceInput('rtc'), trackBreakListener: 'record' });
        const names = toNames(receiver);
        const toToldSkip = (fromSeq: number, reason: string) => ({
            kind: 'wait',
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.messages.ordering_track_break',
                payloadPath: 'data',
                payloadFields: {
                    'data.orderingKey': `alm-rtc-${KEY}`,
                    'data.fromSeq': fromSeq,
                    'data.throughSeq': fromSeq,
                    'data.reason': reason
                }
            }
        });

        expect(findCommand(receiver, 'connect')).toMatchObject({ rallar: { trackBreakListener: 'record' } });
        expect(findCommand(sender, 'connect')).not.toMatchObject({ rallar: { trackBreakListener: 'record' } });
        expect([names.indexOf('told-gave-up-2-2'), names.indexOf('told-held-message-expired-3-3')])
            .toEqual([names.indexOf('received-2') - 2, names.indexOf('received-2') - 1]);
        expect(findCommand(receiver, 'told-gave-up-2-2')).toMatchObject(toToldSkip(2, 'gave-up'));
        expect(findCommand(receiver, 'told-held-message-expired-3-3')).toMatchObject(toToldSkip(3, 'held-message-expired'));
        expect(findCommand(receiver, 'told-gave-up-2-2').timeoutMs).toBeGreaterThan(LATEST_GIVE_UP_MS);
    });
});
