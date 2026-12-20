import { describe, expect, it } from 'vitest';

import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    computeAlmRecipeRunTimeoutMs,
    toAlmRecipeRunExtensionMetadata
} from '@shared-test/rallar-bb-test/conformance/alm/alm-recipe-run-extension.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { ALM_LANE_FAMILY_TIMEOUT_MS } from '@shared-test/rallar-bb-test/conformance/alm/lane/alm-lane-family-timeout-ms.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type {
    RallarBlackBoxTestAlmUsage,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestTransportFaultInjectCommand
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_PUBLICATION_STAGE_LIMITS } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import { createALInboundOrderingCounters } from '@shared/alm/inbound/admission/al-inbound-ordering-counters.ts';
import { toIdleALOutboundCongestionEpisodeFigures } from '@shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts';
import { toIdleALOutboundPublicationStageReport } from '@shared/alm/outbound/publication/al-outbound-publication-stage.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    AL_VOLATILE_SESSION_MAX_AGE_MS,
    AL_VOLATILE_SESSION_MAX_BYTES
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import {
    createScriptedTransportFaultPort,
    type ScriptedTransportFault
} from '@shared/transport-faults/transport-fault-port.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { computeAlmLaneWorstCaseCellMs } from './compute-alm-lane-worst-case-cell-ms.ts';
import { IDLE_RALLAR_EDGE_ORDER_USAGE } from './idle-rallar-edge-order-usage.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

/** Any ordinary run budget: a cell's extension adds to whichever one the lane passes. */
const ORDINARY_RUN_MS = 5_000;
const FAIRNESS_SCENARIO_IDS = ['own-share-under-inbound', 'buffered-track-drains', 'churn-bounded-tracks'] as const;
const SENDER_PROLOGUE = ['ensure-group', 'ensure-member', 'connect', 'storage-counters-connected'] as const;
/** The buffered track's 66 sends on one key pass the shipped ordered track rate, so its sender connects at a raised one. */
const RAISED_SENDER_PROLOGUE = [
    'ensure-group',
    'ensure-member',
    'close-before-ordered-track-rate',
    'connect',
    'storage-counters-connected'
] as const;
const RECEIVER_PROLOGUE = ['ensure-group', 'ensure-member', 'connect'] as const;

type FairnessScenarioId = (typeof FAIRNESS_SCENARIO_IDS)[number];

const FAIRNESS_CARRIERS: Readonly<Record<FairnessScenarioId, readonly AlmConformanceCarrier[]>> = {
    'own-share-under-inbound': ['ws', 'rtc'],
    'buffered-track-drains': ['ws', 'rtc'],
    'churn-bounded-tracks': ['rtc']
};

function findScenario(carrier: AlmConformanceCarrier, scenarioId: FairnessScenarioId): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
        .find((candidate) => candidate.scenarioId === scenarioId);
    if (scenario === undefined) {
        throw new Error(`Missing ${scenarioId} over ${carrier}.`);
    }
    return scenario;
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

function isFairnessScenario(scenario: AlmConformanceScenario): boolean {
    return (FAIRNESS_SCENARIO_IDS as readonly string[]).includes(scenario.scenarioId);
}

function toRoleRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return [scenario.sender, scenario.receiver, scenario.recipientB, scenario.successor, scenario.sibling]
        .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined);
}

/**
 * A recipe's RTC fault as the page injects it, its message id read as `msgId`: a strip-proof rewrite becomes the port's,
 * and its release a spent drop, as the page resolves it.
 */
function toScriptedRtcFault(command: RallarBlackBoxTestTransportFaultInjectCommand, msgId: string): ScriptedTransportFault {
    const { faultId, match, remaining } = command;
    const action = command.action;
    if (typeof action === 'object' && 'rewrite' in action && action.rewrite !== 'strip-proof') {
        throw new Error(`${faultId} rewrites a frame other than by stripping its proof.`);
    }
    return {
        faultId,
        carrier: 'rtc',
        match: { controlType: match.controlType, typeId: match.typeId, msgId: match.msgId === undefined ? undefined : msgId },
        action: typeof action === 'object' && 'rewrite' in action
            ? (remaining === 0 ? 'drop' : { rewrite: { kind: 'strip-proof' } })
            : action,
        remaining
    };
}

/** Runs the named `stats` read and the assertions that follow it, the page answering with `ledger`. */
async function readLedgerTail(recipe: RallarBlackBoxTestRecipe, from: string, ledger: RallarBlackBoxTestAlmUsage): Promise<boolean> {
    const start = recipe.commands.findIndex((command) => command.commandId === `${recipe.recipeId}-${from}`);
    const following = recipe.commands.slice(start + 1);
    const end = following.findIndex((command) => command.kind !== 'assert');
    const runtime = createDefaultRallarBlackBoxTestRuntime({ readAlmUsage: async () => ledger });
    const commands = [recipe.commands[start], ...following.slice(0, end === -1 ? following.length : end)];
    return (await runtime.run({ kind: 'recipe.run', recipe: { ...recipe, commands } })).ok;
}

/**
 * Runs the promotion loop on a runtime whose log already holds the inbound `effect-drain` events given. Each digit's
 * wait gets 1 ms instead of its budget: the log is complete before the loop starts.
 */
async function runAfterDrains(command: RallarBlackBoxTestCommand, promotedCounts: readonly number[]): Promise<boolean> {
    if (command.kind !== 'loop') {
        throw new Error(`${command.commandId} is not a loop.`);
    }
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    writeAlmCellStartEvents(runtime, [command]);
    for (const promoted of promotedCounts) {
        runtime.recordEvent({
            kind: 'diagnostic',
            topic: 'rallar.browser.alm.inbound_diagnostics',
            payload: { data: { kind: 'effect-drain', lane: 'volatile', claimedCount: 1, deferred: [], promoted } }
        });
    }
    return (await runtime.run({ ...command, commands: command.commands.map((child) => ({ ...child, timeoutMs: 1 })) })).ok;
}

describe('fairness conformance scenarios', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)('catalogs the %s fairness cells on the two agents, in the full tag only, last in their family', (carrier) => {
        const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
        const cells = scenarios.filter(isFairnessScenario)
            .map(({ scenarioId, laneFamily, roles, tags }) => ({ scenarioId, laneFamily, roles, tags }));

        expect(cells).toEqual(
            FAIRNESS_SCENARIO_IDS.filter((scenarioId) => FAIRNESS_CARRIERS[scenarioId].includes(carrier)).map((scenarioId) => ({
                scenarioId,
                laneFamily: 'two-agent',
                roles: ['sender', 'receiver'],
                tags: ['full']
            }))
        );
        // A cell that reconnects or leaves runs after every cell that keeps its page as the prologue left it.
        const twoAgent = scenarios.filter((scenario) => scenario.laneFamily === 'two-agent').map(({ scenarioId }) => scenarioId);
        expect(twoAgent.slice(twoAgent.length - cells.length)).toEqual(cells.map(({ scenarioId }) => scenarioId));
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('gives every %s fairness cell identities no other scenario of the run shares, each a valid command', (carrier) => {
        const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
        const others = new Set(
            scenarios.filter((scenario) => !isFairnessScenario(scenario)).flatMap(toRoleRecipes)
                .flatMap((recipe) => recipe.commands.map((command) => command.commandId))
        );
        const own = scenarios.filter(isFairnessScenario).flatMap(toRoleRecipes).flatMap((recipe) => recipe.commands);

        expect(own.map((command) => command.commandId).filter((commandId) => others.has(commandId))).toEqual([]);
        expect(new Set(own.map((command) => command.commandId)).size).toBe(own.length);
        for (const command of own) {
            expect(validateRallarBlackBoxTestCommand(command), command.commandId).toEqual({ ok: true });
        }
    });
});

describe('own-share-under-inbound', () => {
    const atTheShare: RallarBlackBoxTestAlmUsage = {
        usage: { admissions: 28, bytes: 30_000, oldestAgeMs: 2_000, tracks: 0 },
        own: { admissions: 2, bytes: 1_200 },
        inbound: { admissions: 26, bytes: 28_800 },
        limits: { ...AL_VOLATILE_SESSION_LIMITS, maxAdmissions: 20 },
        overloaded: false,
        orderingTracks: 0,
        deliveredMarkers: 0,
        repliesHeld: 0,
        replyWaitsOpen: 0,
        publication: toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS),
        ordering: createALInboundOrderingCounters(),
        congestionEpisodes: toIdleALOutboundCongestionEpisodeFigures(),
        edgeOrder: IDLE_RALLAR_EDGE_ORDER_USAGE
    };

    it.each(FAIRNESS_CARRIERS['own-share-under-inbound'])(
        'fills the %s receiver\'s lowered total with arrivals, and its own send is still acknowledged under its share',
        async (carrier) => {
            const scenario = findScenario(carrier, 'own-share-under-inbound');

            expect(toCommandNames(scenario.receiver)).toEqual([
                ...RECEIVER_PROLOGUE,
                'close-before-lowered',
                'connect-lowered',
                'ready',
                'received-1',
                'send-2',
                'observe-acknowledged-2',
                'assert-acknowledged-2',
                'stats-own-share',
                'assert-inbound-at-the-bound',
                'assert-own-under-the-share',
                'assert-not-overloaded',
                'close-before-restored',
                'connect-restored',
                'stats'
            ]);
            // The count bound is lowered to 20, so its own share is 10; the byte bound keeps its constant.
            expect(findCommand(scenario.receiver, 'connect-lowered')).toMatchObject({
                kind: 'rtc.connect',
                rallar: { almVolatileLimits: { maxAdmissions: 20, maxBytes: AL_VOLATILE_SESSION_MAX_BYTES } }
            });
            const restored = findCommand(scenario.receiver, 'connect-restored');
            expect(restored.kind === 'rtc.connect' ? restored.rallar : undefined).not.toHaveProperty('almVolatileLimits');
            expect(findCommand(scenario.receiver, 'received-1')).toMatchObject({ count: 20, absent: false });
            const ownSend = {
                kind: 'messages.send',
                carrier,
                ack: 'receiver',
                reliability: 'at-least-once',
                ttlMs: 30_000
            };
            expect(findCommand(scenario.receiver, 'send-2')).toMatchObject({
                ...ownSend,
                handleId: `alm-${carrier}-own-share-under-inbound-receiver-send-2`
            });
            // A ready message the sender's connect has not yet subscribed for goes unseen, so the receiver repeats it
            // until the flood's first arrival; five repeats and the own send stay under the own share of 10.
            expect(findCommand(scenario.receiver, 'ready')).toEqual({
                kind: 'loop',
                commandId: `${scenario.receiver.recipeId}-ready`,
                count: 5,
                until: 'first-success',
                commands: [
                    expect.objectContaining({
                        ...ownSend,
                        commandId: `${scenario.receiver.recipeId}-ready-send`,
                        handleId: `alm-${carrier}-own-share-under-inbound-receiver-send-1-{loop.index}`
                    }),
                    expect.objectContaining({
                        kind: 'messages.received',
                        commandId: `${scenario.receiver.recipeId}-ready-heard`,
                        count: 1,
                        absent: false,
                        windowMs: 8_000,
                        timeoutMs: 9_000
                    })
                ]
            });
            expect(await readLedgerTail(scenario.receiver, 'stats-own-share', atTheShare)).toBe(true);
            const changes = [
                { inbound: { admissions: 19, bytes: 28_800 } },
                { own: { admissions: 10, bytes: 1_200 } },
                { overloaded: true }
            ];
            const results: boolean[] = [];
            for (const change of changes) {
                results.push(await readLedgerTail(scenario.receiver, 'stats-own-share', { ...atTheShare, ...change }));
            }
            expect(results).toEqual([false, false, false]);

            expect(toCommandNames(scenario.sender)).toEqual([...SENDER_PROLOGUE, 'received-1', 'flood', 'stats']);
            // The ready send arrives only after the receiver's reconnect, so the wait owns one readiness budget.
            expect(findCommand(scenario.sender, 'received-1')).toMatchObject({ count: 1, absent: false, windowMs: 57_000, timeoutMs: 58_000 });
            // The flood asks for no receipt, so its 20 sends are not one ACK apart. Its budget is the 30 s an arrival
            // counts: a flood slower than that could not hold the receiver's total at the bound.
            expect(findCommand(scenario.sender, 'flood')).toEqual({
                kind: 'loop',
                commandId: `${scenario.sender.recipeId}-flood`,
                count: 20,
                intervalMs: 75,
                timeoutMs: 30_000,
                commands: [expect.objectContaining({
                    kind: 'messages.send',
                    commandId: `${scenario.sender.recipeId}-flood-send`,
                    carrier,
                    ack: 'none',
                    reliability: 'at-least-once',
                    ttlMs: 30_000,
                    handleId: `alm-${carrier}-own-share-under-inbound-send-0-{loop.index}`
                })]
            });
        }
    );
});

/** 64 on every carrier (ruled 2026-12-19); the rtc two-agent family's limit was raised for it (below). */
const BUFFERED_COUNT = 64;
const BUFFERED_SEND_BUDGET_MS = 2_000;

describe('buffered-track-drains', () => {
    const toCues = (carrier: AlmConformanceCarrier): string => `alm-${carrier}-buffered-track-drains-cues`;
    // Over ws seq 2 is held at submission. Over rtc it is lost on the wire (ruled 2026-12-20): every copy leaves with its
    // proof stripped and the receiver refuses it, so its first send completes and holds no later send of the track.
    const MESSAGE_FAULTS = {
        ws: { name: 'hold-message-2-ws', action: 'not-ready' },
        rtc: { name: 'lose-message-2-rtc', action: { rewrite: 'strip-proof' } }
    } as const;
    const toMessageFault = (carrier: AlmConformanceCarrier) => MESSAGE_FAULTS[carrier === 'ws' ? 'ws' : 'rtc'];

    it.each([['ws', BUFFERED_COUNT], ['rtc', BUFFERED_COUNT]] as const)(
        'holds seq 2 at the %s transport, or loses it on the wire over rtc, while %i later sends leave bare and paced behind it, and the receiver delivers them all',
        (carrier, bufferedCount) => {
            const scenario = findScenario(carrier, 'buffered-track-drains');
            const bufferedSeqs = Array.from({ length: bufferedCount }, (_, offset) => offset + 3);

            // Seq 1 opens the receiver's track; seq 2 is held by its message id once its send returned it, so the
            // track's head stays monotonic while its arrival comes after the later sends. Those are held by the type
            // while they are paced out and leave together, then seq 2 right after: a browser session's 7 s wait for
            // the gap starts at their release, not at the first of them.
            expect(toCommandNames(scenario.sender)).toEqual([
                ...RAISED_SENDER_PROLOGUE,
                'send-1',
                'observe-transport-accepted-1',
                'assert-sent-1',
                `hold-${carrier}`,
                'send-2',
                toMessageFault(carrier).name,
                `release-${carrier}`,
                `hold-buffered-${carrier}`,
                'buffered-sends',
                `release-buffered-${carrier}`,
                `release-message-2-${carrier}`,
                'observe-admitted-2',
                'assert-admitted-2',
                `${toCues(carrier)}-sender-cue-released-2`,
                `${toCues(carrier)}-sender-cue-released-2-sent`,
                'stats'
            ]);
            const messageFault = findCommand(scenario.sender, toMessageFault(carrier).name);
            expect(messageFault).toMatchObject({
                kind: 'fault.inject',
                carrier,
                match: { msgId: `{resultCache.alm-${carrier}-buffered-track-drains-sender-send-2.value.msgId}` },
                action: toMessageFault(carrier).action,
                remaining: 'until-cleared'
            });
            // The type's hold covers seq 2 until its message id is known; over rtc its attempts settle not-ready there.
            const typeHold = findCommand(scenario.sender, `hold-${carrier}`);
            if (typeHold.kind !== 'fault.inject' || typeHold.carrier !== carrier) {
                throw new Error('The hold of seq 2 is not a transport fault of the cell\'s carrier.');
            }
            expect(typeHold.action).toBe(carrier === 'ws' ? 'not-ready' : 'drop');
            const release = findCommand(scenario.sender, `release-message-2-${carrier}`);
            expect(release).toMatchObject({ kind: 'fault.inject', action: toMessageFault(carrier).action, remaining: 0 });
            expect('faultId' in release && release.faultId).toBe('faultId' in messageFault && messageFault.faultId);
            // The later sends' hold is the scenario's type hold that covered seq 2 until its message fault took over.
            expect(findCommand(scenario.sender, `hold-buffered-${carrier}`)).toMatchObject({
                kind: 'fault.inject',
                match: typeHold.match,
                remaining: 'until-cleared'
            });
            const bufferedHold = findCommand(scenario.sender, `hold-buffered-${carrier}`);
            expect(findCommand(scenario.sender, `release-buffered-${carrier}`)).toMatchObject({
                kind: 'fault.inject',
                faultId: 'faultId' in bufferedHold ? bufferedHold.faultId : undefined,
                remaining: 0
            });
            // Over rtc the later sends' hold is a fault of its own, injected after seq 2's loss, so seq 2's frames
            // meet the loss first; over ws it is the type hold again.
            expect('faultId' in bufferedHold && bufferedHold.faultId === typeHold.faultId).toBe(carrier === 'ws');
            // One iteration of the literal sends and their pauses, so they share one budget of 2,000 ms a send: run
            // 45258793437 took 1,326 ms an iteration at 4 ms a storage read.
            const loop = findCommand(scenario.sender, 'buffered-sends');
            if (loop.kind !== 'loop') {
                throw new Error('buffered-sends is not a loop.');
            }
            expect(loop).toMatchObject({ count: 1, timeoutMs: bufferedCount * BUFFERED_SEND_BUDGET_MS });
            const prefix = `${scenario.sender.recipeId}-`;
            expect(loop.commands.map((command) => command.commandId?.replace(prefix, '')))
                .toEqual(bufferedSeqs.flatMap((seq) => [`send-${seq}`, `pause-${seq}`]));
            // No receipt is asked for (the receiver cannot acknowledge seq 3 to 66 before seq 2 arrives). Seq 2 is the
            // earliest send still live at the drain, so every lifetime covers the sender's commands from the held block
            // that carries seq 2's send to its cue, the loop by its budget, then the count's window, and stays within a
            // volatile session's age bound.
            const sends = [
                findCommand(scenario.sender, 'send-1'),
                findCommand(scenario.sender, 'send-2'),
                ...loop.commands.filter((command) => command.kind === 'messages.send')
            ];
            const received = findCommand(scenario.receiver, 'received-1');
            if (received.kind !== 'messages.received' || received.windowMs === undefined) {
                throw new Error('received-1 is not a windowed count.');
            }
            const senderNames = toCommandNames(scenario.sender);
            const fromHeldSendMs = scenario.sender.commands
                .slice(senderNames.indexOf(`hold-${carrier}`), senderNames.indexOf(`${toCues(carrier)}-sender-cue-released-2-sent`) + 1)
                .reduce((sum, command) => sum + (command.timeoutMs ?? 0), 0);
            expect(sends).toHaveLength(bufferedCount + 2);
            const ttls = new Set(sends.map((send) => 'ttlMs' in send ? send.ttlMs : undefined));
            expect(ttls.size).toBe(1);
            const [ttlMs] = [...ttls];
            expect(ttlMs).toBe(fromHeldSendMs + received.windowMs);
            expect(ttlMs).toBeLessThanOrEqual(AL_VOLATILE_SESSION_MAX_AGE_MS);
            for (const [index, send] of sends.entries()) {
                expect(send).toMatchObject({
                    reliability: 'at-least-once',
                    ack: 'none',
                    orderingKey: `alm-${carrier}-buffered-track-drains`,
                    seq: index + 1
                });
            }
            for (const pause of loop.commands.filter((command) => command.kind === 'wait')) {
                expect(pause).toMatchObject({ absent: true, timeoutMs: 75 });
            }
            // The count opens once the sender cued the release of seq 2, so it owns one send's budget past the cue.
            expect(received).toMatchObject({ count: bufferedCount + 2, absent: false, windowMs: 27_000, timeoutMs: 28_000 });
        }
    );

    it.each(FAIRNESS_CARRIERS['buffered-track-drains'])('counts the %s arrivals only after the sender cued the release of seq 2', (carrier) => {
        const scenario = findScenario(carrier, 'buffered-track-drains');
        const cue = { marker: 'buffered-track-drains-cues', carrier, cue: 'released-2' };
        const senderIds = scenario.sender.commands.map((command) => command.commandId);
        const receiverIds = scenario.receiver.commands.map((command) => command.commandId);
        const cueSend = senderIds.indexOf(`${toCues(carrier)}-sender-cue-released-2`);
        const cueWait = receiverIds.indexOf(`${toCues(carrier)}-receiver-cue-released-2-received`);

        expect(scenario.sender.commands[cueSend]).toMatchObject({ kind: 'messages.send', carrier: 'ws', payload: cue });
        expect(cueSend).toBeGreaterThan(senderIds.indexOf(`${scenario.sender.recipeId}-release-message-2-${carrier}`));
        expect(scenario.receiver.commands[cueWait]).toMatchObject({
            kind: 'wait',
            match: { kind: 'message', connection: 'receiver', payloadPath: 'data.payload', equals: cue }
        });
        expect(cueWait).toBeLessThan(receiverIds.indexOf(`${scenario.receiver.recipeId}-received-1`));
        // The cue wait opens with the sender's body and covers every one of its commands before the cue, its storage
        // baseline first and the loop by its budget; it is the cell's longest step, so each role's recipe runs that
        // much past the ordinary budget.
        const senderBodyMs = scenario.sender.commands.slice(RAISED_SENDER_PROLOGUE.indexOf('storage-counters-connected'), cueSend + 2)
            .reduce((sum, command) => sum + (command.timeoutMs ?? 0), 0);
        expect(scenario.receiver.commands[cueWait]?.timeoutMs).toBe(senderBodyMs);
        expect(senderBodyMs).toBeGreaterThan(BUFFERED_COUNT * BUFFERED_SEND_BUDGET_MS);
        for (const recipe of [scenario.sender, scenario.receiver]) {
            expect(computeAlmRecipeRunTimeoutMs(recipe, ORDINARY_RUN_MS), recipe.recipeId)
                .toBe(ORDINARY_RUN_MS + senderBodyMs);
        }
    });

    it('loses every rtc copy of seq 2 while the later sends are held, so no copy of it waits for their release', () => {
        const scenario = findScenario('rtc', 'buffered-track-drains');
        const names = toCommandNames(scenario.sender);
        const faults = createScriptedTransportFaultPort();
        const typeHold = findCommand(scenario.sender, 'hold-rtc');
        if (typeHold.kind !== 'fault.inject' || typeHold.carrier !== 'rtc') {
            throw new Error('The hold of seq 2 is not an rtc transport fault.');
        }
        const { typeId } = typeHold.match;
        const toFrame = (msgId: string) => JSON.stringify({ id: { msgId }, payload: { typeId } });
        const injectThrough = (name: string): void => {
            for (const command of scenario.sender.commands.slice(0, names.indexOf(name) + 1)) {
                if (command.kind === 'fault.inject' && command.carrier === 'rtc') {
                    faults.inject(toScriptedRtcFault(command, 'seq-2'));
                }
            }
        };

        injectThrough('hold-buffered-rtc');
        expect(faults.decideSend('rtc', toFrame('seq-2')).kind).toBe('rewrite');
        expect(faults.decideSend('rtc', toFrame('seq-3')).kind).toBe('drop');
        faults.clear();
        injectThrough('release-buffered-rtc');
        expect(faults.decideSend('rtc', toFrame('seq-2')).kind).toBe('rewrite');
        expect(faults.decideSend('rtc', toFrame('seq-3')).kind).toBe('pass');
    });

    it('reads a promoted release on rtc, where the receiver is the hop that buffered the track', async () => {
        const scenario = findScenario('rtc', 'buffered-track-drains');

        expect(toCommandNames(scenario.receiver)).toEqual([
            ...RECEIVER_PROLOGUE,
            `${toCues('rtc')}-receiver-cue-listen`,
            `${toCues('rtc')}-receiver-cue-listen-sent`,
            `${toCues('rtc')}-receiver-cue-released-2-received`,
            'received-1',
            'promoted-release',
            'stats'
        ]);
        const promotion = findCommand(scenario.receiver, 'promoted-release');
        expect(promotion).toMatchObject({ kind: 'loop', count: 9, until: 'first-success' });
        expect(await runAfterDrains(promotion, [0, 0, 12, 0])).toBe(true);
        expect(await runAfterDrains(promotion, [0, 9])).toBe(true);
        expect(await runAfterDrains(promotion, [0, 0])).toBe(false);
    });

    it('reads only the arrivals on ws, where the server is the hop that buffered the track', () => {
        const scenario = findScenario('ws', 'buffered-track-drains');

        expect(toCommandNames(scenario.receiver)).toEqual([
            ...RECEIVER_PROLOGUE,
            `${toCues('ws')}-receiver-cue-listen`,
            `${toCues('ws')}-receiver-cue-listen-sent`,
            `${toCues('ws')}-receiver-cue-released-2-received`,
            'received-1',
            'stats'
        ]);
    });
});

describe('computeAlmRecipeRunTimeoutMs', () => {
    it('keeps the ordinary budget for a recipe whose metadata states no extension', () => {
        const scenario = findScenario('rtc', 'own-share-under-inbound');

        expect(computeAlmRecipeRunTimeoutMs(scenario.sender, ORDINARY_RUN_MS)).toBe(ORDINARY_RUN_MS);
        expect(computeAlmRecipeRunTimeoutMs({ ...scenario.sender, metadata: undefined }, 5_000)).toBe(5_000);
    });

    it('adds the extension a recipe\'s metadata states to the ordinary budget', () => {
        const recipe = findScenario('rtc', 'own-share-under-inbound').sender;

        expect(computeAlmRecipeRunTimeoutMs({ ...recipe, metadata: { ...recipe.metadata, ...toAlmRecipeRunExtensionMetadata(42_000) } }, 5_000))
            .toBe(47_000);
        expect(computeAlmRecipeRunTimeoutMs({ ...recipe, metadata: toAlmRecipeRunExtensionMetadata(0) }, 5_000)).toBe(5_000);
    });

    it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '42000', null, {}])('refuses a stated extension of %s', (value) => {
        const recipe = findScenario('rtc', 'own-share-under-inbound').sender;

        expect(() => computeAlmRecipeRunTimeoutMs({ ...recipe, metadata: { almRecipeRunExtensionMs: value } }, 5_000))
            .toThrow(/almRecipeRunExtensionMs/);
    });
});

describe('ALM_LANE_FAMILY_TIMEOUT_MS', () => {
    function computeWorstCaseCellMs(scenarioId: FairnessScenarioId): number {
        const scenario = findScenario('rtc', scenarioId);
        return computeAlmLaneWorstCaseCellMs([scenario.sender, scenario.receiver]);
    }

    it('clears the rtc two-agent family\'s measured time with its two extended cells and its unmeasured one at their worst, each failed and waited out', () => {
        // Run 45009025510 took 846 s for the family over rtc, of which an estimated 150 s was churn-bounded-tracks and
        // 90 s buffered-track-drains. ordering-skips-told came after that run, so it counts at its worst.
        const measuredBaseMs = 846_000 - 150_000 - 90_000;
        const skipsTold = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .find((candidate) => candidate.scenarioId === 'ordering-skips-told');
        if (skipsTold === undefined) {
            throw new Error('ordering-skips-told is not in the rtc catalog.');
        }
        const worstCaseMs = measuredBaseMs + computeWorstCaseCellMs('churn-bounded-tracks') +
            computeWorstCaseCellMs('buffered-track-drains') +
            computeAlmLaneWorstCaseCellMs([skipsTold.sender, skipsTold.receiver]);

        // 2,490 s at 64 buffered sends; the limit adds the 192 s it cleared the family by before ordering-skips-told.
        expect(worstCaseMs).toBe(2_490_000);
        expect(ALM_LANE_FAMILY_TIMEOUT_MS).toBe(worstCaseMs + 192_000);
    });
});

describe('churn-bounded-tracks', () => {
    const atTheCap: RallarBlackBoxTestAlmUsage = {
        usage: { admissions: 300, bytes: 180_000, oldestAgeMs: 9_000, tracks: 0 },
        own: { admissions: 0, bytes: 0 },
        inbound: { admissions: 300, bytes: 180_000 },
        limits: AL_VOLATILE_SESSION_LIMITS,
        overloaded: false,
        orderingTracks: 256,
        deliveredMarkers: 256,
        repliesHeld: 0,
        replyWaitsOpen: 0,
        publication: toIdleALOutboundPublicationStageReport(AL_PUBLICATION_STAGE_LIMITS),
        ordering: createALInboundOrderingCounters(),
        congestionEpisodes: toIdleALOutboundCongestionEpisodeFigures(),
        edgeOrder: IDLE_RALLAR_EDGE_ORDER_USAGE
    };

    it('opens 280 tracks with one send each, paced, and leaves; the receiver then holds exactly the cap of ordering snapshots', async () => {
        const scenario = findScenario('rtc', 'churn-bounded-tracks');

        expect(toCommandNames(scenario.sender)).toEqual([
            ...SENDER_PROLOGUE,
            'close-before-raised',
            'connect-raised',
            'open-tracks',
            'observe-last-track',
            'assert-last-track-acknowledged',
            'close-departs',
            'stats'
        ]);
        // The sender's own ledger holds every one of its live tracks; 64 by default. 280 is the cap and a margin.
        expect(findCommand(scenario.sender, 'connect-raised')).toMatchObject({
            rallar: {
                almVolatileLimits: {
                    maxAdmissions: AL_VOLATILE_SESSION_LIMITS.maxAdmissions,
                    maxBytes: AL_VOLATILE_SESSION_LIMITS.maxBytes,
                    maxTracks: 560
                }
            }
        });
        expect(findCommand(scenario.sender, 'open-tracks')).toMatchObject({
            kind: 'loop',
            count: 280,
            intervalMs: 75,
            commands: [{
                kind: 'messages.send',
                reliability: 'at-least-once',
                orderingKey: 'alm-rtc-churn-bounded-tracks-{loop.index}',
                seq: 1,
                handleId: 'alm-rtc-churn-bounded-tracks-send-0-{loop.index}'
            }]
        });
        // The loop names each handle by its index, so the last track's handle ends in 279. The sender leaves only once the
        // receiver acknowledged it, within its 30 s lifetime: RTC `transport-accepted` is the frame leaving the data
        // channel, and a close then could lose it in the transport's buffer.
        expect(findCommand(scenario.sender, 'observe-last-track')).toMatchObject({
            kind: 'messages.observe',
            handleId: 'alm-rtc-churn-bounded-tracks-send-0-279',
            state: ['acknowledged'],
            timeoutMs: 30_000
        });
        expect(findCommand(scenario.sender, 'assert-last-track-acknowledged')).toMatchObject({
            kind: 'assert',
            operator: 'equals',
            expected: 'acknowledged'
        });
        expect(findCommand(scenario.sender, 'close-departs')).toEqual({ kind: 'close', commandId: `${scenario.sender.recipeId}-close-departs` });

        // The receiver counts the 280 as they arrive, with no cue from the sender, which leaves right after its last.
        expect(toCommandNames(scenario.receiver)).toEqual([
            ...RECEIVER_PROLOGUE,
            'received-1',
            'ordering-tracks-cap-stated',
            'stats-ordering-tracks',
            'assert-ordering-tracks-within-the-cap',
            'assert-ordering-tracks-at-the-cap',
            'stats'
        ]);
        // The memory store states its count at the end of a newly opened track's eviction pass, not at its delivery.
        expect(findCommand(scenario.receiver, 'ordering-tracks-cap-stated')).toEqual({
            kind: 'wait',
            commandId: `${scenario.receiver.recipeId}-ordering-tracks-cap-stated`,
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.storage',
                payloadPath: 'data',
                contains: '/volatile"',
                payloadFields: { 'data.kind': 'ordering-tracks', 'data.tracks': 256 },
                sinceCommandIdPrefix: `${scenario.receiver.recipeId}-`
            },
            timeoutMs: 27_000
        });
        expect(await readLedgerTail(scenario.receiver, 'stats-ordering-tracks', atTheCap)).toBe(true);
        const results: boolean[] = [];
        for (const orderingTracks of [257, 255, 0]) {
            results.push(await readLedgerTail(scenario.receiver, 'stats-ordering-tracks', { ...atTheCap, orderingTracks }));
        }
        expect(results).toEqual([false, false, false]);
    });
    // Run 45258793437's runner read storage at 4 ms an operation, and its 280 sends would have taken about 370 s.
    it('bounds the loop by a 600 s ceiling, not a budget per send: each send\'s own 10 s timeout is the check that it progresses', () => {
        const scenario = findScenario('rtc', 'churn-bounded-tracks');

        expect(findCommand(scenario.sender, 'open-tracks')).toMatchObject({
            kind: 'loop',
            count: 280,
            intervalMs: 75,
            timeoutMs: 600_000,
            commands: [{ kind: 'messages.send', timeoutMs: 10_000 }]
        });
    });

    it('fails the receiver\'s count only when no track arrives for as long as the sender may take to reach its first track', () => {
        const scenario = findScenario('rtc', 'churn-bounded-tracks');
        // The sender's body up to its last track: its storage baseline (3 s), its reconnect (45 s and 30 s of
        // readiness), the loop's ceiling, the last track's acknowledgement (30 s) and its assertion (2 s).
        const senderBodyMs = 3_000 + 45_000 + 30_000 + 600_000 + 30_000 + 2_000;

        expect(findCommand(scenario.receiver, 'received-1')).toMatchObject({
            kind: 'messages.received',
            count: 280,
            absent: false,
            // The storage baseline, the reconnect and one send: the longest the sender may take to its first track,
            // and longer than any later track takes after the one before it.
            stallMs: 3_000 + 45_000 + 30_000 + 10_000,
            windowMs: senderBodyMs,
            timeoutMs: senderBodyMs + 1_000
        });
        for (const recipe of [scenario.sender, scenario.receiver]) {
            expect(computeAlmRecipeRunTimeoutMs(recipe, ORDINARY_RUN_MS), recipe.recipeId)
                .toBe(ORDINARY_RUN_MS + senderBodyMs);
        }
    });
});
