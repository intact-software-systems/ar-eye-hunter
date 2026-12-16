import { describe, expect, it } from 'vitest';

import { isRallarBlackBoxTestMessagesSendCommand } from '@shared-test/rallar-bb-test/alm/is-rallar-black-box-test-messages-send-command.ts';
import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import type { AlmConformanceRole } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import { computeAlmRecipeRunTimeoutMs } from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import { createAlmConformanceRecipes, type AlmConformanceScenario } from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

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
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput(carrier), trackBreakListener: 'record' })
        .find((candidate) => candidate.scenarioKey === KEY);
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

        it('reads each lost send\'s handle once it ended, within its lifetime, and leaves its end to the assessment', () => {
            const ids = toIds(recipe);
            for (let seq = 1; seq <= SENDS; seq += 1) {
                const lost = seq === ORIGIN_LOSS_SEQ || seq === RELAY_LOSS_SEQ;
                const observe = `${prefix}-observe-acknowledged-${seq}`;

                expect(ids[ids.indexOf(observe) + 1], `${seq}`).toEqual(lost ? expect.not.stringContaining('-assert-') : `${prefix}-assert-reached-${seq}`);
                expect(toCommand(recipe, observe).timeoutMs, `${seq}`).toBeGreaterThanOrEqual(lost ? 30_000 : 0);
            }
            expect(ids.filter((id) => /-assert-(?:reached|lost)-[35]/.test(id))).toEqual([]);
        });

        it('records, once its track is done, the gap request for the relayed loss and each lost send\'s repair', () => {
            const record = toCommand(recipe, `${prefix}-lost-record`);
            const ids = toIds(recipe);

            expect(ids.indexOf(record.commandId!)).toBe(ids.indexOf(`alm-rtc-${KEY}-cues-${origin}-cue-${origin}-done-sent`) + 1);
            expect(record).toMatchObject({
                kind: 'parallel',
                continueOnFailure: true,
                groups: [
                    {
                        groupId: `request-${RELAY_LOSS_SEQ}`,
                        commands: [{
                            commandId: `${prefix}-gap-request-${RELAY_LOSS_SEQ}`,
                            timeoutMs: 1_000,
                            match: {
                                topic: 'rallar.browser.alm.outbound_diagnostics',
                                contains: `"targetMsgId":"{resultCache.${prefix}-send-${RELAY_LOSS_SEQ + 1}.value.msgId}"`,
                                payloadFields: { 'data.kind': 'control-admission', 'data.outcome': 'committed', 'data.nackReason': 'gap' }
                            }
                        }]
                    },
                    ...[ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ].map((seq) => ({
                        groupId: `repair-${seq}`,
                        commands: [{
                            commandId: `${prefix}-repair-stored-${seq}`,
                            timeoutMs: 1_000,
                            match: {
                                topic: 'rallar.browser.alm.outbound_diagnostics',
                                contains: `"msgId":"{resultCache.${prefix}-send-${seq}.value.msgId}"`,
                                payloadFields: { 'data.kind': 'commit-phases', 'data.origin': 'repair', 'data.commitOutcome': 'committed' }
                            }
                        }]
                    }))
                ]
            });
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
        'has %s read its arrivals of every other track, entered at its first send, omitting nothing, and record its give-ups',
        (role) => {
            const recipe = toRecipe(toScenario('rtc'), role);
            const prefix = `alm-rtc-${KEY}-${role}`;
            const tracks = ORIGINS.filter((origin) => origin !== role);
            const expected = tracks.length * SENDS;

            expect(toIds(recipe).filter((id) => id.includes('-received-'))).toEqual([`${prefix}-received-${expected + 1}`]);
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
                const told = (seq: number) =>
                    role === 'sender' ? [] : [{
                        commandId: `${prefix}-told-gave-up-${seq}-${origin}`,
                        match: {
                            topic: 'rallar.browser.alm.storage',
                            payloadFields: {
                                'data.kind': 'ordering-track-break-reported',
                                'data.trackBreak.kind': 'skipped',
                                'data.trackBreak.orderingKey': `alm-rtc-${KEY}:${origin}`,
                                'data.trackBreak.fromSeq': seq,
                                'data.trackBreak.throughSeq': seq,
                                'data.trackBreak.reason': 'gave-up'
                            }
                        }
                    }];
                expect(toCommand(recipe, `${prefix}-skip-record-${origin}`)).toMatchObject({
                    kind: 'parallel',
                    continueOnFailure: true,
                    groups: [ORIGIN_LOSS_SEQ, RELAY_LOSS_SEQ].map((seq) => ({
                        groupId: `skipped-${seq}`,
                        commands: [{
                            commandId: `${prefix}-gave-up-${seq}-${origin}`,
                            match: {
                                topic: 'rallar.browser.alm.inbound_diagnostics',
                                contains: `"trackKey":"alm-rtc-${KEY}:${origin}:`,
                                payloadFields: { 'data.kind': 'ordering-skip', 'data.fromSeq': seq, 'data.throughSeq': seq, 'data.reason': 'gave-up' }
                            }
                        }, ...told(seq)]
                    }))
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
