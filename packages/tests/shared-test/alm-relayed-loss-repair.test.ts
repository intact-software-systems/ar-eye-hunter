import { describe, expect, it } from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import { computeAssertCommandOutcome } from '@shared-test/rallar-bb-test/assert/compute-assert-command-outcome.ts';
import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { computeAlmRecipeRunTimeoutMs } from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import { createAlmConformanceRecipes, type AlmConformanceScenario } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestCommandOutcome,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { LANE_RECIPE_RUN_MS } from './compute-alm-lane-worst-case-cell-ms.ts';

const KEY = 'relayed-loss-repair';
const ORIGINS: readonly AlmConformanceRole[] = ['sender', 'receiver'];
const SENDS = 6;
const ORIGIN_LOSS_SEQ = 3;
const RELAY_LOSS_SEQ = 5;
/** The publication cadence: one send every two seconds. */
const CADENCE_MS = 2_000;

type Scenario = AlmConformanceScenario & { readonly recipientB: RallarBlackBoxTestRecipe; };

function toScenario(carrier: AlmConformanceCarrier): Scenario {
    const scenario = createAlmConformanceRecipes(toConformanceInput(carrier)).find((candidate) => candidate.scenarioKey === KEY);
    if (scenario?.recipientB === undefined) {
        throw new Error(`The generated ${KEY} scenario over ${carrier} must declare recipient-b.`);
    }
    return { ...scenario, recipientB: scenario.recipientB };
}

function toRecipe(scenario: Scenario, role: AlmConformanceRole): RallarBlackBoxTestRecipe {
    return role === 'recipient-b' ? scenario.recipientB : role === 'sender' ? scenario.sender : scenario.receiver;
}

function toIds(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.map((command) => command.commandId ?? '');
}

function toCommand(recipe: RallarBlackBoxTestRecipe, commandId: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === commandId);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${commandId}.`);
    }
    return command;
}

/** The ids of the recipe's commands strictly between two ids. */
function toBetween(recipe: RallarBlackBoxTestRecipe, after: string, before: string): readonly string[] {
    const ids = toIds(recipe);
    expect(ids.indexOf(after)).toBeLessThan(ids.indexOf(before));
    return ids.slice(ids.indexOf(after) + 1, ids.indexOf(before));
}

/**
 * Runs the lost send's handle read against `observed`, the value the page's observe returned, then judges the two
 * assertions after it over the result cache; the ids of those that fail.
 */
async function readLostHandleFailures(
    recipe: RallarBlackBoxTestRecipe,
    seq: number,
    observed: RallarBlackBoxTestCommandOutcome['value']
): Promise<readonly string[]> {
    const ids = toIds(recipe);
    const observeAt = ids.findIndex((id) => id.endsWith(`-observe-acknowledged-${seq}`));
    const runtime = createDefaultRallarBlackBoxTestRuntime({ commandRunner: () => ({ status: 'ok', value: observed }) });
    expect((await runtime.run(recipe.commands[observeAt]!)).status).toBe('ok');
    return recipe.commands.slice(observeAt + 1, observeAt + 3).flatMap((command) => {
        if (command.kind !== 'assert') {
            throw new Error(`${command.commandId} is not an assertion.`);
        }
        const outcome = computeAssertCommandOutcome({
            command: { ...command, commandId: command.commandId! },
            state: runtime.state(),
            config: undefined
        });
        return outcome.status === 'ok' ? [] : [command.commandId!.slice(command.commandId!.indexOf('-assert-') + 1)];
    });
}

describe('the relayed-loss-repair cell', () => {
    it('runs over the RTC carriers in the three-agent family, never over ws', () => {
        expect(toScenario('rtc').scenarioKey).toBe(KEY);
        expect(toScenario('rtc-with-ws-fallback').scenarioKey).toBe(KEY);
        expect(createAlmConformanceRecipes(toConformanceInput('ws')).some((scenario) => scenario.scenarioKey === KEY)).toBe(false);
    });

    describe.each(ORIGINS)('the %s track', (origin) => {
        const prefix = `alm-rtc-${KEY}-${origin}`;
        const recipe = toRecipe(toScenario('rtc'), origin);

        it(`sends ${SENDS} receipted sends on its own ordering key, one cadence apart`, () => {
            const sends = recipe.commands.filter(isRallarBlackBoxTestMessagesSendCommand).filter((send) => send.typeId.endsWith(`.${KEY}`));

            expect(sends.map((send) => send.seq)).toEqual(Array.from({ length: SENDS }, (_, index) => index + 1));
            for (const send of sends) {
                expect(send).toMatchObject({ ack: 'receiver', orderingKey: `alm-rtc-${KEY}:${origin}`, reliability: 'at-least-once' });
            }
            for (let seq = 2; seq <= SENDS; seq += 1) {
                const pauses = toBetween(recipe, `${prefix}-send-${seq - 1}`, `${prefix}-send-${seq}`)
                    .map((id) => toCommand(recipe, id))
                    .filter((command) => command.kind === 'wait' && command.absent === true);
                expect(pauses.map((pause) => pause.timeoutMs), `before send ${seq}`).toEqual([CADENCE_MS]);
            }
        });

        it(`loses exactly one frame of its own at send ${ORIGIN_LOSS_SEQ} and reads no handle until send ${RELAY_LOSS_SEQ - 1} left`, () => {
            const arm = toCommand(recipe, `${prefix}-origin-loss`);
            const release = toCommand(recipe, `${prefix}-origin-loss-release`);

            expect(arm).toMatchObject({ kind: 'fault.inject', carrier: 'rtc', action: { rewrite: 'strip-proof' }, remaining: 1 });
            expect(release).toMatchObject({ kind: 'fault.inject', faultId: (arm as { faultId: string; }).faultId, remaining: 0 });
            expect(toBetween(recipe, `${prefix}-send-${ORIGIN_LOSS_SEQ - 1}`, `${prefix}-send-${ORIGIN_LOSS_SEQ}`)).toContain(arm.commandId);
            const sentPastTheLoss = toBetween(recipe, `${prefix}-send-${ORIGIN_LOSS_SEQ}`, `${prefix}-send-${RELAY_LOSS_SEQ - 1}`);
            expect(sentPastTheLoss.filter((id) => id.includes('-observe-acknowledged-'))).toEqual([]);
            expect(toCommand(recipe, `${prefix}-assert-origin-loss-acted`)).toMatchObject({
                source: `resultCache.${release.commandId}.value.acted.rewrite`,
                operator: 'gte',
                expected: 1
            });
        });

        it('names a lost send a receiver gave up before comparing its handle\'s state', () => {
            for (const seq of [ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ]) {
                const ids = toIds(recipe);
                const named = `${prefix}-assert-lost-${seq}-repaired-before-a-receiver-gave-it-up`;

                expect(toCommand(recipe, named)).toMatchObject({
                    kind: 'assert',
                    source: `resultCache.${prefix}-observe-acknowledged-${seq}.value.failure.kind`,
                    operator: 'notEquals',
                    expected: 'receipt-exhausted'
                });
                expect(ids.indexOf(named)).toBe(ids.indexOf(`${prefix}-observe-acknowledged-${seq}`) + 1);
                expect(ids.indexOf(`${prefix}-assert-reached-${seq}`)).toBe(ids.indexOf(named) + 1);
            }
            expect(toIds(recipe).filter((id) => id.includes('-repaired-before-a-receiver-gave-it-up'))).toHaveLength(2);
        });

        it.each([ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ])(
            'fails send %i by name when a receiver gave it up, and passes it once every receipt arrived',
            async (seq) => {
                const gaveUp = await readLostHandleFailures(recipe, seq, {
                    state: 'failed',
                    failure: { kind: 'receipt-exhausted' }
                });
                const repaired = await readLostHandleFailures(recipe, seq, { state: 'acknowledged' });

                expect(gaveUp).toEqual([`assert-lost-${seq}-repaired-before-a-receiver-gave-it-up`, `assert-reached-${seq}`]);
                expect(repaired).toEqual([]);
            }
        );

        it('reads every handle acknowledged, the lost one within its lifetime', () => {
            for (let seq = 1; seq <= SENDS; seq += 1) {
                expect(toCommand(recipe, `${prefix}-assert-reached-${seq}`)).toMatchObject({ expected: 'acknowledged' });
            }
            for (const seq of [ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ]) {
                expect(toCommand(recipe, `${prefix}-observe-acknowledged-${seq}`).timeoutMs).toBeGreaterThanOrEqual(30_000);
            }
        });

        it(`sends ${RELAY_LOSS_SEQ} only once both other pages armed a loss of one frame they write`, () => {
            for (const hop of ['sender', 'receiver', 'recipient-b'].filter((role) => role !== origin) as AlmConformanceRole[]) {
                const hopRecipe = toRecipe(toScenario('rtc'), hop);
                const hopPrefix = `alm-rtc-${KEY}-${hop}`;
                const hopCues = `alm-rtc-${KEY}-cues-${hop}`;
                const originCues = `alm-rtc-${KEY}-cues-${origin}`;
                const arm = toCommand(hopRecipe, `${hopPrefix}-relay-loss-${origin}`);

                expect(arm).toMatchObject({ kind: 'fault.inject', carrier: 'rtc', action: { rewrite: 'strip-proof' }, remaining: 1 });
                expect(toBetween(hopRecipe, `${hopCues}-cue-arm-${origin}-received`, `${hopCues}-cue-${hop}-armed-${origin}`))
                    .toEqual([arm.commandId]);
                expect(toBetween(recipe, `${originCues}-cue-${hop}-armed-${origin}-received`, `${prefix}-send-${RELAY_LOSS_SEQ}`).length)
                    .toBeGreaterThan(0);
                expect(toBetween(recipe, `${prefix}-assert-reached-${RELAY_LOSS_SEQ - 1}`, `${originCues}-cue-arm-${origin}`)).not.toContain(
                    `${prefix}-send-${RELAY_LOSS_SEQ}`
                );
                expect(toCommand(hopRecipe, `${hopPrefix}-relay-loss-${origin}-release`)).toMatchObject({
                    faultId: (arm as { faultId: string; }).faultId,
                    remaining: 0
                });
                expect(toBetween(hopRecipe, `${hopCues}-cue-${origin}-done-received`, `${hopPrefix}-relay-loss-${origin}-release`)).toEqual([]);
            }
        });
    });

    it('starts the owner\'s track only once the sender\'s track is done', () => {
        const owner = toRecipe(toScenario('rtc'), 'receiver');

        expect(toBetween(owner, `alm-rtc-${KEY}-cues-receiver-cue-sender-done-received`, `alm-rtc-${KEY}-receiver-send-1`))
            .not.toContain(`alm-rtc-${KEY}-receiver-send-2`);
    });

    it.each(['sender', 'receiver', 'recipient-b'] as const)(
        'has %s receive every other track in full, entered at its first send and omitting nothing',
        (role) => {
            const recipe = toRecipe(toScenario('rtc'), role);
            const prefix = `alm-rtc-${KEY}-${role}`;
            const tracks = ORIGINS.filter((origin) => origin !== role);
            const expected = tracks.length * SENDS;

            expect(toCommand(recipe, `${prefix}-received-${expected}`)).toMatchObject({ count: expected, absent: false });
            expect(toCommand(recipe, `${prefix}-received-${expected + 1}`)).toMatchObject({ count: expected + 1, absent: true });
            for (const origin of tracks) {
                expect(JSON.stringify(toCommand(recipe, `${prefix}-entered-${origin}`))).toContain(`"trackKey\\":\\"alm-rtc-${KEY}:${origin}:`);
                expect(toCommand(recipe, `${prefix}-entered-${origin}`)).toMatchObject({
                    match: { payloadFields: { 'data.status': 'entered', 'data.priorSeq': 0 } }
                });
                expect(toCommand(recipe, `${prefix}-no-omitted-${origin}`)).toMatchObject({
                    absent: true,
                    match: { payloadFields: { 'data.status': 'omitted' } }
                });
            }
        }
    );

    it('extends each role\'s run budget past the ordinary one by the waits that span both tracks', () => {
        const scenario = toScenario('rtc');
        for (const role of ['sender', 'receiver', 'recipient-b'] as const) {
            expect(computeAlmRecipeRunTimeoutMs(toRecipe(scenario, role), LANE_RECIPE_RUN_MS)).toBeGreaterThan(LANE_RECIPE_RUN_MS);
        }
    });
});
