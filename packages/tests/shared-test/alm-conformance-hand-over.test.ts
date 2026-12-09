import { describe, expect, it } from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    toHeldSendCommands,
    toRtcHeldSends
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-fault-commands.ts';
import { toOrderingKey } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-ordering-commands.ts';
import {
    ALM_CONFORMANCE_LANE_FAMILIES,
    type AlmConformanceStepInput
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import { toScenarioTypeId } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-step-identities.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import type {
    RallarBlackBoxTestAssertCommand,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestMessagesSendCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestTransportFaultInjectCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const FALLBACK = 'rtc-with-ws-fallback';
const HAND_OVER_KEYS = [
    'hand-over-mid-stream',
    'hand-over-ws-leg-reorder',
    'hand-over-track-order',
    'hand-over-left-out',
    'hand-over-late-joiner',
    'hand-over-frozen-unsubscribed'
] as const;
const STALE_REASON = 'Ordering runtime rejected message as stale';

function toStep(scenarioKey: string): AlmConformanceStepInput {
    return {
        input: toConformanceInput(FALLBACK),
        scenarioId: 'hand-over-mid-stream',
        scenarioKey,
        role: 'sender',
        roles: ['sender', 'receiver', 'recipient-b'],
        messages: {},
        connect: undefined
    };
}

function requireCell(key: string): AlmConformanceScenario {
    const cell = createAlmConformanceRecipes(toConformanceInput(FALLBACK)).find((scenario) => scenario.scenarioKey === key);
    if (cell === undefined) {
        throw new Error(`Missing ${key} over ${FALLBACK}.`);
    }
    return cell;
}

/** A recipe's own command names, without its prefix, from the cell's first command on. */
function toNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands
        .map((command) => command.commandId ?? '')
        .filter((commandId) => commandId.startsWith(`${recipe.recipeId}-`))
        .map((commandId) => commandId.replace(`${recipe.recipeId}-`, ''));
}

function findCommand(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === `${recipe.recipeId}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

function toFaults(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestTransportFaultInjectCommand[] {
    return recipe.commands.filter((command): command is RallarBlackBoxTestTransportFaultInjectCommand =>
        command.kind === 'fault.inject' && command.carrier !== 'storage' && command.carrier !== 'product-socket'
    );
}

function toSends(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestMessagesSendCommand[] {
    return recipe.commands
        .filter((command): command is RallarBlackBoxTestMessagesSendCommand => command.kind === 'messages.send')
        .filter((send) => !send.typeId.endsWith('-cues'));
}

/** Each named command's place in the recipe. */
function toPlaces(recipe: RallarBlackBoxTestRecipe, names: readonly string[]): readonly number[] {
    const all = toNames(recipe);
    return names.map((name) => {
        const place = all.indexOf(name);
        expect(place, name).toBeGreaterThanOrEqual(0);
        return place;
    });
}

/** The value an assertion of the recipe expects of `field` on `resultName`'s result, or undefined. */
function toAssertedValue(
    recipe: RallarBlackBoxTestRecipe,
    resultName: string,
    field: string
): RallarBlackBoxTestAssertCommand['expected'] | undefined {
    return toAssertion(recipe, resultName, field)?.expected;
}

function toAssertion(
    recipe: RallarBlackBoxTestRecipe,
    resultName: string,
    field: string
): RallarBlackBoxTestAssertCommand | undefined {
    const source = `resultCache.${recipe.recipeId}-${resultName}.value.${field}`;
    const assertion = recipe.commands.find((command) => command.kind === 'assert' && command.source === source);
    return assertion?.kind === 'assert' ? assertion : undefined;
}

function toSequences(from: number, to: number): readonly number[] {
    return Array.from({ length: to - from + 1 }, (_, offset) => from + offset);
}

describe('the RTC-only hold on the fallback carrier', () => {
    it('holds the RTC leg alone by the type across the sends, each by its message id once sent, named for the sends', () => {
        const step = toStep('held');
        const toSend = (index: number): readonly RallarBlackBoxTestCommand[] => [
            { kind: 'messages.cancel', commandId: `send-${index}`, connection: 'sender', handleId: 'h', timeoutMs: 1 }
        ];
        const commands = toRtcHeldSends(step, [4, 5], toSend).held;

        expect(commands.map((command) => command.commandId)).toEqual([
            'alm-rtc-with-ws-fallback-held-sender-hold-4-5-rtc',
            'send-4',
            'alm-rtc-with-ws-fallback-held-sender-hold-message-4-rtc',
            'send-5',
            'alm-rtc-with-ws-fallback-held-sender-hold-message-5-rtc',
            'alm-rtc-with-ws-fallback-held-sender-release-4-5-rtc'
        ]);
        const faults = commands.filter((command): command is RallarBlackBoxTestTransportFaultInjectCommand =>
            command.kind === 'fault.inject' && command.carrier !== 'storage' && command.carrier !== 'product-socket'
        );
        expect(faults.map(({ carrier, action, remaining }) => ({ carrier, action, remaining }))).toEqual([
            { carrier: 'rtc', action: 'drop', remaining: 'until-cleared' },
            { carrier: 'rtc', action: 'drop', remaining: 'until-cleared' },
            { carrier: 'rtc', action: 'drop', remaining: 'until-cleared' },
            { carrier: 'rtc', action: 'drop', remaining: 0 }
        ]);
        expect(faults[0]?.match).toEqual({ typeId: toScenarioTypeId(step) });
        expect(faults.slice(1, 3).map((fault) => fault.match)).toEqual([4, 5].map((index) => ({
            msgId: `{resultCache.alm-rtc-with-ws-fallback-held-sender-send-${index}.value.msgId}`
        })));
        expect(faults[3]?.faultId).toBe(faults[0]?.faultId);
    });

    it('releases each RTC message hold under the id that held it, and leaves the both-carrier hold as it was', () => {
        const step = { ...toStep('held'), index: 4 };
        const sends = toRtcHeldSends(step, [4, 5], () => []);
        const toMessageHolds = (commands: readonly RallarBlackBoxTestCommand[]) =>
            commands.flatMap((command) =>
                command.kind === 'fault.inject' && command.carrier === 'rtc' && command.match.msgId !== undefined
                    ? [{ commandId: command.commandId, faultId: command.faultId, remaining: command.remaining }]
                    : []
            );

        expect(toMessageHolds(sends.release)).toEqual(
            toMessageHolds(sends.held).map(({ faultId }, offset) => ({
                commandId: `alm-rtc-with-ws-fallback-held-sender-release-message-${4 + offset}-rtc`,
                faultId,
                remaining: 0
            }))
        );
        expect(sends.release).toHaveLength(2);
        const bothCarriers = toHeldSendCommands(step, []).flatMap((command) => command.kind === 'fault.inject' ? [command.carrier] : []);
        expect(bothCarriers).toEqual(['rtc', 'ws', 'rtc', 'ws', 'rtc', 'ws']);
    });
});

describe('the hand-over cells (slice 1)', () => {
    it('run over the fallback carrier alone, mid-stream on three agents in smoke, the WS-leg reorder and track order on two in full', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const keys = createAlmConformanceRecipes(toConformanceInput(carrier))
                .map((scenario) => scenario.scenarioKey)
                .filter((key) => (HAND_OVER_KEYS as readonly string[]).includes(key));
            expect(keys.toSorted(), carrier).toEqual(carrier === FALLBACK ? [...HAND_OVER_KEYS].toSorted() : []);
        }
        const midStream = requireCell('hand-over-mid-stream');
        expect(midStream.laneFamily).toBe('three-agent');
        expect(midStream.roles).toEqual(['sender', 'receiver', 'recipient-b']);
        expect(midStream.tags).toEqual(['smoke', 'full']);
        const reorder = requireCell('hand-over-ws-leg-reorder');
        expect(reorder.laneFamily).toBe('two-agent');
        expect(reorder.roles).toEqual(['sender', 'receiver']);
        expect(reorder.tags).toEqual(['full']);
        const trackOrder = requireCell('hand-over-track-order');
        expect(trackOrder.laneFamily).toBe('two-agent');
        expect(trackOrder.roles).toEqual(['sender', 'receiver']);
        expect(trackOrder.tags).toEqual(['full']);
        expect(ALM_CONFORMANCE_LANE_FAMILIES).toContain(midStream.laneFamily);
    });
});

describe('hand-over-mid-stream', () => {
    const cell = requireCell('hand-over-mid-stream');

    it('sends ten ordered, receipted, durable sends on one track, in sequence', () => {
        const sends = toSends(cell.sender);
        expect(sends.map((send) => send.seq)).toEqual(toSequences(1, 10));
        for (const send of sends) {
            expect(send.orderingKey).toBe(sends[0]?.orderingKey);
            expect(send).toMatchObject({ ack: 'receiver', durability: 'local-outbox', reliability: 'at-least-once' });
        }
    });

    it('holds send 1 and sends 4 to 6 on RTC alone, by their message ids, and faults WS nowhere', () => {
        const faults = toFaults(cell.sender);
        expect(faults.every((fault) => fault.carrier === 'rtc')).toBe(true);
        const messageHolds = faults.filter((fault) => fault.match.msgId !== undefined && fault.remaining === 'until-cleared');
        expect(messageHolds.map((fault) => fault.match.msgId)).toEqual(
            [1, 4, 5, 6].map((seq) => `{resultCache.${cell.sender.recipeId}-send-${seq}.value.msgId}`)
        );
        const releases = faults.filter((fault) => fault.match.msgId !== undefined && fault.remaining === 0);
        expect(releases.map((fault) => fault.faultId)).toEqual(messageHolds.map((fault) => fault.faultId));
    });

    it('hands send 1 over before sends 2 and 3, lets send 3 be acknowledged before the mid-stream hold, and sends 7 to 10 leave after its release', () => {
        const [hold1, send1, release1, send2] = toPlaces(cell.sender, ['hold-1-rtc', 'send-1', 'release-1-rtc', 'send-2']);
        expect(hold1).toBeLessThan(send1 ?? -1);
        expect(send1).toBeLessThan(release1 ?? -1);
        expect(release1).toBeLessThan(send2 ?? -1);
        const [reached3, hold, send4, send6, release, send7] = toPlaces(cell.sender, [
            'assert-reached-3',
            'hold-4-5-6-rtc',
            'send-4',
            'send-6',
            'release-4-5-6-rtc',
            'send-7'
        ]);
        expect(reached3).toBeLessThan(hold ?? -1);
        expect(hold).toBeLessThan(send4 ?? -1);
        expect(send6).toBeLessThan(release ?? -1);
        expect(release).toBeLessThan(send7 ?? -1);
    });

    it('reads every handle acknowledged, and sends 1 and 4 to 6 handed over from RTC to WS', () => {
        for (const seq of toSequences(1, 10)) {
            expect(toAssertedValue(cell.sender, `observe-acknowledged-${seq}`, 'state'), String(seq)).toBe('acknowledged');
        }
        for (const seq of [1, 4, 5, 6]) {
            const resultName = `observe-acknowledged-${seq}`;
            expect(toAssertedValue(cell.sender, resultName, 'carrierFallback.from'), String(seq)).toBe('rtc');
            expect(toAssertedValue(cell.sender, resultName, 'carrierFallback.to'), String(seq)).toBe('ws');
        }
    });

    it('reads sends 1 and 6 handed over on their own not-ready attempts, and 4 and 5 on theirs or taken by a higher held send', () => {
        for (const seq of [1, 6]) {
            const reason = toAssertion(cell.sender, `observe-acknowledged-${seq}`, 'carrierFallback.reason');
            expect(reason, String(seq)).toMatchObject({ operator: 'equals', expected: 'not-ready' });
        }
        for (const seq of [4, 5]) {
            const reason = toAssertion(cell.sender, `observe-acknowledged-${seq}`, 'carrierFallback.reason');
            expect(reason, String(seq)).toMatchObject({ operator: 'matches', expected: '^(not-ready|track-order)$' });
        }
        for (const seq of [2, 3, 7, 8, 9, 10]) {
            expect(toAssertedValue(cell.sender, `observe-acknowledged-${seq}`, 'carrierFallback.to'), String(seq))
                .toBeUndefined();
        }
    });

    it.each(['receiver', 'recipientB'] as const)('has the %s read 1 to 10 in order exactly once, with no omission, stale copy or refused entry', (role) => {
        const recipe = cell[role];
        if (recipe === undefined) {
            throw new Error(`hand-over-mid-stream has no ${role}.`);
        }
        expectInOrderOnce(recipe, 10);
    });
});

describe('hand-over-ws-leg-reorder', () => {
    const cell = requireCell('hand-over-ws-leg-reorder');

    it('sends three ordered, receipted, durable sends on one track, in sequence', () => {
        const sends = toSends(cell.sender);
        expect(sends.map((send) => send.seq)).toEqual([1, 2, 3]);
        for (const send of sends) {
            expect(send).toMatchObject({ ack: 'receiver', durability: 'local-outbox', orderingKey: sends[0]?.orderingKey });
        }
    });

    it('holds send 2 on both legs and send 3 on RTC alone, and releases send 2 once the server took send 3', () => {
        const faults = toFaults(cell.sender);
        const send2 = `{resultCache.${cell.sender.recipeId}-send-2.value.msgId}`;
        const send3 = `{resultCache.${cell.sender.recipeId}-send-3.value.msgId}`;
        const holds = faults.filter((fault) => fault.remaining === 'until-cleared' && fault.match.msgId !== undefined);
        expect(holds.map(({ carrier, match }) => [carrier, match.msgId])).toEqual([
            ['rtc', send2],
            ['ws', send2],
            ['rtc', send3]
        ]);
        const [reached1, hold2, send3Place, sent3, release2, reached2] = toPlaces(cell.sender, [
            'assert-reached-1',
            'hold-message-2-rtc',
            'send-3',
            'assert-sent-3',
            'release-message-2-ws',
            'assert-reached-2'
        ]);
        expect(reached1).toBeLessThan(hold2 ?? -1);
        expect(hold2).toBeLessThan(send3Place ?? -1);
        expect(sent3).toBeLessThan(release2 ?? -1);
        expect(release2).toBeLessThan(reached2 ?? -1);
        expect(findCommand(cell.sender, 'release-message-2-rtc')).toMatchObject({ remaining: 0 });
    });

    it('reads every handle acknowledged, and send 3 handed over from RTC to WS', () => {
        for (const seq of [1, 2, 3]) {
            expect(toAssertedValue(cell.sender, `observe-acknowledged-${seq}`, 'state'), String(seq)).toBe('acknowledged');
        }
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-3', 'carrierFallback.to')).toBe('ws');
    });

    it('has the receiver read 1, 2, 3 in order exactly once, with no omission, stale copy or refused entry', () => {
        expectInOrderOnce(cell.receiver, 3);
    });
});

describe('hand-over-track-order', () => {
    const cell = requireCell('hand-over-track-order');

    it('sends 1 and 2 at least once and 3 best-effort, ordered, receipted and durable on one track', () => {
        const sends = toSends(cell.sender);
        expect(sends.map(({ seq, reliability }) => [seq, reliability])).toEqual([
            [1, 'at-least-once'],
            [2, 'at-least-once'],
            [3, 'best-effort']
        ]);
        for (const send of sends) {
            expect(send).toMatchObject({ ack: 'receiver', durability: 'local-outbox', orderingKey: sends[0]?.orderingKey });
        }
    });

    it('hands send 1 over first, then holds send 2 on RTC and holds RTC at its watermark for send 3 under the same hold', () => {
        const [reached1, hold, send2, held2, backpressure, send3, release] = toPlaces(cell.sender, [
            'assert-reached-1',
            'hold-2-3-rtc',
            'send-2',
            'hold-message-2-rtc',
            'hold-backpressure',
            'send-3',
            'release-2-3-rtc'
        ]);
        expect(reached1).toBeLessThan(hold ?? -1);
        expect([hold, send2, held2, backpressure, send3, release]).toEqual(
            [hold, send2, held2, backpressure, send3, release].toSorted((left, right) => (left ?? 0) - (right ?? 0))
        );
        // Nothing waits between send 2 and send 3: send 2 must still be live on RTC when send 3 reaches WS.
        expect((send3 ?? 0) - (send2 ?? 0)).toBe(3);
        expect(findCommand(cell.sender, 'hold-backpressure')).toMatchObject({ carrier: 'rtc', action: 'backpressure' });
        expect(findCommand(cell.sender, 'release-backpressure')).toMatchObject({ carrier: 'rtc', remaining: 0 });
    });

    it('reads every handle acknowledged; send 1 handed over on not-ready, send 2 from RTC to WS, send 3 refused congested at RTC admission', () => {
        for (const seq of [1, 2, 3]) {
            expect(toAssertedValue(cell.sender, `observe-acknowledged-${seq}`, 'state'), String(seq)).toBe('acknowledged');
        }
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-1', 'carrierFallback.reason')).toBe('not-ready');
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-2', 'carrierFallback.from')).toBe('rtc');
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-2', 'carrierFallback.to')).toBe('ws');
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-2', 'carrierFallback.reason')).toBeUndefined();
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-3', 'attemptRefusalReasons.0')).toBe('congested');
        expect(toAssertedValue(cell.sender, 'observe-acknowledged-3', 'attemptCarriers.1')).toBe('ws');
    });

    it('has the receiver read 1, 2, 3 in order exactly once, with no omission, stale copy or refused entry', () => {
        expectInOrderOnce(cell.receiver, 3);
    });
});

function expectInOrderOnce(recipe: RallarBlackBoxTestRecipe, count: number): void {
    const received = recipe.commands.filter((command) => command.kind === 'messages.received');
    expect(received.map((command) => [command.count, command.absent, command.ascendingBy])).toEqual([
        [count, false, 'seq'],
        [count + 1, true, undefined]
    ]);
    const absences = recipe.commands.filter((command) => command.kind === 'wait' && command.absent === true && command.match.kind === 'diagnostic');
    const typeId = toScenarioTypeId({ ...toStep(requireScenarioKey(recipe)), role: 'receiver' });
    const track = `"trackKey":"${toOrderingKey({ ...toStep(requireScenarioKey(recipe)) })}:`;
    const fields = absences.map((command) => command.kind === 'wait' ? command.match : undefined);
    expect(fields).toEqual(expect.arrayContaining([
        expect.objectContaining({
            contains: track,
            payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'omitted' }
        }),
        expect.objectContaining({
            contains: track,
            payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'before-entry' }
        }),
        expect.objectContaining({
            payloadFields: { 'data.kind': 'admission-outcome', 'data.typeId': typeId, 'data.reason': STALE_REASON }
        })
    ]));
}

/** The cell's key from a recipe id `alm-<carrier>-<key>-<role>`. */
function requireScenarioKey(recipe: RallarBlackBoxTestRecipe): string {
    const key = HAND_OVER_KEYS.find((candidate) => recipe.recipeId.startsWith(`alm-${FALLBACK}-${candidate}-`));
    if (key === undefined) {
        throw new Error(`${recipe.recipeId} is no hand-over cell.`);
    }
    return key;
}

describe('the hand-over cells of the ordering report (slice 2)', () => {
    const leftOut = requireCell('hand-over-left-out');
    const lateJoiner = requireCell('hand-over-late-joiner');

    it('run over the fallback carrier alone, on three agents, in full', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const keys = createAlmConformanceRecipes(toConformanceInput(carrier))
                .map((scenario) => scenario.scenarioKey)
                .filter((key) => key === 'hand-over-left-out' || key === 'hand-over-late-joiner');
            expect(keys, carrier).toEqual(carrier === FALLBACK ? ['hand-over-left-out', 'hand-over-late-joiner'] : []);
        }
        for (const cell of [leftOut, lateJoiner]) {
            expect(cell.laneFamily).toBe('three-agent');
            expect(cell.roles).toEqual(['sender', 'receiver', 'recipient-b']);
            expect(cell.tags).toEqual(['full']);
        }
    });

    it('admits the left-out sends 2 (no receipt) and 4 (receipted) fresh on WS, each refused congested at RTC admission and skipping recipient-b', () => {
        const sends = toSends(leftOut.sender);
        expect(sends.map(({ seq, ack, reliability, exceptPeers }) => [seq, ack, reliability, exceptPeers])).toEqual([
            [1, 'receiver', 'at-least-once', undefined],
            [2, 'none', 'best-effort', ['recipient-b']],
            [3, 'receiver', 'at-least-once', undefined],
            [4, 'receiver', 'best-effort', ['recipient-b']],
            [5, 'receiver', 'at-least-once', undefined]
        ]);
        expect(toFaults(leftOut.sender).map(({ carrier, action }) => [carrier, action])).toEqual([
            ['rtc', 'backpressure'],
            ['rtc', 'backpressure'],
            ['rtc', 'backpressure'],
            ['rtc', 'backpressure']
        ]);
        const places = toPlaces(leftOut.sender, [
            'assert-reached-1',
            'hold-backpressure-2',
            'send-2',
            'release-backpressure-2',
            'assert-attemptRefusalReasons-0-2',
            'send-3',
            'assert-reached-3',
            'hold-backpressure-4',
            'send-4',
            'release-backpressure-4',
            'assert-attemptRefusalReasons-0-4',
            'send-5',
            'no-gap-nack',
            'ordering-report-2',
            'ordering-report-4'
        ]);
        expect(places).toEqual(places.toSorted((left, right) => left - right));
        expect(findCommand(leftOut.sender, 'no-gap-nack')).toMatchObject({ absent: true });
        expect(toAssertedValue(leftOut.sender, 'observe-transport-accepted-2', 'attemptRefusalReasons.0')).toBe('congested');
        expect(toAssertedValue(leftOut.sender, 'observe-acknowledged-4', 'attemptRefusalReasons.0')).toBe('congested');
    });

    it('waits for the sender\'s committed admission of each WS-leg send\'s ordering report', () => {
        for (const [cell, seqs] of [[leftOut, [2, 4]], [lateJoiner, [1, 2]]] as const) {
            for (const seq of seqs) {
                expect(findCommand(cell.sender, `ordering-report-${seq}`)).toMatchObject({
                    kind: 'wait',
                    match: {
                        contains: expect.stringMatching(/"typeId":"al\.control\.ordering-report\.v1".*"outcome":"committed"/)
                    }
                });
            }
        }
    });

    it('opens the track for recipient-b at the RTC send after two fresh WS-leg sends that skipped it', () => {
        const sends = toSends(lateJoiner.sender);
        expect(sends.map(({ seq, ack, reliability, exceptPeers }) => [seq, ack, reliability, exceptPeers])).toEqual([
            [1, 'none', 'best-effort', ['recipient-b']],
            [2, 'none', 'best-effort', ['recipient-b']],
            [3, 'receiver', 'at-least-once', undefined]
        ]);
        expect(toFaults(lateJoiner.sender).map(({ carrier, action }) => [carrier, action])).toEqual([
            ['rtc', 'backpressure'],
            ['rtc', 'backpressure']
        ]);
        const places = toPlaces(lateJoiner.sender, [
            'hold-backpressure-1-2',
            'send-1',
            'send-2',
            'release-backpressure-1-2',
            'send-3',
            'no-gap-nack',
            'ordering-report-1',
            'ordering-report-2'
        ]);
        expect(places).toEqual(places.toSorted((left, right) => left - right));
        expect(findCommand(lateJoiner.sender, 'no-gap-nack')).toMatchObject({ absent: true });
    });

    it('has the receiver read every send in order once, and recipient-b only those that reached it', () => {
        expectInOrderOnce(leftOut.receiver, 5);
        expectInOrderOnce(lateJoiner.receiver, 3);
        expect(findCommand(leftOut.recipientB!, 'received-5')).toMatchObject({ count: 3, absent: false, ascendingBy: 'seq' });
        expect(findCommand(lateJoiner.recipientB!, 'received-3')).toMatchObject({ count: 1, absent: false });
    });
});

describe('hand-over-frozen-unsubscribed (slice 3)', () => {
    const cell = requireCell('hand-over-frozen-unsubscribed');

    it('runs over the fallback carrier alone, on three agents, in full, with recipient-b never subscribing', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const keys = createAlmConformanceRecipes(toConformanceInput(carrier))
                .map((scenario) => scenario.scenarioKey)
                .filter((key) => key === 'hand-over-frozen-unsubscribed');
            expect(keys, carrier).toEqual(carrier === FALLBACK ? ['hand-over-frozen-unsubscribed'] : []);
        }
        expect(cell.laneFamily).toBe('three-agent');
        expect(cell.roles).toEqual(['sender', 'receiver', 'recipient-b']);
        expect(cell.tags).toEqual(['full']);
        expect(toNames(cell.receiver)).toContain('subscribe-receiver');
        expect(toNames(cell.recipientB!).filter((name) => name.startsWith('subscribe'))).toEqual([]);
    });

    it('drops the publication on RTC from after the probe until it is acknowledged, so it hands over to WS on not-ready', () => {
        expect(toFaults(cell.sender).map(({ carrier, action }) => [carrier, action])).toEqual([
            ['rtc', 'drop'],
            ['rtc', 'drop']
        ]);
        const places = toPlaces(cell.sender, [
            'probe-ready',
            'hold-publication',
            'publication-send',
            'publication-observe',
            'release-publication',
            'assert-publication-carrierFallback-to'
        ]);
        expect(places).toEqual(places.toSorted((left, right) => left - right));
        expect(toAssertedValue(cell.sender, 'publication-observe', 'carrierFallback.from')).toBe('rtc');
        expect(toAssertedValue(cell.sender, 'publication-observe', 'carrierFallback.to')).toBe('ws');
        expect(toAssertedValue(cell.sender, 'publication-observe', 'carrierFallback.reason')).toBe('not-ready');
    });

    it('reads the receipt expecting both, the receiver confirmed and recipient-b recorded outside', () => {
        for (
            const [field, length] of [
                ['expectedRecipientPeerIds', 2],
                ['confirmedRecipientPeerIds', 1],
                ['outsideAudienceRecipientPeerIds', 1]
            ] as const
        ) {
            expect(toAssertion(cell.sender, 'publication-observe', field), field).toMatchObject({ operator: 'length', expected: length });
        }
    });

    it('has the receiver read the publication, and recipient-b, admitted over RTC, never read it', () => {
        expect(findCommand(cell.receiver, 'received-publication')).toMatchObject({ kind: 'wait' });
        const places = toPlaces(cell.recipientB!, ['rtc-admitted', 'cue-publication-confirmed-received', 'absent-publication']);
        expect(places).toEqual(places.toSorted((left, right) => left - right));
    });
});
