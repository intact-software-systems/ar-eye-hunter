import { describe, expect, it } from 'vitest';

import { computeAlmReceivedSampleAge } from '@shared-test/rallar-bb-test/alm/messages-received/compute-alm-received-sample-age.ts';
import type { RallarBlackBoxClockOffset } from '@shared-test/rallar-bb-test/clock/compute-rallar-black-box-clock-offset.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { createDefaultRallarBlackBoxTestRuntime, type RallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/mod.ts';
import { RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { isApiJsonObject, type ApiJsonObject } from '@shared/api/api-json-value.ts';

import { toAlmMessagesReceivedCommand } from '../alm-messages-received-boundaries.ts';
import { createSkewedAgent, toSteadyConfigAnswer } from './skewed-agent-clock.ts';

const SENT_AT_EPOCH_MS = 1_800_000_000_000;
/** An agent 5 s ahead of the API that knows its offset to 10 ms either way. */
const OFFSET: RallarBlackBoxClockOffset = {
    reference: 'api-time',
    offsetMs: -5_000,
    uncertaintyMs: 10,
    measuredAtEpochMs: SENT_AT_EPOCH_MS
};
/** This agent's 10 ms and the 252 ms at most the sender's offset may be uncertain by. */
const TOLERANCE_MS = 262;

/** A copy stamped on the API's clock that arrived `ageMs` later by the corrected clock of the agent above. */
function toArrival(ageMs: number, sentAtEpochMs: number | string = SENT_AT_EPOCH_MS) {
    return { atEpochMs: SENT_AT_EPOCH_MS + ageMs + 5_000, copy: { typeId: 'chat', payload: { sentAtEpochMs } } };
}

function readAge(arrivals: readonly ReturnType<typeof toArrival>[]) {
    return computeAlmReceivedSampleAge(arrivals, 'sentAtEpochMs', OFFSET);
}

function toAdmission(command: ApiJsonObject) {
    return {
        schema: validateJsonSchema(RALLAR_BLACK_BOX_TEST_COMMAND_SCHEMA, command).ok,
        command: validateRallarBlackBoxTestCommand(command).ok
    };
}

describe('the sample age of copies stamped on the API\'s clock', () => {
    it('places each arrival on the API\'s clock before it takes the age', () => {
        expect(readAge([toArrival(20), toArrival(35)])).toMatchObject({
            ageMs: { count: 2, min: 20, max: 35, sum: 55 },
            unrecordedSamples: 0
        });
        expect(readAge([toArrival(20)]).clock).toEqual({ toleranceMs: TOLERANCE_MS, zeroedSamples: 0, lowestAgeMs: 20 });
    });

    it('records an age below zero by no more than the two offsets\' uncertainty as 0, and says how many and how low', () => {
        expect(readAge([toArrival(-1), toArrival(-TOLERANCE_MS), toArrival(0), toArrival(20)])).toMatchObject({
            ageMs: { count: 4, min: 0, max: 20, sum: 20 },
            unrecordedSamples: 0,
            clock: { zeroedSamples: 2, lowestAgeMs: -TOLERANCE_MS }
        });
    });

    it('leaves an age one millisecond below that unrecorded, and a copy with no stamp', () => {
        expect(readAge([toArrival(-TOLERANCE_MS - 1), toArrival(0, '{loop.atEpochMs}'), toArrival(20)])).toMatchObject({
            ageMs: { count: 1, min: 20 },
            unrecordedSamples: 2,
            clock: { zeroedSamples: 0, lowestAgeMs: -TOLERANCE_MS - 1 }
        });
    });

    it('states no lowest age when no copy had one', () => {
        expect(readAge([])).toMatchObject({ unrecordedSamples: 0, clock: { zeroedSamples: 0, lowestAgeMs: null } });
    });
});

describe('a command that names clockFrom', () => {
    const LOOP = { kind: 'loop', count: 1, commands: [{ kind: 'health' }] } as const;

    it('is admitted on a loop, and on a count beside ageFrom', () => {
        expect(toAdmission({ ...LOOP, clockFrom: 'agent-clock' })).toEqual({ schema: true, command: true });
        expect(toAdmission(toAlmMessagesReceivedCommand({ ageFrom: 'sentAtEpochMs', clockFrom: 'agent-clock' })))
            .toEqual({ schema: true, command: true });
    });

    it('is refused blank, and on a count that reads no age', () => {
        expect(toAdmission({ ...LOOP, clockFrom: ' ' })).toEqual({ schema: false, command: false });
        expect(toAdmission(toAlmMessagesReceivedCommand({ ageFrom: 'sentAtEpochMs', clockFrom: '' })))
            .toEqual({ schema: false, command: false });
        expect(toAdmission(toAlmMessagesReceivedCommand({ clockFrom: 'agent-clock' })))
            .toEqual({ schema: true, command: false });
    });

    it('stamps a loop\'s {loop.atEpochMs} on the API\'s clock and leaves its elapsed time and its pacing on the agent\'s', async () => {
        let now = SENT_AT_EPOCH_MS;
        const payloads: ApiJsonObject[] = [];
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            now: () => now,
            sleep: async (ms) => {
                now += ms;
            },
            commandRunner: (command, context) => {
                if (command.kind === 'clock.offset') {
                    return { status: 'ok', value: OFFSET, nextStatus: context.state().status };
                }
                if (command.kind !== 'rtc.send' || !isApiJsonObject(command.send)) {
                    return undefined;
                }
                payloads.push(command.send);
                return { status: 'ok', value: {}, nextStatus: context.state().status };
            }
        });
        await runtime.run({ kind: 'clock.offset', commandId: 'agent-clock' });

        const result = await runtime.run({
            kind: 'loop',
            commandId: 'stamped',
            count: 2,
            intervalMs: 500,
            clockFrom: 'agent-clock',
            commands: [{ kind: 'rtc.send', send: { sentAtEpochMs: '{loop.atEpochMs}', elapsedMs: '{loop.elapsedMs}' } }]
        });

        expect(result.ok, result.error?.message).toBe(true);
        expect(payloads).toEqual([
            { sentAtEpochMs: SENT_AT_EPOCH_MS - 5_000, elapsedMs: 0 },
            { sentAtEpochMs: SENT_AT_EPOCH_MS - 4_500, elapsedMs: 500 }
        ]);
        expect(result.value).toMatchObject({ pacing: { startedAtEpochMs: SENT_AT_EPOCH_MS } });
    });

    it.each([
        ['a loop', { ...LOOP, commandId: 'uses-clock', clockFrom: 'agent-clock' }],
        ['a count', {
            kind: 'messages.received',
            commandId: 'uses-clock',
            connection: 'aliceRtc',
            typeId: 'chat',
            count: 0,
            windowMs: 10,
            ageFrom: 'sentAtEpochMs',
            clockFrom: 'agent-clock'
        }]
    ])('fails %s before it runs when no clock.offset of that id succeeded', async (_label, command) => {
        const agent = createSkewedAgent({
            skewMs: 5_000,
            toTimeAnswer: () => ({ outwardMs: 5, returnMs: 5, status: 500 }),
            toConfigAnswer: toSteadyConfigAnswer
        });
        await agent.configure();
        await agent.runtime.run({ kind: 'clock.offset', commandId: 'agent-clock' });

        const result = await agent.runtime.run(command as RallarBlackBoxTestCommand);

        expect(result.ok).toBe(false);
        expect(result.error).toMatchObject({ code: 'RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED' });
        expect(result.error?.message).toContain('agent-clock');
        expect(agent.runtime.state().events.some((event) => event.commandId?.startsWith('uses-clock:'))).toBe(false);
        expect(result.value ?? {}).not.toHaveProperty('sampleAge');
    });

    it.each(
        [
            ['a result that holds no offset', { status: 'ok', value: { status: 'ready' } }],
            ['an offset of a command that failed', { status: 'failed', value: OFFSET }],
            ['an offset to another clock', { status: 'ok', value: { ...OFFSET, reference: 'peer-clock' } }]
        ] as const
    )('fails a loop whose reference names %s', async (_label, outcome) => {
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            commandRunner: (command, context) => command.commandId === 'agent-clock' ? { ...outcome, nextStatus: context.state().status } : undefined
        });
        await runtime.run({ kind: 'health', commandId: 'agent-clock' });

        const result = await runtime.run({ ...LOOP, commandId: 'uses-clock', clockFrom: 'agent-clock' });

        expect(result.error).toMatchObject({ code: 'RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED' });
    });

    it('fails a loop whose reference names a clock.offset that ran inside another loop', async () => {
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            commandRunner: (command, context) =>
                command.kind === 'clock.offset' ? { status: 'ok', value: OFFSET, nextStatus: context.state().status } : undefined
        });
        await runtime.run({ kind: 'loop', count: 1, commands: [{ kind: 'clock.offset', commandId: 'agent-clock' }] });

        const result = await runtime.run({ ...LOOP, commandId: 'uses-clock', clockFrom: 'agent-clock' });

        expect(result.error).toMatchObject({ code: 'RALLAR_BLACK_BOX_CLOCK_REFERENCE_UNRESOLVED' });
    });
});
