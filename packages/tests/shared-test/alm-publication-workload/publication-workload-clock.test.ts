import { describe, expect, it } from 'vitest';

import {
    validatePublicationWorkloadParameters,
    type PublicationWorkloadParameters
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import {
    createDefaultRallarBlackBoxTestRuntime,
    type RallarBlackBoxTestCommand,
    type RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/mod.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';

import { API_STARTED_AT_EPOCH_MS, createSkewedAgent, toSteadyConfigAnswer, toSteadyTimeAnswer } from '../rallar-bb-clock/skewed-agent-clock.ts';
import { toNestedCommands } from '../to-nested-commands.ts';
import {
    createRecipes,
    createRoles,
    expectAdmittedRecipe,
    FILLER,
    FRAME_TYPE_ID,
    GRANTED_POINT,
    ONE_CHURNER,
    POINT,
    toCommandsAfterBarrier
} from './publication-workload-test-point.ts';

const API_TIME_POINT: PublicationWorkloadParameters = { ...POINT, clock: { kind: 'api-time' } };
const UNKNOWN_CLOCK_KIND: string = 'gps';
const TRANSIT_MS = 20;
const AGE_GUARDS = [
    'publication-workload-subscriber-assert-every-copy-aged',
    'publication-workload-subscriber-assert-ages-cover-copies'
];

interface TwoAgentRunInput {
    readonly publisherSkewMs: number;
    readonly subscriberSkewMs: number;
    /** The payload the subscriber's page logs for a frame the publisher's loop resolved. */
    readonly toDeliveredPayload: (payload: ApiJsonObject) => ApiJsonObject;
}

function createAgent(skewMs: number) {
    return createSkewedAgent({ skewMs, toTimeAnswer: toSteadyTimeAnswer(8, 8), toConfigAnswer: toSteadyConfigAnswer });
}

function toMeasureCommand(recipe: RallarBlackBoxTestRecipe): RallarBlackBoxTestCommand {
    const measure = recipe.commands[0];
    if (measure.kind !== 'clock.offset') {
        throw new Error(`The recipe ${recipe.recipeId} starts with ${measure.kind}, not with its clock.`);
    }
    return measure;
}

/** Where a recipe measures its clock, and the command each measurement runs under. */
function toClockMeasurements(recipe: RallarBlackBoxTestRecipe) {
    const toPlace = (index: number): string => {
        const previous = recipe.commands[index - 1];
        return previous === undefined
            ? 'before the sign-in'
            : previous.kind === 'barrier'
            ? `after the ${previous.barrierId.replace('publication-workload-', '')} barrier`
            : previous.kind === 'messages.received'
            ? 'after the count'
            : `after ${previous.commandId}`;
    };
    return recipe.commands.flatMap((command, index) =>
        toNestedCommands([command]).some((nested) => nested.kind === 'clock.offset')
            ? [{ place: toPlace(index), commandId: command.commandId }]
            : []
    );
}

/**
 * The publisher's own loop resolved on its own skewed clock after its own measurement; each frame then reaches the
 * subscriber's page `TRANSIT_MS` of true time later, whose own count and guards judge it.
 */
async function runTwoSkewedAgents(input: TwoAgentRunInput) {
    const { publisher, subscriber } = createRecipes(API_TIME_POINT);
    const loop = publisher.recipe.commands.find((command) => command.commandId === 'publication-workload-publisher-frames');
    const publisherAgent = createAgent(input.publisherSkewMs);
    await publisherAgent.configure();
    const publisherClock = await publisherAgent.runtime.run(toMeasureCommand(publisher.recipe));
    const windowStartedAtEpochMs = API_STARTED_AT_EPOCH_MS + 60_000;
    let trueEpochMs = windowStartedAtEpochMs;
    const frames: Readonly<{ sentAtTrueEpochMs: number; payload: ApiJsonObject; }>[] = [];
    // The loop runs in a runtime that answers its sends, and holds the publisher's own measured clock result.
    const sender = createDefaultRallarBlackBoxTestRuntime({
        now: () => trueEpochMs + input.publisherSkewMs,
        sleep: async (ms) => {
            trueEpochMs += ms;
        },
        commandRunner: (command, context) => {
            if (command.kind === 'clock.offset') {
                return { status: 'ok', value: publisherClock.value, nextStatus: context.state().status };
            }
            if (command.kind !== 'messages.send' || !('payload' in command) || !isApiJsonObject(command.payload)) {
                return undefined;
            }
            frames.push({ sentAtTrueEpochMs: trueEpochMs, payload: command.payload });
            return { status: 'ok', value: {}, nextStatus: context.state().status };
        }
    });
    await sender.run(toMeasureCommand(publisher.recipe));
    const sent = await sender.run(loop!);

    const subscriberAgent = createAgent(input.subscriberSkewMs);
    await subscriberAgent.configure();
    const subscriberClock = await subscriberAgent.runtime.run(toMeasureCommand(subscriber.recipe));
    frames.forEach(({ sentAtTrueEpochMs, payload }, index) => {
        subscriberAgent.setApiEpochMs(sentAtTrueEpochMs + TRANSIT_MS);
        subscriberAgent.runtime.receiveRallarBrowserEvent({
            kind: 'message',
            topic: 'rallar.browser.messages.rtc.message',
            connection: 'publication-workload-subscriber',
            transport: 'messages.rtc',
            typeId: FRAME_TYPE_ID,
            data: {
                msgId: `msg-${index}`,
                typeId: FRAME_TYPE_ID,
                transport: 'rtc',
                payload: input.toDeliveredPayload(payload),
                traceId: `trace-${index}`,
                corrId: `msg-${index}`
            }
        });
    });
    const failed: string[] = [];
    const commands = toCommandsAfterBarrier(subscriber.recipe, 'publication-workload-complete')
        .filter((command) => command.kind !== 'stats');
    for (const command of commands) {
        const result = await subscriberAgent.runtime.run(command);
        if (!result.ok) {
            failed.push(result.commandId);
        }
    }
    const received = subscriberAgent.runtime.state().resultCache['publication-workload-subscriber-received']?.value;
    return {
        sent: sent.error?.message ?? 'sent',
        clocks: [publisherClock, subscriberClock].map(({ value }) => isApiJsonObject(value) ? value : {}),
        payloads: frames.map(({ payload }) => payload),
        failed,
        sampleAge: isApiJsonObject(received) && isApiJsonObject(received.sampleAge) ? received.sampleAge : {}
    };
}

const KEEP_PAYLOAD: TwoAgentRunInput['toDeliveredPayload'] = (payload) => payload;

describe('the delivered age of a point on the API\'s clock, between agents whose clocks differ', () => {
    it.each([
        ['the publisher 5 s ahead', 5_000, 0],
        ['the publisher 5 s behind', -5_000, 0],
        ['the subscriber 5 s ahead', 0, 5_000],
        ['the subscriber 5 s behind', 0, -5_000],
        ['the two 10 s apart', 5_000, -5_000],
        ['no skew', 0, 0]
    ])('passes every guard with 60 ages of 20 ms with %s', async (_label, publisherSkewMs, subscriberSkewMs) => {
        const run = await runTwoSkewedAgents({ publisherSkewMs, subscriberSkewMs, toDeliveredPayload: KEEP_PAYLOAD });

        expect(run.sent).toBe('sent');
        expect(run.failed).toEqual([]);
        // The same two legs of every request bias both offsets alike, so the two cancel to the transit itself.
        expect(run.sampleAge).toMatchObject({
            unrecordedSamples: 0,
            ageMs: { count: 60, min: TRANSIT_MS, max: TRANSIT_MS },
            clock: { zeroedSamples: 0, lowestAgeMs: TRANSIT_MS }
        });
        expect(run.clocks.map(({ uncertaintyMs }) => uncertaintyMs)).toEqual([11, 11]);
        // The stamp keeps its 13 digits, so a frame keeps its declared size.
        expect(new TextEncoder().encode(JSON.stringify(run.payloads[59])).length).toBe(256);
    });

    it('still fails both age guards on a frame that lost its stamp', async () => {
        const run = await runTwoSkewedAgents({
            publisherSkewMs: 5_000,
            subscriberSkewMs: 0,
            toDeliveredPayload: (payload) => payload.seq === 30 ? { seq: 30, pad: FILLER } : payload
        });

        expect(run.failed).toEqual(AGE_GUARDS);
        expect(run.sampleAge).toMatchObject({ unrecordedSamples: 1, ageMs: { count: 59 } });
    });

    it('still fails both age guards on a frame stamped a second after it arrived', async () => {
        const run = await runTwoSkewedAgents({
            publisherSkewMs: 0,
            subscriberSkewMs: 5_000,
            toDeliveredPayload: (payload) => payload.seq === 30 ? { ...payload, sentAtEpochMs: Number(payload.sentAtEpochMs) + 1_020 } : payload
        });

        expect(run.failed).toEqual(AGE_GUARDS);
        expect(run.sampleAge).toMatchObject({ unrecordedSamples: 1, clock: { zeroedSamples: 0, lowestAgeMs: -1_000 } });
    });
});

describe('a point\'s clock', () => {
    it('has publishers and subscribers measure before they sign in and again after the window, and only the stamp and the age read the first', () => {
        for (const point of [API_TIME_POINT, { ...GRANTED_POINT, clock: { kind: 'api-time' } } as const]) {
            for (const { kind, recipe } of createRoles(point)) {
                const clockId = `publication-workload-${kind}-clock`;
                const readers = recipe.commands.filter((command) => 'clockFrom' in command);

                expect(toClockMeasurements(recipe), kind).toEqual(
                    kind === 'excluded' ? [] : [
                        { place: 'before the sign-in', commandId: clockId },
                        {
                            place: kind === 'publisher' ? 'after the complete barrier' : 'after the count',
                            commandId: `${clockId}-after`
                        }
                    ]
                );
                expect(readers.map((command) => [command.commandId, 'clockFrom' in command ? command.clockFrom : undefined]))
                    .toEqual(
                        kind === 'publisher'
                            ? [['publication-workload-publisher-frames', clockId]]
                            : kind === 'subscriber'
                            ? [['publication-workload-subscriber-received', clockId]]
                            : []
                    );
                expectAdmittedRecipe(recipe);
            }
        }
    });

    it('records a second reading that fails and goes on with the recipe', async () => {
        const { subscriber } = createRecipes(API_TIME_POINT);
        const agent = createSkewedAgent({
            skewMs: 0,
            toTimeAnswer: () => ({ outwardMs: 5, returnMs: 5, status: 500 }),
            toConfigAnswer: toSteadyConfigAnswer
        });
        await agent.configure();
        const after = subscriber.recipe.commands.find((command) => command.commandId === 'publication-workload-subscriber-clock-after');

        const run = await agent.runtime.run({
            kind: 'recipe.run',
            commandId: 'run',
            recipe: { ...subscriber.recipe, commands: [after!, { kind: 'health', commandId: 'next' }] }
        });

        expect(run.ok, run.error?.message).toBe(true);
        const { resultCache } = agent.runtime.state();
        expect(resultCache.next.ok).toBe(true);
        expect(resultCache['publication-workload-subscriber-clock-after'].value).toMatchObject({
            results: [{ result: { ok: false, error: { code: 'RALLAR_BLACK_BOX_CLOCK_OFFSET_NOT_MEASURED' } } }]
        });
    });

    it('has the group-created barrier wait out another agent\'s measurement as well', () => {
        const toTimeouts = (point: PublicationWorkloadParameters) =>
            createRoles(point).map(({ recipe }) =>
                recipe.commands.find((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-group-created')?.timeoutMs
            );

        expect(toTimeouts(API_TIME_POINT)).toEqual([60_000, 60_000]);
        expect(toTimeouts(POINT)).toEqual([45_000, 45_000]);
        // An excluded member measures nothing and still waits for those that do.
        expect(new Set(toTimeouts({ ...GRANTED_POINT, clock: { kind: 'api-time' } }))).toEqual(new Set([60_000]));
    });

    it('leaves a point on its agents\' own clocks with no measurement and no reference', () => {
        expect(JSON.stringify(createRoles(POINT))).not.toMatch(/clock/i);
    });

    it('is one of the two kinds, and takes no churn on the API\'s clock', () => {
        const toIssues = (overrides: Partial<PublicationWorkloadParameters>) =>
            validatePublicationWorkloadParameters({ ...POINT, ...overrides }).map(({ path, code }) => [path, code]);

        expect(toIssues({ clock: { kind: 'api-time' } })).toEqual([]);
        expect(toIssues({ clock: { kind: UNKNOWN_CLOCK_KIND } as never })).toEqual([['$.clock', 'invalid-clock']]);
        expect(toIssues({ clock: { kind: 'api-time' }, churn: ONE_CHURNER })).toEqual([['$.clock', 'api-time-with-churn']]);
        expect(toIssues({ churn: ONE_CHURNER })).toEqual([]);
    });
});
