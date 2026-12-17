import { describe, expect, it } from 'vitest';

import {
    ALM_CONFORMANCE_CARRIERS,
    ALM_CONFORMANCE_RTC_CARRIERS,
    ALM_CONFORMANCE_SINGLE_HOP_CARRIERS
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { toOrderingKey } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-ordering-commands.ts';
import type {
    AlmConformanceStepInput,
    CreateAlmConformanceRecipesInput
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const OUTBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.outbound_diagnostics';
const INBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.inbound_diagnostics';
const STORAGE_TOPIC = 'rallar.browser.alm.storage';
const REPAIR_SCENARIO_IDS = ['ordering-gap-repair', 'repair-exhausted'] as const;

type Carrier = (typeof ALM_CONFORMANCE_CARRIERS)[number];

/** Written by hand: the carriers on which one requester's spent budget ends the held send on its handle. */
const REPAIR_EXHAUSTED_CARRIERS: readonly Carrier[] = ['ws', 'rtc'];
type RepairScenarioId = (typeof REPAIR_SCENARIO_IDS)[number] | 'ordering-resync';

function findScenario(
    input: CreateAlmConformanceRecipesInput,
    scenarioId: RepairScenarioId
): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(input).find((candidate) => candidate.scenarioId === scenarioId);
    if (scenario === undefined) {
        throw new Error(`Missing ${scenarioId} over ${input.carrier}.`);
    }
    return scenario;
}

function toRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [scenario.sender, scenario.receiver, scenario.recipientB, scenario.successor]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

function toCommandNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    const prefix = `${recipe.recipeId}-`;
    return recipe.commands.map((command) => (command.commandId ?? '').replace(prefix, ''));
}

function findCommand(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === `${recipe.recipeId}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

/** Every identity a scenario mints that a run shares with the other scenarios of its `{runId}`. */
function toMintedIdentities(scenario: AlmConformanceScenario): readonly string[] {
    return toRecipes(scenario).flatMap((recipe) =>
        recipe.commands.flatMap((command) => [
            `command:${command.commandId}`,
            ...(command.kind === 'fault.inject' ? [`fault:${command.faultId}`] : []),
            ...(command.kind === 'messages.send' && !('replayOnCarrier' in command) ? [`handle:${command.handleId}`] : []),
            ...(command.kind === 'http.request' ? [`request:${command.request.path}`] : [])
        ])
    );
}

/** Every recipe of each cell of the carrier's catalog but `repair-exhausted`, serialised, by scenario id. */
function toOtherCellRecipesJson(carrier: Carrier): readonly (readonly [string, string])[] {
    const others = createAlmConformanceRecipes(toConformanceInput(carrier)).filter((scenario) => scenario.scenarioId !== 'repair-exhausted');
    expect(others.length).toBeGreaterThan(0);
    return others.map((scenario) => {
        const recipes = [...toRecipes(scenario), scenario.sibling, scenario.publisherB].filter((recipe) => recipe !== undefined);
        return [scenario.scenarioId, JSON.stringify(recipes)] as const;
    });
}

/** The fault carriers a cell holds, in the order the hold commands name them. */
function toHoldCarriers(carrier: Carrier): readonly string[] {
    return carrier === 'rtc-with-ws-fallback' ? ['rtc', 'ws'] : [carrier];
}

function toHoldNames(carrier: Carrier, name: string): readonly string[] {
    return toHoldCarriers(carrier).map((faultCarrier) => `${name}-${faultCarrier}`);
}

/** The sender's steps both repair cells share: three ordered sends, the second held by its own message id. */
function toHeldSecondSendNames(carrier: Carrier): readonly string[] {
    return [
        'send-1',
        'observe-admitted-1',
        'assert-admitted-1',
        'observe-transport-accepted-1',
        'assert-sent-1',
        ...toHoldNames(carrier, 'hold'),
        'send-2',
        'observe-admitted-2',
        'assert-admitted-2',
        ...toHoldNames(carrier, 'hold-message-2'),
        ...toHoldNames(carrier, 'release'),
        'send-3',
        'observe-admitted-3',
        'assert-admitted-3',
        'gap-nack'
    ];
}

describe('ordering repair conformance scenarios', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'catalogs the exhausted repair and the gap repair over %s, in the full tag only',
        (carrier) => {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier))
                .filter((scenario) => (REPAIR_SCENARIO_IDS as readonly string[]).includes(scenario.scenarioId));
            const gapRepair = { scenarioId: 'ordering-gap-repair', laneFamily: 'two-agent', roles: ['sender', 'receiver'], tags: ['full'] };
            const exhaustedRepair = {
                scenarioId: 'repair-exhausted',
                laneFamily: 'three-agent',
                roles: ['sender', 'receiver', 'recipient-b'],
                tags: ['full']
            };

            expect(scenarios.map(({ scenarioId, laneFamily, roles, tags }) => ({ scenarioId, laneFamily, roles, tags })))
                .toEqual([gapRepair, exhaustedRepair]);
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('gives every %s repair scenario identities no other scenario of the run shares', (carrier) => {
        const scenarios = createAlmConformanceRecipes({ ...toConformanceInput(carrier), trackBreakListener: 'record' });
        const isRepair = (scenario: AlmConformanceScenario) => (REPAIR_SCENARIO_IDS as readonly string[]).includes(scenario.scenarioId);
        const others = new Set(scenarios.filter((scenario) => !isRepair(scenario)).flatMap(toMintedIdentities));
        const own = scenarios.filter(isRepair).flatMap(toMintedIdentities);

        expect(own.filter((identity) => others.has(identity))).toEqual([]);
        for (const command of scenarios.flatMap(toRecipes).flatMap((recipe) => recipe.commands)) {
            expect(validateRallarBlackBoxTestCommand(command), command.commandId).toEqual({ ok: true });
        }
    });
});

describe('ordering-gap-repair', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'holds the %s sender\'s second frame, reads the range NACK and the repair dispatch, releases it and delivers all three in order',
        (carrier) => {
            const { sender, receiver } = findScenario(toConformanceInput(carrier), 'ordering-gap-repair');

            // The three sends leave at once on one key, past the shipped ordered track rate, so the sender's prologue
            // connects at a raised one.
            expect(toCommandNames(sender)).toEqual([
                'ensure-group',
                'ensure-member',
                'close-before-ordered-track-rate',
                'connect',
                'storage-counters-connected',
                ...toHeldSecondSendNames(carrier),
                'repair-dispatch-2',
                ...toHoldNames(carrier, 'release-message-2'),
                'stats'
            ]);
            expect(toCommandNames(receiver)).toEqual([
                'ensure-group',
                'ensure-member',
                'connect',
                'skipped-before',
                'received-1',
                'received-3',
                ...(carrier === 'ws' ? [] : ['release-buffered-track', 'release-buffered-3']),
                'received-4',
                'stats',
                'assert-none-skipped'
            ]);
        }
    );

    it.each(ALM_CONFORMANCE_SINGLE_HOP_CARRIERS)('sends three %s at-least-once messages on one ordering key, in sequence', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'ordering-gap-repair');
        const orderingKey = `alm-${carrier}-ordering-gap-repair`;

        expect([1, 2, 3].map((seq) => findCommand(sender, `send-${seq}`))).toMatchObject([1, 2, 3].map((seq) => ({
            kind: 'messages.send',
            carrier,
            reliability: 'at-least-once',
            orderingKey,
            seq,
            payload: { marker: 'ordering-gap-repair', seq }
        })));
        expect(findCommand(sender, 'assert-sent-1')).toMatchObject({
            kind: 'assert',
            source: `resultCache.alm-${carrier}-ordering-gap-repair-sender-observe-transport-accepted-1.value.state`,
            operator: 'matches',
            expected: '^(transport-accepted|acknowledged)$'
        });
    });

    it('releases the held second send by the same message id once the range NACK is admitted and the repair dispatched', () => {
        const { sender } = findScenario(toConformanceInput('ws'), 'ordering-gap-repair');

        expect(findCommand(sender, 'release-message-2-ws')).toMatchObject({
            kind: 'fault.inject',
            faultId: 'hold-message-2-ws-alm.conformance.ws.ordering-gap-repair',
            match: { msgId: '{resultCache.alm-ws-ordering-gap-repair-sender-send-2.value.msgId}' },
            action: 'not-ready',
            remaining: 0
        });
    });

    it.each(ALM_CONFORMANCE_SINGLE_HOP_CARRIERS)('reads the %s range NACK the third send reveals, committed at the sender, before the release', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'ordering-gap-repair');

        expect(findCommand(sender, 'gap-nack')).toEqual({
            kind: 'wait',
            commandId: `alm-${carrier}-ordering-gap-repair-sender-gap-nack`,
            match: {
                kind: 'diagnostic',
                topic: OUTBOUND_DIAGNOSTICS_TOPIC,
                payloadPath: 'data',
                contains: '"typeId":"al.control.nack.v5",' +
                    `"targetMsgId":"{resultCache.alm-${carrier}-ordering-gap-repair-sender-send-3.value.msgId}","outcome":"committed"`,
                sinceCommandIdPrefix: `alm-${carrier}-ordering-gap-repair-sender-`
            },
            timeoutMs: 27_000
        });
    });

    it.each(ALM_CONFORMANCE_SINGLE_HOP_CARRIERS)(
        'reads the %s repair dispatch of the held second send, committed at the sender, before the release',
        (carrier) => {
            const { sender } = findScenario(toConformanceInput(carrier), 'ordering-gap-repair');

            expect(findCommand(sender, 'repair-dispatch-2')).toEqual({
                kind: 'wait',
                commandId: `alm-${carrier}-ordering-gap-repair-sender-repair-dispatch-2`,
                match: {
                    kind: 'diagnostic',
                    topic: OUTBOUND_DIAGNOSTICS_TOPIC,
                    payloadPath: 'data',
                    contains: `"msgId":"{resultCache.alm-${carrier}-ordering-gap-repair-sender-send-2.value.msgId}",` +
                        `"typeId":"alm.conformance.${carrier}.ordering-gap-repair","origin":"repair"`,
                    sinceCommandIdPrefix: `alm-${carrier}-ordering-gap-repair-sender-`
                },
                timeoutMs: 27_000
            });
        }
    );

    it.each(ALM_CONFORMANCE_SINGLE_HOP_CARRIERS)('proves the %s receiver delivered three and never a fourth', (carrier) => {
        const { receiver } = findScenario(toConformanceInput(carrier), 'ordering-gap-repair');

        expect(findCommand(receiver, 'received-1')).toMatchObject({ kind: 'messages.received', count: 1, absent: false });
        expect(findCommand(receiver, 'received-3')).toMatchObject({ kind: 'messages.received', count: 3, absent: false });
        expect(findCommand(receiver, 'received-4')).toMatchObject({ kind: 'messages.received', count: 4, absent: true });
    });

    it('proves the rtc receiver buffered the third send and released it behind the second; over ws the relay is that hop', () => {
        const { receiver } = findScenario(toConformanceInput('rtc'), 'ordering-gap-repair');

        // The sender's peer id sits inside the URI-encoded track key of the effect id, so the track and the sequence are two waits.
        expect(findCommand(receiver, 'release-buffered-track')).toEqual({
            kind: 'wait',
            commandId: 'alm-rtc-ordering-gap-repair-receiver-release-buffered-track',
            match: {
                kind: 'diagnostic',
                topic: INBOUND_DIAGNOSTICS_TOPIC,
                payloadPath: 'data',
                contains: '"effectId":"release:alm-rtc-ordering-gap-repair%3A',
                sinceCommandIdPrefix: 'alm-rtc-ordering-gap-repair-receiver-'
            },
            timeoutMs: 27_000
        });
        expect(findCommand(receiver, 'release-buffered-3')).toEqual({
            kind: 'wait',
            commandId: 'alm-rtc-ordering-gap-repair-receiver-release-buffered-3',
            match: {
                kind: 'diagnostic',
                topic: INBOUND_DIAGNOSTICS_TOPIC,
                payloadPath: 'data',
                contains: '%3A0:3","msgId":null,"typeId":null,"subjectMsgId":null,"payloadKind":"release-buffered"',
                sinceCommandIdPrefix: 'alm-rtc-ordering-gap-repair-receiver-'
            },
            timeoutMs: 27_000
        });
        expect(toCommandNames(findScenario(toConformanceInput('ws'), 'ordering-gap-repair').receiver))
            .not.toContain('release-buffered-track');
    });
});

describe('repair-exhausted', () => {
    // A WS frame the fault holds is never submitted; an RTC one is dropped and its attempt settles `not-ready`.
    it.each([['ws', 'not-ready'], ['rtc', 'drop']] as const)(
        'holds the %s second send by the message id its send returned, as %s',
        (carrier, action) => {
            const { sender } = findScenario(toConformanceInput(carrier), 'repair-exhausted');
            const msgId = `{resultCache.alm-${carrier}-repair-exhausted-sender-send-2.value.msgId}`;
            const typeId = `alm.conformance.${carrier}.repair-exhausted`;

            expect(findCommand(sender, `hold-message-2-${carrier}`)).toMatchObject({
                kind: 'fault.inject',
                faultId: `hold-message-2-${carrier}-${typeId}`,
                carrier,
                match: { msgId },
                action,
                remaining: 'until-cleared'
            });
            expect(findCommand(sender, `release-${carrier}`)).toMatchObject({
                kind: 'fault.inject',
                faultId: `hold-${carrier}-${typeId}`,
                match: { typeId },
                remaining: 0
            });
        }
    );

    it.each(REPAIR_EXHAUSTED_CARRIERS)('keeps the %s hold through every gap report and reads the exhausted handle', (carrier) => {
        const { sender, receiver, recipientB } = findScenario(toConformanceInput(carrier), 'repair-exhausted');

        const cue = `alm-${carrier}-repair-exhausted-cues-sender-cue`;
        // The cues of both receivers, not the carrier's acceptance, order the first send before the gap.
        const firstSend = toHeldSecondSendNames(carrier).slice(0, 3);
        const gap = toHeldSecondSendNames(carrier).slice(5);

        expect(toCommandNames(sender)).toEqual([
            'ensure-group',
            'ensure-member',
            'close-before-ordered-track-rate',
            'connect',
            `${cue}-listen`,
            `${cue}-listen-sent`,
            'storage-counters-connected',
            ...firstSend,
            `${cue}-receiver-delivered-1-received`,
            `${cue}-recipient-b-delivered-1-received`,
            ...gap,
            'send-4',
            'observe-admitted-4',
            'assert-admitted-4',
            'observe-failed-2',
            'assert-skipped-2',
            'assert-repair-exhausted-2',
            'no-repair-commit-after-failed-2',
            'stats'
        ]);
        // Both receivers run the same commands. Over rtc each reports the held gap as a requester of its own; over ws
        // the server reports it for both.
        expect(recipientB).toBeDefined();
        for (const recipient of [receiver, recipientB!]) {
            const role = recipient === receiver ? 'receiver' : 'recipient-b';
            const cue = `alm-${carrier}-repair-exhausted-cues-${role}-cue-${role}-delivered-1`;
            // Over ws the server holds the third and fourth behind the second; over rtc each receiver, a browser
            // session, gives the second up, states the skip and delivers the third and fourth (D1109).
            expect(toCommandNames(recipient)).toEqual([
                'ensure-group',
                'ensure-member',
                'connect',
                ...(carrier === 'ws' ? ['skipped-before'] : []),
                'received-1',
                cue,
                `${cue}-sent`,
                ...(carrier === 'ws' ? ['received-2'] : ['gave-up-2', 'received-3', 'received-4']),
                'stats',
                ...(carrier === 'ws' ? ['assert-none-skipped'] : [])
            ]);
        }
        expect(
            sender.commands.filter((command) => command.kind === 'fault.inject' && command.carrier !== 'product-socket' && command.remaining === 0).map((
                command
            ) => command.commandId)
        )
            .toEqual(toHoldNames(carrier, 'release').map((name) => `alm-${carrier}-repair-exhausted-sender-${name}`));
    });

    it.each(REPAIR_EXHAUSTED_CARRIERS)(
        'holds the %s second send only after both recipients cued that they delivered the first',
        (carrier) => {
            const { sender, receiver, recipientB } = findScenario(toConformanceInput(carrier), 'repair-exhausted');
            const senderNames = toCommandNames(sender);
            const cueWaits = ['receiver', 'recipient-b'].map((role) => `alm-${carrier}-repair-exhausted-cues-sender-cue-${role}-delivered-1-received`);

            // The first send was admitted before the sender waits, and nothing of the gap is sent before both cues.
            expect(senderNames.slice(senderNames.indexOf('assert-admitted-1') + 1, senderNames.indexOf('assert-admitted-1') + 4))
                .toEqual([...cueWaits, toHoldNames(carrier, 'hold')[0]]);
            expect(recipientB).toBeDefined();
            for (const [role, recipient] of [['receiver', receiver], ['recipient-b', recipientB!]] as const) {
                const cueId = `alm-${carrier}-repair-exhausted-cues-${role}-cue-${role}-delivered-1`;
                const names = toCommandNames(recipient);
                const cueSend = recipient.commands.find((command) => command.commandId === cueId);
                const cueWait = sender.commands.find((command) => command.commandId === cueWaits[role === 'receiver' ? 0 : 1]);

                // Each recipient cues once its first arrival is read, and before its absence window opens, or over rtc
                // before it waits for its give-up of the second.
                const next = carrier === 'ws' ? 'received-2' : 'gave-up-2';
                expect(names.slice(names.indexOf('received-1'), names.indexOf(next) + 1))
                    .toEqual(['received-1', cueId, `${cueId}-sent`, next]);
                const payload = { marker: 'repair-exhausted-cues', carrier, cue: `${role}-delivered-1` };
                expect(cueSend).toMatchObject({ kind: 'messages.send', carrier: 'ws', payload });
                // The cue rides a type of its own, so neither receiver's arrival count reads it.
                expect(cueSend).not.toMatchObject({ typeId: `alm.conformance.${carrier}.repair-exhausted` });
                expect(cueWait).toMatchObject({ kind: 'wait', match: { kind: 'message', payloadPath: 'data.payload', equals: payload } });
            }
        }
    );

    it.each(REPAIR_EXHAUSTED_CARRIERS)('reads the %s second send skipped as repair-exhausted on its handle', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'repair-exhausted');
        const observation = `resultCache.alm-${carrier}-repair-exhausted-sender-observe-failed-2.value`;

        expect(findCommand(sender, 'send-4')).toMatchObject({
            kind: 'messages.send',
            reliability: 'at-least-once',
            orderingKey: `alm-${carrier}-repair-exhausted`,
            seq: 4
        });
        expect(findCommand(sender, 'observe-failed-2')).toMatchObject({
            kind: 'messages.observe',
            handleId: `alm-${carrier}-repair-exhausted-send-2`,
            state: ['failed'],
            timeoutMs: 10_000
        });
        expect(findCommand(sender, 'assert-skipped-2')).toMatchObject({
            kind: 'assert',
            source: `${observation}.failure.kind`,
            operator: 'equals',
            expected: 'skipped'
        });
        expect(findCommand(sender, 'assert-repair-exhausted-2')).toMatchObject({
            kind: 'assert',
            source: `${observation}.failure.reason`,
            operator: 'equals',
            expected: 'repair-exhausted'
        });
    });

    it.each(REPAIR_EXHAUSTED_CARRIERS)('reads no %s repair commit of the second send in the window after its handle read failed', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'repair-exhausted');
        const names = toCommandNames(sender);
        const commandId = `alm-${carrier}-repair-exhausted-sender-no-repair-commit-after-failed-2`;

        expect(names.indexOf('no-repair-commit-after-failed-2')).toEqual(names.indexOf('assert-repair-exhausted-2') + 1);
        // The wait starts its history at its own first event: none carries its id when it starts, so its window opens
        // after the handle read `failed`, and the exhausting commit stated before that is not read.
        expect(findCommand(sender, 'no-repair-commit-after-failed-2')).toEqual({
            kind: 'wait',
            commandId,
            match: {
                kind: 'diagnostic',
                topic: OUTBOUND_DIAGNOSTICS_TOPIC,
                payloadPath: 'data',
                contains: `"msgId":"{resultCache.alm-${carrier}-repair-exhausted-sender-send-2.value.msgId}"`,
                payloadFields: { 'data.kind': 'commit-phases', 'data.origin': 'repair', 'data.commitOutcome': 'committed' },
                sinceCommandIdPrefix: commandId
            },
            absent: true,
            timeoutMs: 5_000
        });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('reads no repair commit after a failed handle in any other %s cell', (carrier) => {
        for (const [scenarioId, recipes] of toOtherCellRecipesJson(carrier)) {
            expect(recipes, scenarioId).not.toContain('no-repair-commit-after-failed');
        }
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('states a repair budget of one on each of its four %s ordered sends', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'repair-exhausted');

        for (const seq of [1, 2, 3, 4]) {
            expect(findCommand(sender, `send-${seq}`)).toMatchObject({ kind: 'messages.send', seq, maxRepairs: 1 });
        }
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('leaves the repair budget of every other %s cell\'s send to the product', (carrier) => {
        for (const [scenarioId, recipes] of toOtherCellRecipesJson(carrier)) {
            expect(recipes, scenarioId).not.toContain('"maxRepairs"');
        }
    });

    // Over the strategy the held second send never reaches the RTC repair: D56 hands it to WS, whose copy closes the gap.
    it('holds the rtc-with-ws-fallback second send on its RTC leg alone, reads its hand-over, and only then lifts the hold', () => {
        const carrier = 'rtc-with-ws-fallback';
        const { sender, receiver, recipientB } = findScenario(toConformanceInput(carrier), 'repair-exhausted');
        const cue = `alm-${carrier}-repair-exhausted-cues-sender-cue`;
        const observation = `resultCache.alm-${carrier}-repair-exhausted-sender-observe-acknowledged-2.value`;

        // The hold is lifted only after the handle stated its hand-over, so no RTC copy of send 2 ever leaves.
        expect(toCommandNames(sender)).toEqual([
            'ensure-group',
            'ensure-member',
            'close-before-ordered-track-rate',
            'connect',
            `${cue}-listen`,
            `${cue}-listen-sent`,
            'storage-counters-connected',
            'send-1',
            'observe-admitted-1',
            'assert-admitted-1',
            `${cue}-receiver-delivered-1-received`,
            `${cue}-recipient-b-delivered-1-received`,
            'hold-2-rtc',
            'send-2',
            'observe-admitted-2',
            'assert-admitted-2',
            'hold-message-2-rtc',
            'release-2-rtc',
            'send-3',
            'observe-admitted-3',
            'assert-admitted-3',
            'send-4',
            'observe-admitted-4',
            'assert-admitted-4',
            'observe-acknowledged-2',
            'assert-reached-2',
            'assert-fallback-from-2',
            'assert-fallback-to-2',
            'assert-fallback-reason-2',
            'release-message-2-rtc',
            'stats'
        ]);
        expect(sender.commands.filter((command) => command.kind === 'fault.inject').map((command) => command.carrier))
            .toEqual(['rtc', 'rtc', 'rtc', 'rtc']);
        expect(findCommand(sender, 'hold-message-2-rtc')).toMatchObject({
            match: { msgId: `{resultCache.alm-${carrier}-repair-exhausted-sender-send-2.value.msgId}` },
            action: 'drop',
            remaining: 'until-cleared'
        });
        expect(findCommand(sender, 'observe-acknowledged-2')).toMatchObject({
            kind: 'messages.observe',
            handleId: `alm-${carrier}-repair-exhausted-send-2`,
            state: ['acknowledged']
        });
        for (
            const [name, field, expected] of [
                ['reached', 'state', 'acknowledged'],
                ['fallback-from', 'carrierFallback.from', 'rtc'],
                ['fallback-to', 'carrierFallback.to', 'ws'],
                ['fallback-reason', 'carrierFallback.reason', 'not-ready']
            ] as const
        ) {
            expect(findCommand(sender, `assert-${name}-2`)).toMatchObject({
                kind: 'assert',
                source: `${observation}.${field}`,
                operator: 'equals',
                expected
            });
        }
        // Receipted, so the handle of send 2 states its hand-over on its receipt.
        for (const seq of [1, 2, 3, 4]) {
            expect(findCommand(sender, `send-${seq}`)).toMatchObject({ kind: 'messages.send', seq, ack: 'receiver' });
        }
        expect(recipientB).toBeDefined();
        for (const recipient of [receiver, recipientB!]) {
            const role = recipient === receiver ? 'receiver' : 'recipient-b';
            const recipientCue = `alm-${carrier}-repair-exhausted-cues-${role}-cue-${role}-delivered-1`;
            expect(toCommandNames(recipient)).toEqual([
                'ensure-group',
                'ensure-member',
                'connect',
                'skipped-before',
                'received-1',
                recipientCue,
                `${recipientCue}-sent`,
                'received-4',
                'received-5',
                'no-omitted',
                'no-before-entry',
                'no-stale',
                'stats',
                'assert-none-skipped'
            ]);
            expect(findCommand(recipient, 'received-4')).toMatchObject({ kind: 'messages.received', count: 4, absent: false, ascendingBy: 'seq' });
            expect(findCommand(recipient, 'received-5')).toMatchObject({ kind: 'messages.received', count: 5, absent: true });
        }
    });

    it('proves both ws receivers delivered the first send only: the server holds the rest behind the second', () => {
        const { receiver, recipientB } = findScenario(toConformanceInput('ws'), 'repair-exhausted');

        expect(recipientB).toBeDefined();
        for (const recipient of [receiver, recipientB!]) {
            expect(findCommand(recipient, 'received-1')).toMatchObject({ kind: 'messages.received', count: 1, absent: false });
            expect(findCommand(recipient, 'received-2')).toMatchObject({ kind: 'messages.received', count: 2, absent: true });
        }
    });

    it('proves both rtc receivers gave the second up, then delivered the third and fourth after the first, in order, and nothing more', () => {
        const { receiver, recipientB } = findScenario(toConformanceInput('rtc'), 'repair-exhausted');

        expect(recipientB).toBeDefined();
        for (const recipient of [receiver, recipientB!]) {
            expect(findCommand(recipient, 'received-1')).toMatchObject({ kind: 'messages.received', count: 1, absent: false });
            expect(findCommand(recipient, 'gave-up-2')).toEqual({
                kind: 'wait',
                commandId: `${recipient.recipeId}-gave-up-2`,
                match: {
                    kind: 'diagnostic',
                    topic: INBOUND_DIAGNOSTICS_TOPIC,
                    payloadPath: 'data',
                    contains: '"trackKey":"alm-rtc-repair-exhausted:',
                    payloadFields: { 'data.kind': 'ordering-skip', 'data.fromSeq': 2, 'data.throughSeq': 2, 'data.reason': 'gave-up' },
                    sinceCommandIdPrefix: `${recipient.recipeId}-`
                },
                timeoutMs: 27_000
            });
            expect(findCommand(recipient, 'received-3')).toMatchObject({ kind: 'messages.received', count: 3, absent: false, ascendingBy: 'seq' });
            expect(findCommand(recipient, 'received-4')).toMatchObject({ kind: 'messages.received', count: 4, absent: true });
        }
    });
});

describe('ordering-resync observes the track break listener', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)('installs the recording listener on the %s receiver\'s connect when the lane records', (carrier) => {
        const { sender, receiver } = findScenario({ ...toConformanceInput(carrier), trackBreakListener: 'record' }, 'ordering-resync');

        expect(findCommand(receiver, 'connect')).toMatchObject({ kind: 'rtc.connect', rallar: { trackBreakListener: 'record' } });
        expect(findCommand(sender, 'connect')).not.toMatchObject({ rallar: { trackBreakListener: 'record' } });
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'waits for the %s receiver\'s reported resynchronization and its cursor, before the absence proof',
        (carrier) => {
            const { receiver } = findScenario({ ...toConformanceInput(carrier), trackBreakListener: 'record' }, 'ordering-resync');

            expect(toCommandNames(receiver)).toEqual([
                'ensure-group',
                'ensure-member',
                'connect',
                'skipped-before',
                'received-1',
                'resync-outcome',
                'ordering-track-break-reported',
                'ordering-track-break-cursor',
                'received-2',
                'stats',
                'assert-none-skipped'
            ]);
            expect(findCommand(receiver, 'ordering-track-break-reported')).toEqual({
                kind: 'wait',
                commandId: `alm-${carrier}-ordering-resync-receiver-ordering-track-break-reported`,
                match: {
                    kind: 'diagnostic',
                    topic: STORAGE_TOPIC,
                    payloadPath: 'data',
                    contains: `"kind":"ordering-track-break-reported","trackBreak":{"kind":"resync-required","orderingKey":"alm-${carrier}-ordering-resync",`,
                    sinceCommandIdPrefix: `alm-${carrier}-ordering-resync-receiver-`
                },
                timeoutMs: 27_000
            });
            // The sender's peer id sits between the key and the cursor in the emitted order, so the cursor is its own wait.
            expect(findCommand(receiver, 'ordering-track-break-cursor')).toEqual({
                kind: 'wait',
                commandId: `alm-${carrier}-ordering-resync-receiver-ordering-track-break-cursor`,
                match: {
                    kind: 'diagnostic',
                    topic: STORAGE_TOPIC,
                    payloadPath: 'data',
                    contains: '"lastContiguousSeq":1,"expectedSeq":2,"observedSeq":300,"carrier":"rtc"}}',
                    sinceCommandIdPrefix: `alm-${carrier}-ordering-resync-receiver-`
                },
                timeoutMs: 27_000
            });
        }
    );

    it('reads that the ws receiver\'s recording listener is never told, after the absence proof: the relay refuses the gapped send before the receiver sees it', () => {
        const { receiver } = findScenario({ ...toConformanceInput('ws'), trackBreakListener: 'record' }, 'ordering-resync');

        expect(toCommandNames(receiver)).toEqual([
            'ensure-group',
            'ensure-member',
            'connect',
            'skipped-before',
            'received-1',
            'received-2',
            'no-ordering-track-break-reported',
            'stats',
            'assert-none-skipped'
        ]);
        // The wait reads the cell's whole history on the page, so it spans the absence window before it and its own.
        expect(findCommand(receiver, 'no-ordering-track-break-reported')).toEqual({
            kind: 'wait',
            commandId: 'alm-ws-ordering-resync-receiver-no-ordering-track-break-reported',
            match: {
                kind: 'diagnostic',
                topic: STORAGE_TOPIC,
                payloadPath: 'data',
                contains: '"kind":"ordering-track-break-reported","trackBreak":{"kind":"resync-required","orderingKey":"alm-ws-ordering-resync",',
                sinceCommandIdPrefix: 'alm-ws-ordering-resync-receiver-'
            },
            absent: true,
            timeoutMs: 5_000
        });
    });

    it('leaves the ws receiver as the hosted recipe records it when the lane names no owner', () => {
        const { receiver } = findScenario(toConformanceInput('ws'), 'ordering-resync');

        expect(toCommandNames(receiver)).toEqual([
            'ensure-group',
            'ensure-member',
            'connect',
            'skipped-before',
            'received-1',
            'received-2',
            'stats',
            'assert-none-skipped'
        ]);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('leaves the %s catalog as recorded when the lane names no owner', (carrier) => {
        const { receiver } = findScenario(toConformanceInput(carrier), 'ordering-resync');

        expect(findCommand(receiver, 'connect')).not.toMatchObject({ rallar: { trackBreakListener: 'record' } });
        expect(toCommandNames(receiver).filter((name) => name.includes('ordering-track-break'))).toEqual([]);
    });
});

// Since S4 an RTC frame states each recipient's prior (D525, D527): a bare jump from seq 1 to seq 300 reads as an
// omission. The gap is real only when the prior names a sequence the receiver never received.
describe('ordering-resync authors a real gap over the RTC carriers', () => {
    it.each(ALM_CONFORMANCE_RTC_CARRIERS)(
        'opens the %s gap once the receiver acknowledged seq 1, holding seq 299 so seq 300 names it as the prior',
        (carrier) => {
            const { sender } = findScenario(toConformanceInput(carrier), 'ordering-resync');

            expect(toCommandNames(sender)).toEqual([
                'ensure-group',
                'ensure-member',
                'connect',
                'storage-counters-connected',
                'send-1',
                'observe-admitted-1',
                'assert-admitted-1',
                'observe-acknowledged-1',
                'assert-acknowledged-1',
                // Seq 299 and seq 300 follow a refill of the track's bucket at the shipped ordered track rate (ruling 7).
                'ordered-track-refill-held-gap',
                ...toHoldNames(carrier, 'hold'),
                'send-299',
                'observe-admitted-299',
                'assert-admitted-299',
                ...toHoldNames(carrier, 'hold-message-299'),
                ...toHoldNames(carrier, 'release'),
                'send-300',
                'observe-admitted-300',
                'assert-admitted-300',
                'stats'
            ]);
            expect(sender.commands.filter((command) => command.kind === 'messages.send')).toMatchObject(
                [1, 299, 300].map((seq) => ({
                    carrier,
                    reliability: 'at-least-once',
                    orderingKey: `alm-${carrier}-ordering-resync`,
                    seq
                }))
            );
            // The gap opens on the receiver's acknowledgement of seq 1, not on a weaker settled state.
            expect(sender.commands.find((command) => command.commandId === `alm-${carrier}-ordering-resync-sender-assert-acknowledged-1`))
                .toMatchObject({ kind: 'assert', operator: 'equals', expected: 'acknowledged' });
            for (const command of sender.commands) {
                expect(validateRallarBlackBoxTestCommand(command), command.commandId).toEqual({ ok: true });
            }
        }
    );

    it.each(ALM_CONFORMANCE_RTC_CARRIERS)('never releases the %s held seq 299: a late copy would reach the receiver as an omission', (carrier) => {
        const { sender } = findScenario(toConformanceInput(carrier), 'ordering-resync');
        const messageHolds = sender.commands.filter((command) => command.kind === 'fault.inject' && command.faultId.startsWith('hold-message-'));

        expect(messageHolds).toMatchObject(
            toHoldCarriers(carrier).map(() => ({
                match: { msgId: `{resultCache.alm-${carrier}-ordering-resync-sender-send-299.value.msgId}` },
                remaining: 'until-cleared'
            }))
        );
    });

    it('leaves the ws sender as recorded: the relay orders the track and refuses the jump itself', () => {
        const { sender } = findScenario(toConformanceInput('ws'), 'ordering-resync');

        expect(toCommandNames(sender)).toEqual([
            'ensure-group',
            'ensure-member',
            'connect',
            'storage-counters-connected',
            'send-1',
            'observe-admitted-1',
            'assert-admitted-1',
            'send-2',
            'observe-admitted-2',
            'assert-admitted-2',
            'relay-resync-nack',
            'stats'
        ]);
    });
});

describe('ALM ordering key', () => {
    it('two scenario keys of one scenario id name two ordering keys', () => {
        const toStep = (scenarioKey: string): AlmConformanceStepInput => ({
            input: toConformanceInput('rtc'),
            scenarioId: 'ordering-resync',
            scenarioKey,
            role: 'sender',
            roles: ['sender', 'receiver'],
            messages: {},
            connect: undefined
        });

        expect(toOrderingKey(toStep('ordering-resync'))).toBe('alm-rtc-ordering-resync');
        expect(toOrderingKey(toStep('ordering-resync-twin'))).toBe('alm-rtc-ordering-resync-twin');
    });
});
