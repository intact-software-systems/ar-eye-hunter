import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    createPublicationWorkloadWindowRecipes,
    type PublicationWorkloadRoleRecipe
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { computePublicationWorkloadVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import type { PublicationWorkloadWindow } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/window/validate-publication-workload-window.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import {
    createDefaultRallarBlackBoxTestRuntime,
    type RallarBlackBoxTestCommandOutcome,
    type RallarBlackBoxTestMessagesSendCommand
} from '@shared-test/rallar-bb-test/mod.ts';

import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toNestedCommands } from '../to-nested-commands.ts';
import { toArrivalRow } from './publication-workload-arrival-rows.ts';
import {
    EXACT_RUN,
    PUBLISHER_SESSION,
    toAdmissionRow,
    toSentAtApiEpochMs,
    toVerdictInput,
    without
} from './publication-workload-run-evidence.ts';
import {
    expectAdmittedRecipe,
    FILLER,
    FRAME_TYPE_ID,
    GRANTED_POINT,
    GROUP,
    ONE_CHURNER,
    POINT,
    QUARTER_LOSS,
    toCommandsAfterBarrier
} from './publication-workload-test-point.ts';

const COMMAND_TYPE_ID = 'room.publication-workload.command.v1';
const WINDOW_STARTED_AT_EPOCH_MS = 1_800_000_000_000;

/** Beside the point's 60 frames 500 ms apart, 30 commands a second apart, each with the product's 30 s lifetime. */
const OBSERVED = { kind: 'observed', commandIntervalMs: 1_000, commandTtlMs: 30_000 } as const;
/** Two of the room's three agents publish, and one only receives. */
const TWO_PUBLISHERS: PublicationWorkloadParameters = { ...POINT, publisherCount: 2 };

const UNKNOWN_WINDOW_KIND: string = 'watched';

function createWindowRoles(
    parameters: PublicationWorkloadParameters,
    window: PublicationWorkloadWindow
): readonly PublicationWorkloadRoleRecipe[] {
    return createPublicationWorkloadWindowRecipes(parameters, window).fold((issues) => {
        throw new Error(`The window is not valid: ${JSON.stringify(issues)}`);
    }, ({ rooms }) => rooms[0].roles);
}

function toIssues(
    parameters: PublicationWorkloadParameters,
    window: PublicationWorkloadWindow
): readonly Readonly<{ path: string; code: string; }>[] | undefined {
    return createPublicationWorkloadWindowRecipes(parameters, window).left?.map(({ path, code }) => ({ path, code }));
}

describe('the recipes of an observed window', () => {
    it('has every publisher send its live frames and its receipted commands at once, wait out the longer lifetime, and answer no gate', () => {
        const [publisher, joining] = createWindowRoles(TWO_PUBLISHERS, OBSERVED);

        const window = toCommandsAfterBarrier(publisher.recipe, 'publication-workload-setup-complete');
        expect(window.map(({ kind, commandId }) => ({ kind, commandId }))).toEqual([
            { kind: 'parallel', commandId: 'publication-workload-publisher-streams' },
            { kind: 'wait', commandId: 'publication-workload-publisher-drain' },
            { kind: 'stats', commandId: 'publication-workload-publisher-stats' },
            { kind: 'barrier', commandId: 'publication-workload-publisher-complete' }
        ]);
        // The publication cadence of 100 ms and a command's lifetime, longer than a frame's 5,000 ms.
        expect(window[1]).toMatchObject({ timeoutMs: 30_100 });
        expect(toCommandsAfterBarrier(joining.recipe, 'publication-workload-setup-complete')).toEqual(window);
        const sends = toNestedCommands(window).filter((command) => command.kind === 'messages.send');
        expect(sends).toHaveLength(2);
        expect(sends[0]).toMatchObject({ purpose: 'live', typeId: FRAME_TYPE_ID, ttlMs: 5_000 });
        // It asks for no reliability and no receipt mode of its own, so it gets the product's for a command.
        expect(sends[1]).toEqual({
            kind: 'messages.send',
            commandId: 'publication-workload-publisher-command-send',
            connection: 'publication-workload-publisher',
            carrier: 'rtc',
            roomRef: GROUP,
            topicId: 'room.publication-workload',
            typeId: COMMAND_TYPE_ID,
            purpose: 'command',
            ttlMs: 30_000,
            payload: { seq: '{loop.iteration}', sentAtEpochMs: '{loop.atEpochMs}', pad: FILLER },
            timeoutMs: 10_000
        });
    });

    it('has every page hear both types and keep its whole event history, a publisher\'s too, since it receives the other publisher\'s', () => {
        const roles = createWindowRoles(TWO_PUBLISHERS, OBSERVED);

        expect(roles.map(({ role }) => role)).toEqual(['publisher', 'joining-publisher', 'subscriber']);
        for (const { recipe } of roles) {
            const connects = recipe.commands.flatMap((command) => command.kind === 'rtc.connect' ? [command.rallar] : []);
            expect(connects, recipe.recipeId).toHaveLength(1);
            expect(connects[0]).toMatchObject({
                typeId: FRAME_TYPE_ID,
                topicId: 'room.publication-workload',
                messageSelector: { topicId: 'room.publication-workload' },
                messageTypeIds: [COMMAND_TYPE_ID]
            });
            expect(recipe.eventHistory).toEqual({ mode: 'full' });
        }
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'builds recipes on %s, on either clock, that the schema, the control validation and the preflight admit',
        (carrier) => {
            for (const clock of [{ kind: 'own' }, { kind: 'api-time' }] as const) {
                const roles = createWindowRoles({ ...TWO_PUBLISHERS, carrier, clock }, OBSERVED);
                roles.forEach(({ recipe }) => expectAdmittedRecipe(recipe));
            }
        }
    );

    it('puts the stamps of both streams on the API\'s clock where the point states it', () => {
        const [publisher] = createWindowRoles({ ...POINT, clock: { kind: 'api-time' } }, OBSERVED);

        expect(
            toNestedCommands(toCommandsAfterBarrier(publisher.recipe, 'publication-workload-setup-complete'))
                .filter((command) => command.kind === 'loop' && command.clockFrom !== undefined)
                .map(({ commandId }) => commandId)
        ).toEqual(['publication-workload-publisher-frames', 'publication-workload-publisher-commands']);
    });
});

describe('a publisher\'s observed window, run by the runtime', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    interface ObservedWindowRun {
        readonly ok: boolean;
        readonly failedLoops: readonly string[];
        readonly sends: readonly Readonly<{ typeId: string; seq: ApiJsonValue | undefined; sentAfterMs: number; }>[];
        /** How long after the window opened the publisher reached the complete barrier. */
        readonly completeAfterMs: number | undefined;
    }

    /** `send` answers each send as a page would; the clock is one, whatever loop waits on it. */
    async function runObservedWindow(send: () => Promise<RallarBlackBoxTestCommandOutcome>): Promise<ObservedWindowRun> {
        vi.useFakeTimers({ now: WINDOW_STARTED_AT_EPOCH_MS });
        const sends: RallarBlackBoxTestMessagesSendCommand[] = [];
        const sentAfterMs: number[] = [];
        let completeAfterMs: number | undefined;
        const runtime = createDefaultRallarBlackBoxTestRuntime({
            now: () => Date.now(),
            sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
            commandRunner: async (command) => {
                if (command.kind === 'barrier') {
                    completeAfterMs = Date.now() - WINDOW_STARTED_AT_EPOCH_MS;
                    return { status: 'ok', value: { barrierId: command.barrierId, outcome: 'released', arrivedAgentIds: [] } };
                }
                if (command.kind !== 'messages.send' || !('carrier' in command)) {
                    return undefined;
                }
                sends.push(command);
                sentAfterMs.push(Date.now() - WINDOW_STARTED_AT_EPOCH_MS);
                return await send();
            }
        });
        const running = runtime.run({
            kind: 'recipe.run',
            commandId: 'publisher-window',
            recipe: {
                schemaVersion: 1,
                recipeId: 'publisher-window',
                continueOnFailure: false,
                commands: toCommandsAfterBarrier(createWindowRoles(POINT, OBSERVED)[0].recipe, 'publication-workload-setup-complete')
            }
        });
        await vi.runAllTimersAsync();
        const result = await running;
        return {
            ok: result.ok,
            failedLoops: runtime.state().failures.filter(({ kind }) => kind === 'loop').map(({ error }) => error?.code ?? ''),
            sends: sends.map((command, index) => ({
                typeId: command.typeId,
                seq: isApiJsonObject(command.payload) ? command.payload.seq : undefined,
                sentAfterMs: sentAfterMs[index]
            })),
            completeAfterMs
        };
    }

    it('sends 60 frames 500 ms apart and, over the same 30 seconds, 30 commands a second apart, each stream numbered on its own', async () => {
        const run = await runObservedWindow(async () => ({ status: 'ok', value: {} }));

        const toStream = (typeId: string) => run.sends.filter((send) => send.typeId === typeId);
        expect(run.ok).toBe(true);
        expect(toStream(FRAME_TYPE_ID))
            .toEqual(Array.from({ length: 60 }, (_, index) => ({ typeId: FRAME_TYPE_ID, seq: index + 1, sentAfterMs: index * 500 })));
        expect(toStream(COMMAND_TYPE_ID))
            .toEqual(Array.from({ length: 30 }, (_, index) => ({ typeId: COMMAND_TYPE_ID, seq: index + 1, sentAfterMs: index * 1_000 })));
    });

    it('ends by the clock and passes when a disconnected page holds each send for 10 seconds and then fails it', async () => {
        const run = await runObservedWindow(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10_000));
            return { status: 'failed', error: { code: 'NOT_CONNECTED', message: 'The page is not connected.' } };
        });

        // Frames start at 0, 10.5 and 21 s, commands at 0, 11 and 22 s: no send starts once 30 s are over, and the last
        // one's 10 s are not cut short. The drain of 30.1 s follows it.
        expect(run.sends.map(({ sentAfterMs }) => sentAfterMs)).toEqual([0, 0, 10_500, 11_000, 21_000, 22_000]);
        expect(run).toMatchObject({ ok: true, failedLoops: [], completeAfterMs: 32_000 + 30_100 });
    });

    it('records the time-out of both loops and still passes when the page stalls for a minute between two sends', async () => {
        const stall = setTimeoutOnce(() => vi.setSystemTime(WINDOW_STARTED_AT_EPOCH_MS + 60_000), 250);
        const run = await runObservedWindow(async () => {
            stall();
            return { status: 'ok', value: {} };
        });

        expect(run.sends).toHaveLength(2);
        expect(run.failedLoops).toEqual(['RALLAR_BLACK_BOX_LOOP_TIMEOUT', 'RALLAR_BLACK_BOX_LOOP_TIMEOUT']);
        expect(run.ok).toBe(true);
        expect(run.completeAfterMs).toBeGreaterThan(60_000);
    });

    function setTimeoutOnce(run: () => void, delayMs: number): () => void {
        let started = false;
        return () => {
            if (!started) {
                started = true;
                setTimeout(run, delayMs);
            }
        };
    }
});

describe('a subscriber\'s observed window, run by the browser runtime', () => {
    it.each([0, 1])('reads what its log holds of the frames and passes, though only %i of 60 arrived and a command did too', async (copies) => {
        const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ readSession: () => undefined });
        const receive = (typeId: string, msgId: string): void =>
            runtime.receiveRallarBrowserEvent({
                kind: 'message',
                topic: 'rallar.browser.messages.rtc.message',
                connection: 'publication-workload-subscriber',
                transport: 'messages.rtc',
                typeId,
                data: { msgId, typeId, transport: 'rtc', payload: { seq: 1, sentAtEpochMs: 1, pad: '' }, traceId: msgId, corrId: msgId }
            });
        Array.from({ length: copies }).forEach(() => receive(FRAME_TYPE_ID, 'frame-1'));
        receive(COMMAND_TYPE_ID, 'command-1');
        const subscriber = createWindowRoles(POINT, OBSERVED).find(({ kind }) => kind === 'subscriber')!;

        const results = [];
        for (const command of toCommandsAfterBarrier(subscriber.recipe, 'publication-workload-complete')) {
            results.push(await runtime.run(command));
        }

        expect(results.map(({ commandId, ok }) => ({ commandId, ok }))).toEqual([
            { commandId: 'publication-workload-subscriber-received', ok: true },
            { commandId: 'publication-workload-subscriber-stats', ok: true }
        ]);
        expect(results[0].value).toMatchObject({ observed: copies, sampleAge: { ageMs: { count: copies } } });
    });
});

describe('what an observed window is held to', () => {
    it('returns the point\'s own issues first, and the window\'s only for a point that has none', () => {
        expect(toIssues({ ...POINT, participantCount: 1 }, { ...OBSERVED, commandTtlMs: 0 }))
            .toEqual([{ path: '$.participantCount', code: 'invalid-participant-count' }]);
    });

    it('counts the frames and the commands of a publisher together against the 2,000 a run may expand to', () => {
        // 1,000 frames a second apart, and 1,000 commands beside them, or 1,250.
        const longWindow: PublicationWorkloadParameters = { ...POINT, publishIntervalMs: 1_000, windowMs: 1_000_000 };

        expect(toIssues(longWindow, OBSERVED)).toBeUndefined();
        expect(toIssues(longWindow, { ...OBSERVED, commandIntervalMs: 800 }))
            .toEqual([{ path: '$.window.commandIntervalMs', code: 'send-count-above-limit' }]);
    });

    it.each<
        Readonly<{
            bound: string;
            change: Partial<PublicationWorkloadParameters>;
            window: PublicationWorkloadWindow;
            issues: readonly (readonly [string, string])[];
        }>
    >([
        {
            bound: 'an unknown kind',
            change: {},
            window: { ...OBSERVED, kind: UNKNOWN_WINDOW_KIND as 'observed' },
            issues: [['$.window', 'invalid-window']]
        },
        {
            bound: 'an interval and a lifetime that are no whole milliseconds',
            change: {},
            window: { kind: 'observed', commandIntervalMs: 0, commandTtlMs: 1.5 },
            issues: [['$.window.commandIntervalMs', 'invalid-command-interval-ms'], ['$.window.commandTtlMs', 'invalid-command-ttl-ms']]
        },
        {
            bound: 'an interval the window is no multiple of',
            change: {},
            window: { ...OBSERVED, commandIntervalMs: 700 },
            issues: [['$.window.commandIntervalMs', 'window-not-multiple-of-command-interval']]
        },
        {
            bound: 'a payload that holds one digit of a sequence number, as one frame needs, for 30 commands',
            change: { publishIntervalMs: 30_000, payloadBytes: 48 },
            window: OBSERVED,
            issues: [['$.payloadBytes', 'payload-bytes-below-command-template-minimum']]
        },
        {
            bound: 'a window above the hour a loop may run by the clock',
            change: { publishIntervalMs: 7_200_000, windowMs: 7_200_000 },
            window: { ...OBSERVED, commandIntervalMs: 7_200_000 },
            issues: [['$.windowMs', 'observed-window-above-loop-duration-limit']]
        },
        {
            bound: 'a loss and churn of its own',
            change: { loss: QUARTER_LOSS, churn: ONE_CHURNER },
            window: OBSERVED,
            issues: [['$.loss', 'observed-window-with-loss'], ['$.churn', 'observed-window-with-churn']]
        },
        {
            bound: 'a granted topic',
            change: GRANTED_POINT,
            window: OBSERVED,
            issues: [['$.topic', 'observed-window-with-granted-topic']]
        }
    ])('refuses $bound', ({ change, window, issues }) => {
        expect(toIssues({ ...POINT, ...change }, window)).toEqual(issues.map(([path, code]) => ({ path, code })));
    });
});

describe('the commands of an observed window on a page the family\'s record and verdict read', () => {
    it('stand for no frame: a frame lost under a command\'s own number and sender is still lost, and nothing else changes', () => {
        const lostFrame = { ...EXACT_RUN, arrivedSeqs: { 'agent-2': without(31), 'agent-3': without() } };
        const commandRow = toArrivalRow({
            agentId: 'agent-2',
            senderId: PUBLISHER_SESSION,
            seq: 31,
            sentAtEpochMs: toSentAtApiEpochMs(31),
            atEpochMs: toSentAtApiEpochMs(31) + 1_220,
            typeId: COMMAND_TYPE_ID
        });
        const admissionRow = toAdmissionRow({ agentId: 'agent-2', seq: 9_031, afterSendMs: 19, outcome: 'committed', reason: 'admitted' });

        const withoutCommands = computePublicationWorkloadVerdict(toVerdictInput(lostFrame));
        const withCommands = computePublicationWorkloadVerdict(
            toVerdictInput({ ...lostFrame, extraRows: { 'agent-2': [commandRow, admissionRow] } })
        );

        expect(withCommands).toMatchObject({
            outcome: 'failed',
            failures: ['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31']
        });
        expect(withCommands).toEqual(withoutCommands);
    });
});
