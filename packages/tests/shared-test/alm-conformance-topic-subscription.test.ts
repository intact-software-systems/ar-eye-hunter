import {
    describe,
    expect,
    expectTypeOf,
    it
} from 'vitest';

import { newALRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALNackControlMessage,
    newALRepairControlMessage,
    parseALControlMessage
} from '@shared/al-contracts/al-control.ts';
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { writeALOutboundControlAdmissionDiagnostic } from '@shared/alm/outbound/control/write-al-outbound-control-admission-diagnostic.ts';

import { isAssertOperatorSatisfied } from '@shared-test/rallar-bb-test/assert/assert-value-operators.ts';
import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { toAlmCellSettleCommand } from '@shared-test/rallar-bb-test/conformance/alm/cell/to-alm-cell-authored-commands.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { SUBSCRIPTION_PHASE_MS } from '@shared-test/rallar-bb-test/conformance/alm/granted-topic/subscription-phase-budgets.ts';
import type { AlmConformanceIdentityParticipant } from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-conformance-identity.ts';
import {
    assessAlmUnconfirmedReceiptRole,
    toAlmUnconfirmedReceiptRole
} from '@shared-test/rallar-bb-test/conformance/alm/identity/assess-alm-unconfirmed-receipt-role.ts';
import { resolveAlmConformancePrincipals } from '@shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts';
import { toPublishUntilConfirmedCommands } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/topic-subscription/topic-subscription-publications.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestJsonValue,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import {
    createDefaultRallarBlackBoxTestRuntime
} from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toTestALNackPayload } from '../al-control-test-payloads.ts';
import { CONFORMANCE_BARRIERED_SETTLE, CONFORMANCE_PRINCIPAL_IDS, toConformanceInput } from './alm-conformance-test-input.ts';
import {
    describeDeclaredStartStates,
    PERMISSIONS,
    toGrantRequests,
    type DeclaredState,
    type GrantRequest,
    type Permissions,
    type StartStateTable
} from './describe-declared-start-states.ts';

import { toNestedCommands } from './to-nested-commands.ts';
import { writeAlmCellStartEvents } from './write-alm-cell-start-events.ts';

const FOUR_ROLE_IDS = [
    'subscription-delivery',
    'subscription-token-count',
    'subscription-revoke-disconnected',
    'subscription-ordered-entry',
    'subscription-ordered-omission',
    'subscription-ordered-reconnect'
] as const;

const GRANTED_TOPIC_ID = 'room.alm-conformance-granted';

const { NONE, SUBSCRIBE, BOTH } = PERMISSIONS;

/** Both producers hold both permissions and the sibling shares the sender's; only the receiver and sibling elect. */
const PRODUCERS_HOLD_BOTH: DeclaredState = { receiver: SUBSCRIBE, 'publisher-b': BOTH, sender: BOTH };

const TOPIC_SUBSCRIPTION_START_STATES: StartStateTable = {
    'subscription-delivery': PRODUCERS_HOLD_BOTH,
    'subscription-ordered-entry': PRODUCERS_HOLD_BOTH,
    'subscription-ordered-omission': PRODUCERS_HOLD_BOTH,
    'subscription-ordered-reconnect': PRODUCERS_HOLD_BOTH,
    // The sender's grant is the cell's subject: it follows the receiver's release of its first token.
    'subscription-token-count': { receiver: SUBSCRIBE, 'publisher-b': NONE, sender: NONE },
    'subscription-revoke-disconnected': { receiver: SUBSCRIBE, 'publisher-b': NONE, sender: BOTH },
    'subscription-successor': { receiver: PERMISSIONS.PUBLISH, sender: SUBSCRIBE }
};

describeDeclaredStartStates('subscription-', TOPIC_SUBSCRIPTION_START_STATES);

/** The api-v1 mutation route's own rule for a `requests/{requestId}` path segment. */
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

function toTopicSubscriptionScenarios(carrier: (typeof ALM_CONFORMANCE_CARRIERS)[number]): readonly AlmConformanceScenario[] {
    return createAlmConformanceRecipes(toConformanceInput(carrier))
        .filter(({ scenarioId }) => scenarioId.startsWith('subscription-'));
}

function toRoleRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    return scenario.roles.flatMap((role) => toAlmConformanceRoleRecipe(scenario, role) ?? []);
}

/** A request id as the page resolves it: a 13-character runtime identity and a poll's first attempt. */
function toResolvedRequestIds(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return toNestedCommands(recipe.commands).flatMap((command) => {
        const path = command.kind === 'http.request' ? command.request.path : undefined;
        const requestId = path?.split('/requests/')[1];
        return requestId === undefined
            ? []
            : [requestId.replace('{runtimeIdentity}', 'k3x9q2m7v1z0p').replace('{loop.iteration}', '1')];
    });
}

/** A role's recipe run as the control run records it: every command ok, with the values the cell reads. */
/** A role's run as the control snapshot records it: every authored command ok, with the given values. */
function toRecipeRunParticipant(
    role: string,
    recipe: RallarBlackBoxTestRecipe,
    values: Readonly<Record<string, RallarBlackBoxTestJsonValue>>
): AlmConformanceIdentityParticipant {
    const commandId = `${recipe.recipeId}-run`;
    const agentId = `agent-${role}`;
    const timing = { startedAtEpochMs: 1, endedAtEpochMs: 2, durationMs: 1 };
    const results = recipe.commands.map((command) => ({
        commandId: command.commandId!,
        kind: command.kind,
        ok: true,
        status: 'ok' as const,
        ...timing,
        ...(command.commandId! in values ? { value: values[command.commandId!] } : {})
    }));
    return {
        role,
        agentId,
        commandId,
        recipe,
        result: {
            kind: 'result',
            protocolVersion: 1,
            runId: 'run',
            agentId,
            commandId,
            ok: true,
            result: { commandId, kind: 'recipe.run', ok: true, status: 'ok', ...timing, value: { recipeId: recipe.recipeId, results } }
        }
    };
}

describe('ALM topic subscription conformance', () => {
    it('the four-role family declares sender, publisher-b, receiver and sibling and runs on every carrier', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = toTopicSubscriptionScenarios(carrier);
            const fourRole = scenarios.filter(({ laneFamily }) => laneFamily === 'four-role');

            expect(fourRole.map(({ scenarioId }) => scenarioId), carrier).toEqual(FOUR_ROLE_IDS);
            for (const scenario of fourRole) {
                expect(scenario.roles).toEqual(['sender', 'publisher-b', 'receiver', 'sibling']);
                expect(scenario.tags).toEqual(['full']);
                expect(scenario.publisherB?.recipeId).toBe(`alm-${carrier}-${scenario.scenarioKey}-publisher-b`);
                expect(toAlmConformanceRoleRecipe(scenario, 'publisher-b')).toBe(scenario.publisherB);
            }
            expect(scenarios.filter(({ laneFamily }) => laneFamily === 'same-context').map(({ roles }) => roles))
                .toEqual(carrier === 'ws' ? [['sender', 'receiver', 'successor']] : []);
        }
    });

    it('connects every role on the granted topic and opens its channel there as granted', () => {
        for (const scenario of toTopicSubscriptionScenarios('ws')) {
            for (const recipe of toRoleRecipes(scenario)) {
                const connect = recipe.commands.find((command) => command.kind === 'rtc.connect');
                expect(connect?.kind === 'rtc.connect' ? connect.rallar : undefined, recipe.recipeId).toMatchObject({
                    topicId: GRANTED_TOPIC_ID,
                    messageSelector: { topicId: GRANTED_TOPIC_ID, access: 'granted' }
                });
                expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe), recipe.recipeId)
                    .toMatchObject({ ok: true });
            }
        }
    });

    it('owner grants resolve the principal placeholders from principalIdsByRole', () => {
        const [delivery] = toTopicSubscriptionScenarios('ws');
        if (delivery === undefined) {
            throw new Error('The ws carrier creates the subscription-delivery cell.');
        }

        const grantee = (principalId: string | undefined, operation: GrantRequest['operation'], permissions: Permissions) => ({
            operation,
            principalId,
            topicId: GRANTED_TOPIC_ID,
            permissions
        });
        // Per principal: a revoke of its rows and of what it does not hold, then a grant of what it holds.
        expect(toGrantRequests(delivery.receiver.commands)).toEqual([
            grantee(CONFORMANCE_PRINCIPAL_IDS.receiver, 'revoke', { publish: true, subscribe: true }),
            grantee(CONFORMANCE_PRINCIPAL_IDS.receiver, 'grant', { publish: false, subscribe: true }),
            grantee(CONFORMANCE_PRINCIPAL_IDS['publisher-b'], 'revoke', { publish: false, subscribe: true }),
            grantee(CONFORMANCE_PRINCIPAL_IDS['publisher-b'], 'grant', { publish: true, subscribe: true }),
            grantee(CONFORMANCE_PRINCIPAL_IDS.sender, 'revoke', { publish: false, subscribe: true }),
            grantee(CONFORMANCE_PRINCIPAL_IDS.sender, 'grant', { publish: true, subscribe: true })
        ]);
        expect(JSON.stringify(delivery.receiver)).not.toContain('{principal:');
    });

    it('creates no cell whose principals the caller does not resolve, and an unresolved placeholder throws', () => {
        const { sender: _sender, ...withoutSender } = CONFORMANCE_PRINCIPAL_IDS;
        const delivery = toTopicSubscriptionScenarios('ws').find(({ scenarioId }) => scenarioId === 'subscription-delivery')!;

        expect(
            createAlmConformanceRecipes({ ...toConformanceInput('ws'), principalIdsByRole: withoutSender })
                .some(({ scenarioId }) => scenarioId.startsWith('subscription-'))
        ).toBe(false);
        expect(() =>
            resolveAlmConformancePrincipals(
                { ...delivery.receiver, commands: [{ kind: 'assert', source: '{principal:sender}', operator: 'exists', expected: true }] },
                withoutSender
            )
        ).toThrow('alm-ws-subscription-delivery-receiver names {principal:sender}, which principalIdsByRole does not resolve.');
        expect(
            createAlmConformanceRecipes({
                ...toConformanceInput('ws'),
                laneFamilies: ['two-agent', 'addressed', 'three-agent'],
                principalIdsByRole: {}
            }).some(({ scenarioId }) => scenarioId.startsWith('subscription-'))
        ).toBe(false);
    });

    it('every topic-subscription requestId is at least 20 characters', () => {
        for (const carrier of ['ws', 'rtc-with-ws-fallback'] as const) {
            const requestIds = toTopicSubscriptionScenarios(carrier).flatMap(toRoleRecipes).flatMap(toResolvedRequestIds);

            expect(requestIds.length, carrier).toBeGreaterThan(0);
            for (const requestId of requestIds) {
                expect(requestId, requestId).toMatch(REQUEST_ID_PATTERN);
            }
        }
    });

    it('publisher-b recipes carry the sender commands', () => {
        const [delivery] = toTopicSubscriptionScenarios('ws');
        const sends = (recipe: RallarBlackBoxTestRecipe | undefined) =>
            toNestedCommands(recipe?.commands ?? []).flatMap((command) =>
                command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.topicId === GRANTED_TOPIC_ID
                    ? [command.payload]
                    : []
            );

        expect(sends(delivery?.sender)).toEqual([
            { marker: 'subscription-delivery', carrier: 'ws', publication: 'publication-a' }
        ]);
        expect(sends(delivery?.publisherB)).toEqual([
            { marker: 'subscription-delivery', carrier: 'ws', publication: 'publication-c' }
        ]);
    });

    it('opens the successor once the owner page read its own generation', () => {
        const successor = toTopicSubscriptionScenarios('ws').find(({ laneFamily }) => laneFamily === 'same-context');
        if (successor === undefined) {
            throw new Error('The ws carrier creates the subscription-successor cell.');
        }
        const gate = successor.successorGate;
        const ownerCommands = successor.sender.commands.map(({ kind, commandId }) => ({ kind, commandId }));

        expect(gate).toEqual({ role: 'sender', commandId: 'alm-ws-subscription-successor-sender-tokens-owner-generation' });
        expect(ownerCommands.findIndex(({ commandId }) => commandId === gate?.commandId))
            .toBe(ownerCommands.findIndex(({ kind }) => kind === 'loop') + 1);
    });

    it.each(
        [
            { carrier: 'ws', outsideAudience: 0 },
            { carrier: 'rtc', outsideAudience: 1 },
            { carrier: 'rtc-with-ws-fallback', outsideAudience: 1 }
        ] as const
    )(
        'ends a publish loop over $carrier once the receipt expects the awaited recipients and $outsideAudience outside, the rest confirming',
        ({ carrier, outsideAudience }) => {
            const [delivery] = toTopicSubscriptionScenarios(carrier);
            for (const [producer, name] of [[delivery?.sender, 'publication-a'], [delivery?.publisherB, 'publication-c']] as const) {
                const commands = producer?.commands ?? [];
                const loop = commands.find(({ commandId }) => commandId === `${producer?.recipeId}-${name}`);
                const facts = (loop?.kind === 'loop' ? loop.commands : []).flatMap((command) =>
                    command.kind === 'assert' ? [{ source: command.source.split('.').at(-1), expected: command.expected }] : []
                );

                // The other producer holds `subscribe` without an election: over RTC it is frozen in and ends outside.
                expect(facts, producer?.recipeId).toEqual([
                    { source: 'expectedRecipientPeerIds', expected: 2 + outsideAudience },
                    { source: 'confirmedRecipientPeerIds', expected: 2 },
                    { source: 'outsideAudienceRecipientPeerIds', expected: outsideAudience }
                ]);
                expect(commands.slice(commands.indexOf(loop!) + 1).map(({ commandId }) => commandId).slice(0, 2)).toEqual([
                    `${producer?.recipeId}-cue-${name}-confirmed`,
                    `${producer?.recipeId}-cue-${name}-confirmed-sent`
                ]);
            }
        }
    );

    it('holds every delivery subscriber\'s election until both producers cued their confirmed copy', () => {
        const [delivery] = toTopicSubscriptionScenarios('ws');
        for (const recipe of [delivery?.receiver, delivery?.sibling]) {
            const ids = (recipe?.commands ?? []).map(({ commandId }) => commandId ?? '');
            const firstRelease = ids.findIndex((id) => id.includes('-unsubscribe-'));
            const cueWaits = ids.flatMap((id, index) => id.endsWith('-confirmed-received') ? [index] : []);

            expect(cueWaits, recipe?.recipeId).toHaveLength(2);
            expect(Math.max(...cueWaits), recipe?.recipeId).toBeLessThan(firstRelease);
        }
    });

    it('keeps the successor\'s election, which the replaced owner page\'s later row reads name', () => {
        const successor = toTopicSubscriptionScenarios('ws').find(({ laneFamily }) => laneFamily === 'same-context');

        expect(toNestedCommands(successor?.successor?.commands ?? []).filter(({ kind }) => kind === 'messages.unsubscribe'))
            .toEqual([]);
    });

    it('pins the revoke-disconnected sibling to nothing received and a refused re-assertion, and the receiver to both', () => {
        const scenario = toTopicSubscriptionScenarios('ws').find(({ scenarioId }) => scenarioId === 'subscription-revoke-disconnected');
        const sibling = toNestedCommands(scenario?.sibling?.commands ?? []);
        const receiver = scenario?.receiver.commands ?? [];
        const publicationWaits = (commands: readonly RallarBlackBoxTestCommand[]) =>
            commands.flatMap((command) => command.kind === 'wait' && command.commandId?.includes('-publication-') ? [command.absent === true] : []);

        expect(publicationWaits(sibling)).toEqual([true, true]);
        expect(publicationWaits(receiver)).toEqual([false, false]);
        expect(sibling.find(({ commandId }) => commandId?.endsWith('-assert-reasserted-refused'))).toMatchObject({
            operator: 'equals',
            expected: 'refused'
        });
    });

    // A pause only lets time pass; a receipt's lists stop changing once its handle has ended.
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'reads each revoke-disconnected receipt over %s only once its publication\'s handle has ended, after the last publication, with no pause',
        (carrier) => {
            const scenario = toTopicSubscriptionScenarios(carrier).find(({ scenarioId }) => scenarioId === 'subscription-revoke-disconnected');
            const sender = scenario?.sender.commands ?? [];
            const prefix = `alm-${carrier}-subscription-revoke-disconnected-sender-`;
            const indexOf = (name: string) => sender.findIndex(({ commandId }) => commandId === `${prefix}${name}`);

            expect(
                sender.filter((command) =>
                    command.kind === 'wait' && command.match.kind === 'diagnostic' && command.match.topic === 'rallar.black-box.alm.pause'
                )
            )
                .toEqual([]);
            for (const publication of ['publication-1', 'publication-2']) {
                const observe = indexOf(`${publication}-observe`);
                expect(sender[observe], publication).toEqual({
                    kind: 'messages.observe',
                    commandId: `${prefix}${publication}-observe`,
                    connection: expect.any(String),
                    handleId: `${prefix}${publication}-send`,
                    state: ['acknowledged'],
                    timeoutMs: expect.any(Number)
                });
                expect(observe, publication).toBeGreaterThan(indexOf('publication-2-send'));
                expect(indexOf(`${publication}-receipts`), publication).toBe(observe + 1);
            }
        }
    );

    it('fails a receipt that confirms the role the sender names unconfirmed, naming that role', () => {
        const scenario = toTopicSubscriptionScenarios('ws').find(({ scenarioId }) => scenarioId === 'subscription-revoke-disconnected');
        if (scenario?.sibling === undefined) {
            throw new Error('The ws carrier creates the subscription-revoke-disconnected cell.');
        }
        const siblingConnect = scenario.sibling.commands.find(({ kind }) => kind === 'rtc.connect')!.commandId!;
        const sibling = toRecipeRunParticipant('sibling', scenario.sibling, { [siblingConnect]: { sessionId: 'sibling-session' } });
        const toSender = (first: readonly string[], second: readonly string[]) =>
            toRecipeRunParticipant('sender', scenario.sender, {
                'alm-ws-subscription-revoke-disconnected-sender-publication-1-receipts': { confirmedRecipientPeerIds: first },
                'alm-ws-subscription-revoke-disconnected-sender-publication-2-receipts': { confirmedRecipientPeerIds: second }
            });

        expect(assessAlmUnconfirmedReceiptRole({
            runId: 'run',
            sender: toSender(['receiver-session'], ['receiver-session']),
            unconfirmed: sibling
        })).toEqual([]);
        expect(assessAlmUnconfirmedReceiptRole({
            runId: 'run',
            sender: toSender(['receiver-session'], ['receiver-session', 'sibling-session']),
            unconfirmed: sibling
        })).toEqual([
            'alm-ws-subscription-revoke-disconnected-sender-publication-2-send: the receipt confirms the sibling, which ' +
            'no receipt of the cell may confirm.'
        ]);
        expect(assessAlmUnconfirmedReceiptRole({
            runId: 'run',
            sender: { ...toSender([], []), result: undefined },
            unconfirmed: sibling
        })).toEqual(['sender: missing, mismatched or failed recipe envelope.']);
    });

    it('judges the revoke-disconnected sender on the commands the shared identity entry yields: its settle is the harness\'s', () => {
        const scenario = toTopicSubscriptionScenarios('ws').find(({ scenarioId }) => scenarioId === 'subscription-revoke-disconnected');
        if (scenario?.sibling === undefined) {
            throw new Error('The ws carrier creates the subscription-revoke-disconnected cell.');
        }
        const siblingConnect = scenario.sibling.commands.find(({ kind }) => kind === 'rtc.connect')!.commandId!;
        const sibling = toRecipeRunParticipant('sibling', scenario.sibling, { [siblingConnect]: { sessionId: 'sibling-session' } });
        const receipt = scenario.sender.commands.find(({ kind }) => kind === 'messages.receipts')!;
        const settleReceipt = toAlmCellSettleCommand({ ...receipt, commandId: 'settle-receipt' });
        const settled = { ...scenario.sender, commands: [settleReceipt, ...scenario.sender.commands] };
        const sender = toRecipeRunParticipant('sender', settled, {
            'settle-receipt': { confirmedRecipientPeerIds: ['sibling-session'] },
            'alm-ws-subscription-revoke-disconnected-sender-publication-1-receipts': { confirmedRecipientPeerIds: ['receiver-session'] },
            'alm-ws-subscription-revoke-disconnected-sender-publication-2-receipts': { confirmedRecipientPeerIds: ['receiver-session'] }
        });

        expect(assessAlmUnconfirmedReceiptRole({ runId: 'run', sender, unconfirmed: sibling })).toEqual([]);
    });
});

/** The receiver's start state of the producers' cells: each principal's rows and unheld permissions revoked, then granted. */
const START_STATE_STEPS = [
    'start-revoke-receiver-ps',
    'start-grant-receiver-s',
    'start-revoke-publisher-b-s',
    'start-grant-publisher-b-ps',
    'start-revoke-sender-s',
    'start-grant-sender-ps'
] as const;

type OrderedScenarioId = 'subscription-ordered-entry' | 'subscription-ordered-omission' | 'subscription-ordered-reconnect';

const ORDERED_SCENARIO_IDS: readonly OrderedScenarioId[] = [
    'subscription-ordered-entry',
    'subscription-ordered-omission',
    'subscription-ordered-reconnect'
];
type ProducerRole = 'sender' | 'publisher-b';

/** Each producer's own track: `a` names the sender's publications, `c` publisher-b's. */
const PRODUCER_TRACKS: readonly (readonly [ProducerRole, 'a' | 'c'])[] = [['sender', 'a'], ['publisher-b', 'c']];

function findOrderedScenario(
    carrier: (typeof ALM_CONFORMANCE_CARRIERS)[number],
    scenarioId: OrderedScenarioId
): AlmConformanceScenario {
    const scenario = toTopicSubscriptionScenarios(carrier).find((candidate) => candidate.scenarioId === scenarioId);
    if (scenario === undefined) {
        throw new Error(`${carrier} creates no ${scenarioId} cell.`);
    }
    return scenario;
}

function requireRoleRecipe(scenario: AlmConformanceScenario, role: ProducerRole | 'receiver' | 'sibling'): RallarBlackBoxTestRecipe {
    const recipe = toAlmConformanceRoleRecipe(scenario, role);
    if (recipe === undefined) {
        throw new Error(`${scenario.scenarioKey} has no ${role} recipe.`);
    }
    return recipe;
}

/** The steps a role runs between its connect and its stats read, named without the recipe's prefix. */
function toStepNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    const prefix = `${recipe.recipeId}-`;
    const connect = recipe.commands.findIndex(({ kind }) => kind === 'rtc.connect');
    return recipe.commands.slice(connect + 1)
        .map(({ commandId }) => (commandId ?? '').replace(prefix, ''))
        .filter((name) => name !== 'storage-counters-connected' && name !== 'stats');
}

function findStep(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find(({ commandId }) => commandId === `${recipe.recipeId}-${name}`);
    if (command === undefined) {
        throw new Error(`${recipe.recipeId} has no ${name}.`);
    }
    return command;
}

/**
 * The expected, confirmed and outside counts a publication's receipt is held to, in the order it asserts them: a
 * publish loop's attempt, or the asserts after a single publication's observe.
 */
function toPublicationCounts(recipe: RallarBlackBoxTestRecipe, name: string): readonly (RallarBlackBoxTestJsonValue | undefined)[] {
    const loop = recipe.commands.find(({ commandId }) => commandId === `${recipe.recipeId}-${name}`);
    const asserts = loop?.kind === 'loop'
        ? loop.commands
        : ['expected', 'confirmed', 'outsideAudience'].map((list) => findStep(recipe, `assert-${name}-${list}`));
    return asserts.flatMap((command) => command.kind === 'assert' && 'expected' in command ? [command.expected] : []);
}

/** A publish loop's send, or a single publication's. */
function toPublicationSend(recipe: RallarBlackBoxTestRecipe, name: string): RallarBlackBoxTestCommand | undefined {
    const loop = recipe.commands.find(({ commandId }) => commandId === `${recipe.recipeId}-${name}`);
    return loop?.kind === 'loop' ? loop.commands.find(({ kind }) => kind === 'messages.send') : findStep(recipe, `${name}-send`);
}

/** One publish loop, its confirmed cue and the cue's leaving. */
function toPublishSteps(name: string): readonly string[] {
    return [name, `cue-${name}-confirmed`, `cue-${name}-confirmed-sent`];
}

/** One ordered publication: its single send, its observe, its receipt's three counts, its confirmed cue. */
function toPublishOnceSteps(name: string): readonly string[] {
    return [
        `${name}-send`,
        `${name}-observe`,
        `assert-${name}-expected`,
        `assert-${name}-confirmed`,
        `assert-${name}-outsideAudience`,
        `cue-${name}-confirmed`,
        `cue-${name}-confirmed-sent`
    ];
}

function toPublicationSteps(state: 'received' | 'absent', track: 'a' | 'c', publications: readonly number[]): readonly string[] {
    return publications.map((publication) => `${state}-${track}-p${publication}`);
}

function toConfirmedCueSteps(publication: number): readonly string[] {
    return PRODUCER_TRACKS.map(([, track]) => `cue-${track}-p${publication}-confirmed-received`);
}

/** The cues a receiver waits for: none of them is a sibling's election cue. */
function toReceiverCueWaitNames(receiver: RallarBlackBoxTestRecipe): readonly string[] {
    return toStepNames(receiver).filter((name) => name.startsWith('cue-') && name.endsWith('-received'));
}

function toCounts(confirmations: number, outsideAudience: number): readonly number[] {
    return [confirmations + outsideAudience, confirmations, outsideAudience];
}

function findBarrieredReconnectScenario(carrier: (typeof ALM_CONFORMANCE_CARRIERS)[number]): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes({ ...toConformanceInput(carrier), cellSettle: CONFORMANCE_BARRIERED_SETTLE })
        .find(({ scenarioId }) => scenarioId === 'subscription-ordered-reconnect');
    if (scenario === undefined) {
        throw new Error(`${carrier} creates no barriered subscription-ordered-reconnect cell.`);
    }
    return scenario;
}

/** The control id the diagnostic writer's own tests use for a control a recipient sent. */
const CONTROL_ID = newALUnicastMessage({
    createdAtEpochMs: 1,
    senderId: 'peer-r',
    route: newALRoute('control', 'room-1', 'nack'),
    toPeerId: 'peer-a',
    typeId: 'chat.v1',
    resource: {}
}).id;

function toOutboundDiagnosticEvent(data: Readonly<Record<string, RallarBlackBoxTestJsonValue>>) {
    return { kind: 'diagnostic' as const, topic: 'rallar.browser.alm.outbound_diagnostics', payload: { data } };
}

/** The producer's `control-admission` event for `control`, as its runtime's own writer states a committed one. */
function toAdmittedControlEvent(control: ALMessage) {
    const events: ALOutboundRuntimeDiagnosticsEvent[] = [];
    writeALOutboundControlAdmissionDiagnostic((event) => events.push(event), {
        control,
        parsed: parseALControlMessage(control)!,
        admitted: { kind: 'committed' },
        claimRun: undefined
    });
    return toOutboundDiagnosticEvent(JSON.parse(JSON.stringify(events[0])));
}

/** Runs one wait on a page whose history holds `events` in order; the wait gets 1 ms, the history being complete. */
async function runWaitAfterEvents(
    wait: RallarBlackBoxTestCommand,
    events: readonly Parameters<ReturnType<typeof createDefaultRallarBlackBoxTestRuntime>['recordEvent']>[0][]
): Promise<boolean> {
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    for (const event of events) {
        runtime.recordEvent(event);
    }
    const recipe: RallarBlackBoxTestRecipe = {
        schemaVersion: 1,
        recipeId: 'session-removal-probe',
        commands: [{ ...wait, timeoutMs: 1 }]
    };
    return (await runtime.execute({ kind: 'recipe.run', recipe })).ok;
}

/** Runs `commands` on a page whose history already holds `events`; each wait gets 1 ms, the history being complete. */
async function runAfterEvents(
    commands: readonly RallarBlackBoxTestCommand[],
    events: readonly Parameters<ReturnType<typeof createDefaultRallarBlackBoxTestRuntime>['recordEvent']>[0][]
): Promise<boolean> {
    const runtime = createDefaultRallarBlackBoxTestRuntime();
    writeAlmCellStartEvents(runtime, commands);
    for (const event of events) {
        runtime.recordEvent(event);
    }
    const recipe: RallarBlackBoxTestRecipe = {
        schemaVersion: 1,
        recipeId: 'ordering-position-probe',
        commands: commands.map((command) => ({ ...command, timeoutMs: 1 }))
    };
    return (await runtime.execute({ kind: 'recipe.run', recipe })).ok;
}

describe('ALM ordered subscription entry conformance', () => {
    it.each(ALM_CONFORMANCE_CARRIERS)('names each producer\'s track by the cell and mints every ordered send over %s', (carrier) => {
        for (const scenarioId of ['subscription-ordered-entry', 'subscription-ordered-omission'] as const) {
            const scenario = findOrderedScenario(carrier, scenarioId);
            for (const [role, track] of PRODUCER_TRACKS) {
                const producer = requireRoleRecipe(scenario, role);
                const ordered = toStepNames(producer).filter((name) => new RegExp(`^${track}-p\\d+-send$`).test(name))
                    .map((send) => send.replace(/-send$/, ''));

                expect(ordered.length, producer.recipeId).toBeGreaterThan(0);
                for (const name of ordered) {
                    const send = toPublicationSend(producer, name);
                    expect(send, `${producer.recipeId} ${name}`).toMatchObject({ orderingKey: scenarioId, ack: 'all-logical-recipients' });
                    expect(send, `${producer.recipeId} ${name}`).not.toHaveProperty('seq');
                }
                // The readiness probe rides no track, so it moves no recipient's position.
                expect(toPublicationSend(producer, 'probe-ready'), producer.recipeId).not.toHaveProperty('orderingKey');
            }
        }
    });

    it('refuses an ordered publication to the publish loop by its type', () => {
        // A publish loop's attempts each send a new copy, so its publication rides no track.
        expectTypeOf<Parameters<typeof toPublishUntilConfirmedCommands>[0]['orderingKey']>().toEqualTypeOf<undefined>();
    });

    // A retried ordered publication mints a sequence of its own and leaves its abandoned attempt to a timer's repair.
    it.each(ALM_CONFORMANCE_CARRIERS)('publishes each ordered publication once, in no retrying loop, and observes that one send over %s', (carrier) => {
        for (const scenarioId of ORDERED_SCENARIO_IDS) {
            for (const [role, track] of PRODUCER_TRACKS) {
                const producer = requireRoleRecipe(findOrderedScenario(carrier, scenarioId), role);
                const publications = toStepNames(producer).filter((name) => new RegExp(`^${track}-p\\d+-send$`).test(name));
                const loopSends = toNestedCommands(producer.commands.filter(({ kind }) => kind === 'loop'))
                    .filter((command) => command.kind === 'messages.send' && 'orderingKey' in command);

                expect(publications.length, `${scenarioId} ${role}`).toBeGreaterThan(0);
                expect(loopSends, `${scenarioId} ${role}`).toEqual([]);
                for (const name of publications.map((send) => send.replace(/-send$/, ''))) {
                    const send = findStep(producer, `${name}-send`);
                    const observe = findStep(producer, `${name}-observe`);
                    expect(observe).toMatchObject({
                        kind: 'messages.observe',
                        handleId: send.commandId,
                        state: ['acknowledged'],
                        timeoutMs: SUBSCRIPTION_PHASE_MS
                    });
                    expect(['expected', 'confirmed', 'outsideAudience'].map((list) => findStep(producer, `assert-${name}-${list}`)))
                        .toMatchObject(['expected', 'confirmed', 'outsideAudience'].map((list) => ({
                            kind: 'assert',
                            source: `resultCache.${observe.commandId}.value.${list}RecipientPeerIds`,
                            operator: 'length'
                        })));
                }
            }
        }
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'gives each ordered publication\'s one send the durable-lane admission window while the probe and cue sends keep one command\'s over %s',
        (carrier) => {
            for (const scenarioId of ORDERED_SCENARIO_IDS) {
                for (const [role, track] of PRODUCER_TRACKS) {
                    const producer = requireRoleRecipe(findOrderedScenario(carrier, scenarioId), role);
                    const sends = toNestedCommands(producer.commands).filter(({ kind }) => kind === 'messages.send');
                    const isPublication = ({ commandId }: RallarBlackBoxTestCommand): boolean =>
                        new RegExp(`^${producer.recipeId}-${track}-p\\d+-send$`).test(commandId ?? '');
                    const publications = sends.filter(isPublication);
                    const others = sends.filter((send) => !isPublication(send));
                    const loopSends = toNestedCommands(producer.commands.filter(({ kind }) => kind === 'loop'))
                        .filter(({ kind }) => kind === 'messages.send');
                    const cueSends = others.filter(({ commandId }) => commandId?.startsWith(`${producer.recipeId}-cue-`));

                    expect(publications.length, `${scenarioId} ${role}`).toBeGreaterThan(0);
                    expect(cueSends.length, `${scenarioId} ${role}`).toBeGreaterThan(0);
                    expect(loopSends.length, `${scenarioId} ${role}`).toBeGreaterThan(0);
                    // 15 000 ms is the pinned slow-path measurement, not a number derived from another budget: a
                    // publication's one send waits as long as a probe attempt's observe, on the same durable lane.
                    expect(publications.map(({ timeoutMs }) => timeoutMs), `${scenarioId} ${role}`)
                        .toEqual(publications.map(() => 15_000));
                    // A probe's attempt is retried and a cue is not a publication: each keeps one command's 5 000 ms.
                    expect(others.map(({ timeoutMs }) => timeoutMs), `${scenarioId} ${role}`)
                        .toEqual(others.map(() => 5_000));
                }
            }
        }
    );

    // Run 46182623552 (82.5 ms/op): `a-p5` of the reconnect cell expired at the 30 s default lifetime with the
    // receiver's ACK on the sender's page, unadmitted: the observe, not the lifetime, must end a slow copy's wait.
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'gives each ordered publication a lifetime that outlasts its send\'s window and its observe\'s, while the probe and cue sends keep the default over %s',
        (carrier) => {
            for (const scenarioId of ORDERED_SCENARIO_IDS) {
                for (const [role, track] of PRODUCER_TRACKS) {
                    const producer = requireRoleRecipe(findOrderedScenario(carrier, scenarioId), role);
                    const sends = toNestedCommands(producer.commands).filter((command) => command.kind === 'messages.send');
                    const isPublication = ({ commandId }: RallarBlackBoxTestCommand): boolean =>
                        new RegExp(`^${producer.recipeId}-${track}-p\\d+-send$`).test(commandId ?? '');
                    const publications = sends.filter(isPublication);
                    const others = sends.filter((send) => !isPublication(send));

                    expect(publications.length, `${scenarioId} ${role}`).toBeGreaterThan(0);
                    expect(publications.map((send) => 'ttlMs' in send ? send.ttlMs : undefined))
                        .toEqual(publications.map(() => 15_000 + SUBSCRIPTION_PHASE_MS));
                    expect(others.map((send) => 'ttlMs' in send ? send.ttlMs : undefined))
                        .toEqual(others.map(() => 30_000));
                }
            }
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'the readiness probe observes each attempt for the durable-lane admission window and starts attempts for one phase over %s',
        (carrier) => {
            for (const scenarioId of ORDERED_SCENARIO_IDS) {
                const producer = requireRoleRecipe(findOrderedScenario(carrier, scenarioId), 'sender');
                const probe = findStep(producer, 'probe-ready');
                const attempt = probe.kind === 'loop' ? probe.commands : [];

                // 15 000 ms is the pinned slow-path measurement, not a number derived from another budget.
                expect(attempt.find(({ kind }) => kind === 'messages.observe'), scenarioId)
                    .toMatchObject({ state: ['acknowledged'], timeoutMs: 15_000 });
                // Attempts start for one phase; the deadline adds one attempt's budget, its send's 5 000 ms and its
                // observe's window, so the last attempt started inside the phase observes its whole window.
                expect(probe, scenarioId).toMatchObject({
                    durationMs: SUBSCRIPTION_PHASE_MS,
                    timeoutMs: SUBSCRIPTION_PHASE_MS + 5_000 + 15_000
                });
            }
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'subscribes the sibling over %s once the receiver relays both producers\' p2, then publishes p3',
        (carrier) => {
            const scenario = findOrderedScenario(carrier, 'subscription-ordered-entry');
            const sibling = requireRoleRecipe(scenario, 'sibling');
            const positions = carrier === 'ws'
                ? ['entered-a-p3', 'entered-c-p3']
                : ['witnessed-a-p1', 'witnessed-a-p2', 'witnessed-c-p1', 'witnessed-c-p2'];

            for (const [role, track] of PRODUCER_TRACKS) {
                expect(toStepNames(requireRoleRecipe(scenario, role)), role).toEqual([
                    'cue-listen',
                    'cue-listen-sent',
                    ...toPublishSteps('probe-ready'),
                    ...toPublishOnceSteps(`${track}-p1`),
                    ...toPublishOnceSteps(`${track}-p2`),
                    // p3, past the shipped burst of the ordered track rate, follows a refill of the track's bucket.
                    'ordered-track-refill-p3',
                    'cue-entered-applied-by-receiver-received',
                    ...toPublishOnceSteps(`${track}-p3`),
                    'no-gap-nack',
                    'no-repair-control'
                ]);
            }
            // Publisher-b may publish both before the sibling listens, so the receiver, listening first, relays them.
            expect(toStepNames(sibling)).toEqual([
                'cue-listen',
                'cue-listen-sent',
                'cue-published-2-received',
                'subscribe-sibling',
                'cue-entered',
                'cue-entered-sent',
                ...toPublicationSteps('received', 'a', [3]),
                ...toPublicationSteps('received', 'c', [3]),
                ...positions,
                ...toPublicationSteps('absent', 'a', [1, 2]),
                ...toPublicationSteps('absent', 'c', [1, 2]),
                ...toConfirmedCueSteps(3),
                'unsubscribe-sibling',
                'assert-unsubscribe-sibling-lapsed'
            ]);
            expect(toStepNames(requireRoleRecipe(scenario, 'receiver'))).toEqual([
                'cue-listen',
                'cue-listen-sent',
                ...START_STATE_STEPS,
                'subscribe-receiver',
                ...toPublicationSteps('received', 'a', [1, 2]),
                ...toPublicationSteps('received', 'c', [1, 2]),
                ...toConfirmedCueSteps(2),
                'cue-published-2',
                'cue-published-2-sent',
                'cue-entered-received',
                'entered-head-read',
                'entered-head-applied',
                'cue-entered-applied-by-receiver',
                'cue-entered-applied-by-receiver-sent',
                ...toPublicationSteps('received', 'a', [3]),
                ...toPublicationSteps('received', 'c', [3]),
                ...toConfirmedCueSteps(3),
                'unsubscribe-receiver',
                'assert-unsubscribe-receiver-lapsed'
            ]);
        }
    );

    it.each(
        [
            { carrier: 'ws', unelected: 0, frozenOut: 0 },
            { carrier: 'rtc', unelected: 1, frozenOut: 2 },
            { carrier: 'rtc-with-ws-fallback', unelected: 1, frozenOut: 2 }
        ] as const
    )(
        'counts the unelected sibling and other producer outside the first two publications over $carrier, the other producer alone after',
        ({ carrier, unelected, frozenOut }) => {
            const scenario = findOrderedScenario(carrier, 'subscription-ordered-entry');
            for (const [role, track] of PRODUCER_TRACKS) {
                const producer = requireRoleRecipe(scenario, role);

                expect(toPublicationCounts(producer, 'probe-ready'), role).toEqual(toCounts(1, frozenOut));
                expect(toPublicationCounts(producer, `${track}-p1`), role).toEqual(toCounts(1, frozenOut));
                expect(toPublicationCounts(producer, `${track}-p2`), role).toEqual(toCounts(1, frozenOut));
                expect(toPublicationCounts(producer, `${track}-p3`), role).toEqual(toCounts(2, unelected));
            }
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('omits the sibling\'s revoked stretch over %s and re-admits it under a new election', (carrier) => {
        const scenario = findOrderedScenario(carrier, 'subscription-ordered-omission');
        const receiver = requireRoleRecipe(scenario, 'receiver');

        for (const [role, track] of PRODUCER_TRACKS) {
            expect(toStepNames(requireRoleRecipe(scenario, role)), role).toEqual([
                'cue-listen',
                'cue-listen-sent',
                ...toPublishSteps('probe-ready'),
                ...toPublishOnceSteps(`${track}-p1`),
                ...toPublishOnceSteps(`${track}-p2`),
                // Each of p3 to p5, past the shipped burst of the ordered track rate, follows a refill of the track's
                // bucket.
                'ordered-track-refill-p3',
                'cue-revoked-received',
                'revoke-head-read',
                'revoke-head-applied',
                ...toPublishOnceSteps(`${track}-p3`),
                'ordered-track-refill-p4',
                ...toPublishOnceSteps(`${track}-p4`),
                'ordered-track-refill-p5',
                'cue-resubscribed-applied-by-receiver-received',
                // The producer applies the head carrying the re-grant before p5, as it applied the revoke's before p3.
                'regrant-head-read',
                'regrant-head-applied',
                ...toPublishOnceSteps(`${track}-p5`),
                'no-gap-nack',
                'no-repair-control'
            ]);
        }
        expect(toStepNames(receiver)).toEqual([
            'cue-listen',
            'cue-listen-sent',
            ...START_STATE_STEPS,
            'subscribe-receiver',
            ...toPublicationSteps('received', 'a', [1, 2]),
            ...toPublicationSteps('received', 'c', [1, 2]),
            ...toConfirmedCueSteps(2),
            'revoke-sender-s',
            'revoke-head-read',
            'revoke-head-applied',
            'cue-revoked',
            'cue-revoked-sent',
            ...toPublicationSteps('received', 'a', [3, 4]),
            ...toPublicationSteps('received', 'c', [3, 4]),
            ...toConfirmedCueSteps(4),
            'grant-sender-s',
            'cue-regranted',
            'cue-regranted-sent',
            'cue-resubscribed-received',
            'resubscribed-head-read',
            'resubscribed-head-applied',
            'cue-resubscribed-applied-by-receiver',
            'cue-resubscribed-applied-by-receiver-sent',
            ...toPublicationSteps('received', 'a', [5]),
            ...toPublicationSteps('received', 'c', [5]),
            ...toConfirmedCueSteps(5),
            'unsubscribe-receiver',
            'assert-unsubscribe-receiver-lapsed'
        ]);
        expect(toStepNames(requireRoleRecipe(scenario, 'sibling'))).toEqual([
            'cue-listen',
            'cue-listen-sent',
            'subscribe-sibling',
            ...toPublicationSteps('received', 'a', [1, 2]),
            ...toPublicationSteps('received', 'c', [1, 2]),
            'cue-regranted-received',
            'unsubscribe-sibling',
            'assert-unsubscribe-sibling-lapsed-or-refused',
            'subscribe-sibling-regranted',
            'cue-resubscribed',
            'cue-resubscribed-sent',
            ...toPublicationSteps('received', 'a', [5]),
            ...toPublicationSteps('received', 'c', [5]),
            'omitted-a-p5',
            'omitted-c-p5',
            ...toPublicationSteps('absent', 'a', [3, 4]),
            ...toPublicationSteps('absent', 'c', [3, 4]),
            ...toConfirmedCueSteps(5),
            'unsubscribe-sibling-regranted',
            'assert-unsubscribe-sibling-regranted-lapsed'
        ]);
        // D492: the revoke takes the sender principal's `subscribe` alone, and the re-grant gives exactly it back.
        expect(toGrantRequests(receiver.commands).map(({ operation, topicId, permissions }) => ({ operation, topicId, permissions })).slice(6))
            .toEqual([
                { operation: 'revoke', topicId: GRANTED_TOPIC_ID, permissions: { publish: false, subscribe: true } },
                { operation: 'grant', topicId: GRANTED_TOPIC_ID, permissions: { publish: false, subscribe: true } }
            ]);
        expect(toStepNames(receiver)).not.toContain('revoke-delta-margin');
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('accepts the omission sibling\'s first release as lapsed or refused over %s', (carrier) => {
        const sibling = requireRoleRecipe(findOrderedScenario(carrier, 'subscription-ordered-omission'), 'sibling');
        const release = findStep(sibling, 'unsubscribe-sibling');
        const fact = sibling.commands[sibling.commands.indexOf(release) + 1]!;
        const accepts = (status: string | undefined): boolean =>
            fact.kind === 'assert' && 'expected' in fact &&
            fact.source === `resultCache.${release.commandId}.value.status` &&
            isAssertOperatorSatisfied(
                status === undefined ? { exists: false } : { exists: true, value: status },
                fact.operator,
                fact.expected
            );

        expect(['lapsed', 'refused'].map(accepts)).toEqual([true, true]);
        expect([undefined, 'released', 'active', 'pending', 'lapsed-refused'].map(accepts))
            .toEqual([false, false, false, false, false]);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'each producer applies the head carrying the re-grant after the receiver\'s cue and before it publishes p5 over %s',
        (carrier) => {
            const scenario = findOrderedScenario(carrier, 'subscription-ordered-omission');
            for (const [role, track] of PRODUCER_TRACKS) {
                const names = toStepNames(requireRoleRecipe(scenario, role));
                const cue = names.indexOf('cue-resubscribed-applied-by-receiver-received');
                const read = names.indexOf('regrant-head-read');
                const applied = names.indexOf('regrant-head-applied');

                expect([cue, read, applied].every((index) => index >= 0), role).toBe(true);
                expect(cue < read && read < applied && applied < names.indexOf(`${track}-p5-send`), role).toBe(true);
            }
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'subscription-ordered-omission: every page the revoke must reach waits for its applied revision after its cue or its own write instead of a fixed pause over %s',
        (carrier) => {
            const scenario = findOrderedScenario(carrier, 'subscription-ordered-omission');
            const pagesAfterRevoke = [
                { role: 'receiver', after: 'revoke-sender-s' },
                { role: 'sender', after: 'cue-revoked-received' },
                { role: 'publisher-b', after: 'cue-revoked-received' }
            ] as const;

            for (const { role, after } of pagesAfterRevoke) {
                const recipe = requireRoleRecipe(scenario, role);
                const names = toStepNames(recipe);
                const head = `{resultCache.${recipe.recipeId}-revoke-head-read.value.body.causalRevision`;

                expect(names.indexOf(after), `${carrier} ${role}`).toBeGreaterThan(-1);
                expect(names.slice(names.indexOf(after) + 1, names.indexOf(after) + 3), `${carrier} ${role}`)
                    .toEqual(['revoke-head-read', 'revoke-head-applied']);
                expect(findStep(recipe, 'revoke-head-read'), `${carrier} ${role}`).toMatchObject({
                    kind: 'http.request',
                    request: { method: 'GET' },
                    timeoutMs: 5_000
                });
                expect(findStep(recipe, 'revoke-head-applied'), `${carrier} ${role}`).toMatchObject({
                    kind: 'wait',
                    match: {
                        topic: 'rallar.browser.group_state.applied',
                        payloadFields: { 'data.change': 'held', 'data.groupRef.groupId': 'room-alm' },
                        payloadMinimums: {
                            'data.groupRevision': `${head}.groupRevision}`,
                            'data.presenceRevision': `${head}.presenceRevision}`
                        },
                        sinceCommandIdPrefix: `${recipe.recipeId}-`
                    },
                    timeoutMs: 30_000
                });
                expect(findStep(recipe, 'revoke-head-applied'), `${carrier} ${role}`).not.toHaveProperty('absent');
            }
            expect(toStepNames(requireRoleRecipe(scenario, 'sibling'))).not.toContain('revoke-head-read');
        }
    );

    // The receiver, which a copy must find current, has no write after a sibling's election: the sibling's cue is its
    // ordering point, and the producers publish only once the receiver says it applied the head it read after it.
    it.each(ALM_CONFORMANCE_CARRIERS)(
        'a sibling\'s election reaches the producers\' first publication after it through the receiver\'s applied head, with no pause, over %s',
        (carrier) => {
            const cells = [
                { scenarioId: 'subscription-ordered-entry', elected: 'entered', next: 'p3' },
                { scenarioId: 'subscription-ordered-omission', elected: 'resubscribed', next: 'p5' },
                { scenarioId: 'subscription-ordered-reconnect', elected: 'reentered', next: 'probe-reentered' }
            ] as const;
            for (const { scenarioId, elected, next } of cells) {
                const scenario = findOrderedScenario(carrier, scenarioId);
                const receiver = requireRoleRecipe(scenario, 'receiver');
                const names = toStepNames(receiver);
                const heard = names.indexOf(`cue-${elected}-received`);
                const head = `{resultCache.${receiver.recipeId}-${elected}-head-read.value.body.causalRevision`;
                // A reopened socket re-asserts the sibling's presence, which re-plans the room's layout: the receiver
                // waits until the room settled on it, and each producer applies a head read after that.
                const reasserted = scenarioId === 'subscription-ordered-reconnect';
                const settled = reasserted ? [`${elected}-formation-poll`] : [];

                expect(heard, `${carrier} ${scenarioId}`).toBeGreaterThan(-1);
                expect(names.slice(heard + 1, heard + 5 + settled.length), `${carrier} ${scenarioId}`).toEqual([
                    ...settled,
                    `${elected}-head-read`,
                    `${elected}-head-applied`,
                    `cue-${elected}-applied-by-receiver`,
                    `cue-${elected}-applied-by-receiver-sent`
                ]);
                if (reasserted) {
                    // The settle's own formation poll, under the cue's name, outside the settle.
                    const { metadata: _settle, ...settlePoll } = findStep(
                        requireRoleRecipe(findBarrieredReconnectScenario(carrier), 'receiver'),
                        'formation-poll'
                    );
                    const renamed = JSON.stringify(settlePoll)
                        .replaceAll(`${receiver.recipeId}-formation-poll`, `${receiver.recipeId}-${elected}-formation-poll`);
                    expect(findStep(receiver, `${elected}-formation-poll`), `${carrier} ${scenarioId}`).toEqual(JSON.parse(renamed));
                }
                expect(findStep(receiver, `${elected}-head-applied`), `${carrier} ${scenarioId}`).toMatchObject({
                    kind: 'wait',
                    match: {
                        topic: 'rallar.browser.group_state.applied',
                        payloadMinimums: {
                            'data.groupRevision': `${head}.groupRevision}`,
                            'data.presenceRevision': `${head}.presenceRevision}`
                        },
                        sinceCommandIdPrefix: `${receiver.recipeId}-`
                    }
                });
                for (const [role, track] of PRODUCER_TRACKS) {
                    const producerNames = toStepNames(requireRoleRecipe(scenario, role));
                    const first = next.startsWith('probe') ? next : `${track}-${next}`;
                    const before = producerNames.indexOf((first.startsWith('probe') ? toPublishSteps(first) : toPublishOnceSteps(first))[0]!);
                    // After a re-asserted presence the re-entered sibling also applies the settled layout and cues it.
                    // An omission producer applies the head that carries the re-grant before p5.
                    const regranted = scenarioId === 'subscription-ordered-omission'
                        ? ['regrant-head-read', 'regrant-head-applied']
                        : [];
                    const applied = reasserted
                        ? [`cue-${elected}-applied-by-sibling-received`, `${elected}-head-read`, `${elected}-head-applied`]
                        : regranted;
                    expect(producerNames.slice(before - 1 - applied.length, before), `${carrier} ${scenarioId} ${role}`)
                        .toEqual([`cue-${elected}-applied-by-receiver-received`, ...applied]);
                    expect(producerNames, `${carrier} ${scenarioId} ${role}`).not.toContain(`cue-${elected}-received`);
                }
                const siblingNames = scenarioId === 'subscription-ordered-reconnect'
                    ? toContinuationStepNames(findBarrieredReconnectScenario(carrier))
                    : toStepNames(requireRoleRecipe(scenario, 'sibling'));
                expect(siblingNames.filter((name) => name.endsWith('-delta-margin')), `${carrier} ${scenarioId}`).toEqual([]);
            }
        }
    );

    it.each(
        [
            { carrier: 'ws', unelected: 0 },
            { carrier: 'rtc', unelected: 1 },
            { carrier: 'rtc-with-ws-fallback', unelected: 1 }
        ] as const
    )('counts the revoked sibling in no audience over $carrier, and publisher-b, which keeps subscribe, outside the sender\'s', ({ carrier, unelected }) => {
        const scenario = findOrderedScenario(carrier, 'subscription-ordered-omission');
        for (const [role, track] of PRODUCER_TRACKS) {
            const producer = requireRoleRecipe(scenario, role);
            const revokedOutside = role === 'sender' ? unelected : 0;

            expect(toPublicationCounts(producer, 'probe-ready'), role).toEqual(toCounts(2, unelected));
            for (const publication of [1, 2, 5]) {
                expect(toPublicationCounts(producer, `${track}-p${publication}`), `${role} p${publication}`).toEqual(toCounts(2, unelected));
            }
            for (const publication of [3, 4]) {
                expect(toPublicationCounts(producer, `${track}-p${publication}`), `${role} p${publication}`).toEqual(toCounts(1, revokedOutside));
            }
        }
    });

    it('waits on the ordering-position event of each producer\'s track, read from the sibling\'s own arrival', () => {
        const entered = findStep(requireRoleRecipe(findOrderedScenario('ws', 'subscription-ordered-entry'), 'sibling'), 'entered-a-p3');
        const omitted = findStep(requireRoleRecipe(findOrderedScenario('rtc', 'subscription-ordered-omission'), 'sibling'), 'omitted-c-p5');
        const witnessed = findStep(requireRoleRecipe(findOrderedScenario('rtc', 'subscription-ordered-entry'), 'sibling'), 'witnessed-c-p2');

        expect(entered).toMatchObject({
            kind: 'wait',
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.inbound_diagnostics',
                payloadPath: 'data',
                contains: '"trackKey":"subscription-ordered-entry:' +
                    '{resultCache.alm-ws-subscription-ordered-entry-sibling-received-a-p3.value.event.payload.senderId}:',
                payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'entered', 'data.priorSeq': 0 }
            }
        });
        expect(entered).not.toHaveProperty('absent');
        expect(omitted).toMatchObject({
            match: {
                contains: '"trackKey":"subscription-ordered-omission:' +
                    '{resultCache.alm-rtc-subscription-ordered-omission-sibling-received-c-p5.value.event.payload.senderId}:',
                payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'omitted', 'data.priorSeq': 2 }
            }
        });
        expect(witnessed).toMatchObject({
            match: { payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'witnessed', 'data.priorSeq': 1 } }
        });
    });

    it('matches the emitted entry of the arrival\'s own track and nothing of the other producer\'s', async () => {
        const sibling = requireRoleRecipe(findOrderedScenario('ws', 'subscription-ordered-entry'), 'sibling');
        const steps = [findStep(sibling, 'received-a-p3'), findStep(sibling, 'entered-a-p3')];
        const arrival = {
            kind: 'message' as const,
            topic: 'rallar.browser.messages.ws.message',
            connection: 'receiver',
            payload: {
                senderId: 'peer-a',
                data: { payload: { marker: 'subscription-ordered-entry', carrier: 'ws', publication: 'a-p3' } }
            }
        };
        // The inbound admission's event, in its emitted key order.
        const toPosition = (trackKey: string, status: string) => ({
            kind: 'diagnostic' as const,
            topic: 'rallar.browser.alm.inbound_diagnostics',
            payload: {
                data: { kind: 'ordering-position', workerId: 'w', trackKey, seq: 3, priorSeq: 0, status, carrier: 'ws', traceId: 't', corrId: 'c' }
            }
        });

        expect(await runAfterEvents(steps, [arrival, toPosition('subscription-ordered-entry:peer-a:0', 'entered')])).toBe(true);
        expect(await runAfterEvents(steps, [arrival, toPosition('subscription-ordered-entry:peer-c:0', 'entered')])).toBe(false);
        expect(await runAfterEvents(steps, [arrival, toPosition('subscription-ordered-entry:peer-a:0', 'omitted')])).toBe(false);
    });

    it('listens one window for a late copy of any absent publication, the later absences reading the history alone', () => {
        const sibling = requireRoleRecipe(findOrderedScenario('ws', 'subscription-ordered-omission'), 'sibling');
        const absences = toStepNames(sibling).filter((name) => name.startsWith('absent-')).map((name) => findStep(sibling, name));

        expect(absences.map((wait) => wait.kind === 'wait' ? [wait.absent, wait.timeoutMs] : [])).toEqual([
            [true, 5_000],
            [true, 0],
            [true, 0],
            [true, 0]
        ]);
    });

    it('the no-repair-request wait matches an admitted gap NACK on the track or an admitted repair control, and nothing a timer sends', async () => {
        const scenario = findOrderedScenario('rtc', 'subscription-ordered-omission');
        const producer = requireRoleRecipe(scenario, 'sender');
        const waits = [findStep(producer, 'no-gap-nack'), findStep(producer, 'no-repair-control')];
        const nack = (reason: 'gap' | 'not-subscribed', orderingKey: string | undefined) =>
            toAdmittedControlEvent(newALNackControlMessage(
                CONTROL_ID,
                toTestALNackPayload({
                    msgId: 'sent-3',
                    fromPeerId: 'peer-r',
                    toPeerId: 'peer-a',
                    reason,
                    ...(orderingKey === undefined ? {} : { orderingKey, expectedSeq: 2, missingRanges: [{ from: 2, to: 2 }] })
                })
            ));
        const repair = toAdmittedControlEvent(newALRepairControlMessage(CONTROL_ID, {
            msgId: 'sent-3',
            fromPeerId: 'peer-r',
            toPeerId: 'peer-a',
            reason: 'missing-seq',
            observedAtEpochMs: 1,
            orderingKey: 'subscription-ordered-omission:peer-a:0',
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber: 1
        }));
        // A timer retransmission's commit as the rtc run 45068154152 stated it, under this cell's type.
        const timerRepair = toOutboundDiagnosticEvent({
            kind: 'commit-phases',
            lane: 'volatile',
            senderId: 'session-erQI2w2Prw7hwhgrKzguJ-qb',
            msgId: 'c2e1a3ce-2df8-4aeb-8460-b1e4116c02ee',
            typeId: 'alm.conformance.rtc.subscription-ordered-omission',
            origin: 'repair',
            readDurationMs: 2,
            readOperationCount: 9,
            commitDurationMs: 1,
            commitOutcome: 'committed',
            traceId: '1cb912c7-5f27-496a-aece-5d1fe837ce9a',
            corrId: 'c2e1a3ce-2df8-4aeb-8460-b1e4116c02ee'
        });

        expect(waits).toMatchObject([
            {
                absent: true,
                match: { contains: '"nackReason":"gap","nackOrderingKey":"subscription-ordered-omission:' }
            },
            {
                absent: true,
                match: { payloadFields: { 'data.kind': 'control-admission', 'data.typeId': 'al.control.repair.v3' } }
            }
        ]);
        expect(await runAfterEvents(waits, [nack('gap', 'subscription-ordered-omission:peer-a:0')])).toBe(false);
        expect(await runAfterEvents(waits, [repair])).toBe(false);
        expect(await runAfterEvents(waits, [timerRepair])).toBe(true);
        expect(await runAfterEvents(waits, [nack('gap', 'subscription-ordered-entry:peer-a:0')])).toBe(true);
        expect(await runAfterEvents(waits, [nack('not-subscribed', undefined)])).toBe(true);
    });

    it.each(ORDERED_SCENARIO_IDS)(
        'asserts in %s that no gap NACK about the cell\'s tracks and no repair control reached either producer, listening one window',
        (cell) => {
            for (const carrier of ALM_CONFORMANCE_CARRIERS) {
                for (const [role] of PRODUCER_TRACKS) {
                    const producer = requireRoleRecipe(findOrderedScenario(carrier, cell), role);
                    expect(toStepNames(producer).slice(-2), `${carrier} ${role}`).toEqual(['no-gap-nack', 'no-repair-control']);
                    expect([findStep(producer, 'no-gap-nack'), findStep(producer, 'no-repair-control')], `${carrier} ${role}`)
                        .toMatchObject([
                            {
                                kind: 'wait',
                                absent: true,
                                timeoutMs: 5_000,
                                match: {
                                    kind: 'diagnostic',
                                    topic: 'rallar.browser.alm.outbound_diagnostics',
                                    contains: `"nackReason":"gap","nackOrderingKey":"${cell}:`
                                }
                            },
                            {
                                kind: 'wait',
                                absent: true,
                                timeoutMs: 0,
                                match: {
                                    kind: 'diagnostic',
                                    topic: 'rallar.browser.alm.outbound_diagnostics',
                                    payloadFields: { 'data.kind': 'control-admission', 'data.typeId': 'al.control.repair.v3' }
                                }
                            }
                        ]);
                }
            }
        }
    );
});

/** The continuation's steps up to its stats read, named without its role's prefix, which its recipe id extends. */
function toContinuationStepNames(scenario: AlmConformanceScenario): readonly string[] {
    const recipe = scenario.continuation?.recipe;
    const prefix = `${recipe?.recipeId.replace(/-continuation$/, '')}-`;
    return (recipe?.commands ?? [])
        .map(({ commandId }) => (commandId ?? '').replace(prefix, ''))
        .filter((name) => name !== 'continuation-stats');
}

describe('ALM ordered subscription reconnect conformance', () => {
    it('holds back no continuation in any other topic subscription cell', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const continued = toTopicSubscriptionScenarios(carrier).filter(({ continuation }) => continuation !== undefined);
            expect(continued.map(({ scenarioId }) => scenarioId), carrier).toEqual(['subscription-ordered-reconnect']);
        }
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'continues the closed sibling over %s once the receiver heard both producers\' p4, on the sibling\'s own agent',
        (carrier) => {
            const scenario = findOrderedScenario(carrier, 'subscription-ordered-reconnect');
            const prefix = `alm-${carrier}-subscription-ordered-reconnect`;
            const receiver = requireRoleRecipe(scenario, 'receiver');
            const gate = `${prefix}-receiver-cue-c-p4-confirmed-received`;

            expect(scenario.continuation?.role).toBe('sibling');
            expect(scenario.continuation?.gate).toEqual({ role: 'receiver', commandId: gate });
            expect(scenario.continuation?.recipe.recipeId).toBe(`${prefix}-sibling-continuation`);
            expect(receiver.commands.map(({ commandId }) => commandId)).toContain(gate);
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, scenario.continuation!.recipe)).toMatchObject({ ok: true });
            // The continuation runs on the sibling's open page, so its ids stay apart from the first recipe's.
            const continuation = toNestedCommands(scenario.continuation!.recipe.commands);
            const firstIds = new Set(toNestedCommands(requireRoleRecipe(scenario, 'sibling').commands).map(({ commandId }) => commandId));
            expect(continuation.filter(({ commandId }) => firstIds.has(commandId))).toEqual([]);
            expect(continuation.map(({ kind }) => kind)).not.toContain('rtc.connect');
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('drops the sibling after p2 and re-enters it for p5 over %s', (carrier) => {
        const scenario = findOrderedScenario(carrier, 'subscription-ordered-reconnect');

        for (const [role, track] of PRODUCER_TRACKS) {
            expect(toStepNames(requireRoleRecipe(scenario, role)), role).toEqual([
                'cue-listen',
                'cue-listen-sent',
                ...toPublishSteps('probe-ready'),
                ...toPublishOnceSteps(`${track}-p1`),
                ...toPublishOnceSteps(`${track}-p2`),
                // Each of p3 to p5, past the shipped burst of the ordered track rate, follows a refill of the track's
                // bucket.
                'ordered-track-refill-p3',
                'cue-leaving-received',
                'sibling-session-gone',
                'sibling-left',
                ...toPublishSteps('probe-receiver-alone'),
                ...toPublishOnceSteps(`${track}-p3`),
                'ordered-track-refill-p4',
                ...toPublishOnceSteps(`${track}-p4`),
                'ordered-track-refill-p5',
                'cue-reentered-applied-by-receiver-received',
                'cue-reentered-applied-by-sibling-received',
                'reentered-head-read',
                'reentered-head-applied',
                ...toPublishSteps('probe-reentered'),
                ...toPublishOnceSteps(`${track}-p5`),
                'no-gap-nack',
                'no-repair-control'
            ]);
        }
        expect(toStepNames(requireRoleRecipe(scenario, 'receiver'))).toEqual([
            'cue-listen',
            'cue-listen-sent',
            ...START_STATE_STEPS,
            'subscribe-receiver',
            ...toPublicationSteps('received', 'a', [1, 2]),
            ...toPublicationSteps('received', 'c', [1, 2]),
            ...toConfirmedCueSteps(2),
            ...toPublicationSteps('received', 'a', [3, 4]),
            ...toPublicationSteps('received', 'c', [3, 4]),
            ...toConfirmedCueSteps(4),
            'cue-reentered-received',
            'reentered-formation-poll',
            'reentered-head-read',
            'reentered-head-applied',
            'cue-reentered-applied-by-receiver',
            'cue-reentered-applied-by-receiver-sent',
            ...toPublicationSteps('received', 'a', [5]),
            ...toPublicationSteps('received', 'c', [5]),
            ...toConfirmedCueSteps(5),
            'unsubscribe-receiver',
            'assert-unsubscribe-receiver-lapsed'
        ]);
        expect(toStepNames(requireRoleRecipe(scenario, 'sibling'))).toEqual([
            'cue-listen',
            'cue-listen-sent',
            'subscribe-sibling',
            'tokens-before-drop',
            ...toPublicationSteps('received', 'a', [1, 2]),
            ...toPublicationSteps('received', 'c', [1, 2]),
            ...toConfirmedCueSteps(2),
            'cue-leaving',
            'cue-leaving-acknowledged',
            'product-socket-close'
        ]);
        expect(toContinuationStepNames(scenario)).toEqual([
            'product-socket-reopen',
            'reasserted',
            'tokens-reconnected',
            'rows-reconnected',
            'presence-reasserted',
            'cue-reentered',
            'cue-reentered-sent',
            'cue-reentered-applied-by-receiver-received',
            'reentered-head-read',
            'reentered-head-applied',
            'cue-reentered-applied-by-sibling',
            'cue-reentered-applied-by-sibling-sent',
            ...toPublicationSteps('received', 'a', [5]),
            ...toPublicationSteps('received', 'c', [5]),
            'omitted-a-p5',
            'omitted-c-p5',
            ...toPublicationSteps('absent', 'a', [3, 4]),
            ...toPublicationSteps('absent', 'c', [3, 4]),
            ...toConfirmedCueSteps(5),
            'unsubscribe-sibling',
            'assert-unsubscribe-sibling-lapsed'
        ]);
    });

    it('each producer\'s alone-probe follows its own observation that the sibling\'s session left the room', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = findBarrieredReconnectScenario(carrier);
            for (const [role, track] of PRODUCER_TRACKS) {
                const producer = requireRoleRecipe(scenario, role);
                const armed = `${producer.recipeId}-armed`;
                const commandIds = producer.commands.map(({ commandId }) => commandId);
                const left = findStep(producer, 'sibling-left');

                const lastPublication = `${producer.recipeId}-${track}-p2-send`;
                const alone = `${producer.recipeId}-probe-receiver-alone`;

                expect(commandIds.indexOf(armed), `${carrier} ${role}`).toBeGreaterThan(-1);
                expect(commandIds.indexOf(lastPublication), `${carrier} ${role} ${lastPublication}`).toBeGreaterThan(-1);
                expect(commandIds.indexOf(alone), `${carrier} ${role} ${alone}`).toBeGreaterThan(-1);
                expect(commandIds.indexOf(left.commandId), `${carrier} ${role}`).toBeGreaterThan(commandIds.indexOf(armed));
                expect(commandIds.indexOf(left.commandId), `${carrier} ${role}`)
                    .toBeGreaterThan(commandIds.indexOf(lastPublication));
                expect(commandIds.indexOf(alone), `${carrier} ${role}`).toBeGreaterThan(commandIds.indexOf(left.commandId));
                // Four roles share the room, so the sibling's removal leaves three.
                expect(left).toMatchObject({
                    kind: 'wait',
                    match: {
                        kind: 'diagnostic',
                        topic: 'rallar.browser.group_state.applied',
                        payloadFields: {
                            'data.change': 'held',
                            'data.groupRef.applicationId': 'app',
                            'data.groupRef.workspaceId': 'ws',
                            'data.groupRef.groupId': 'room-alm',
                            'data.activeSessionCount': 3
                        },
                        sinceCommandIdPrefix: armed
                    }
                });
                expect(left).not.toHaveProperty('absent');
            }
        }
    });

    it('each producer reads the sibling\'s own session from its leaving cue and waits until the room no longer holds it, before its count and its alone-probe', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenario = findBarrieredReconnectScenario(carrier);
            const sibling = requireRoleRecipe(scenario, 'sibling');
            const siblingIds = sibling.commands.map(({ commandId }) => commandId);
            const leaving = findStep(sibling, 'cue-leaving');
            // The room acknowledged the cue before the socket closes, so no close-driven disconnect can fence it.
            expect(siblingIds.indexOf(`${sibling.recipeId}-cue-leaving-acknowledged`), carrier).toBeGreaterThan(siblingIds.indexOf(leaving.commandId));
            expect(siblingIds.indexOf(`${sibling.recipeId}-product-socket-close`), carrier)
                .toBeGreaterThan(siblingIds.indexOf(`${sibling.recipeId}-cue-leaving-acknowledged`));
            for (const [role] of PRODUCER_TRACKS) {
                const producer = requireRoleRecipe(scenario, role);
                const commandIds = producer.commands.map(({ commandId }) => commandId);
                const cue = findStep(producer, 'cue-leaving-received');
                const gone = findStep(producer, 'sibling-session-gone');
                const order = [cue.commandId, gone.commandId, `${producer.recipeId}-sibling-left`, `${producer.recipeId}-probe-receiver-alone`]
                    .map((commandId) => commandIds.indexOf(commandId));

                expect(order.every((index) => index > -1), `${carrier} ${role}`).toBe(true);
                expect(order, `${carrier} ${role}`).toEqual(order.toSorted((left, right) => left - right));
                expect(leaving, `${carrier} ${role}`).toMatchObject({
                    kind: 'messages.send',
                    payload: cue.kind === 'wait' ? cue.match.equals : 'not a wait'
                });
                expect(cue).toMatchObject({ kind: 'wait', match: { kind: 'message', payloadPath: 'data.payload' } });
                expect(cue).not.toHaveProperty('absent');
                const children = gone.kind === 'loop' ? gone.commands : [];
                expect(children.map(({ kind }) => kind), `${carrier} ${role}`).toEqual(['http.request', 'wait']);
                expect(children[0]).toMatchObject({ request: { method: 'GET', path: '/api/state/apps/app/workspaces/ws/groups/room-alm' } });
                expect(children[1]).toMatchObject({
                    match: {
                        topic: 'rallar.bb.http.response',
                        payloadPath: 'body.activeSessions',
                        contains: `"sessionId":"{resultCache.${cue.commandId}.value.event.payload.senderId}"`
                    },
                    absent: true
                });
            }
        }
    });

    it('takes the sibling for gone once no active session names it, its membership stamps still naming it', async () => {
        const producer = requireRoleRecipe(findBarrieredReconnectScenario('ws'), 'sender');
        const cue = findStep(producer, 'cue-leaving-received');
        const gone = findStep(producer, 'sibling-session-gone');
        const [read, absent] = gone.kind === 'loop' ? gone.commands : [];
        const leaving = {
            kind: 'message' as const,
            topic: 'rallar.browser.messages.ws.message',
            connection: cue.kind === 'wait' ? cue.match.connection : 'not a wait',
            payload: {
                senderId: 'session-sibling',
                data: { payload: cue.kind === 'wait' ? cue.match.equals ?? null : null }
            }
        };
        // The sibling wrote its own membership in its prologue, so its session stays in that member's audit stamps.
        const toMember = (principalId: string, sessionId: string) => {
            const stamp = { atEpochMs: 1, actor: { kind: 'session', sessionId, principalId }, reason: null, traceId: 't', requestId: 'r' };
            return { principalId, status: 'active', joined: stamp, updated: stamp };
        };
        const toSnapshot = (activeSessionIds: readonly string[]) => ({
            kind: 'event' as const,
            topic: 'rallar.bb.http.response',
            commandId: absent?.kind === 'wait' ? absent.match.commandId : 'not a wait',
            transport: 'http' as const,
            severity: 'info' as const,
            payload: {
                status: 200,
                body: {
                    members: [toMember('sender', 'session-sender'), toMember('sibling', 'session-sibling')],
                    activeSessions: activeSessionIds.map((sessionId) => ({ sessionId }))
                }
            }
        });

        expect(read?.kind).toBe('http.request');
        expect(await runAfterEvents([cue, absent!], [leaving, toSnapshot(['session-sender'])])).toBe(true);
        expect(await runAfterEvents([cue, absent!], [leaving, toSnapshot(['session-sender', 'session-sibling'])])).toBe(false);
    });

    it('counts a session removal from the armed barrier onward, and no count the roles reached while connecting', async () => {
        const producer = requireRoleRecipe(findBarrieredReconnectScenario('rtc'), 'sender');
        const left = findStep(producer, 'sibling-left');
        const armed = {
            kind: 'result' as const,
            topic: 'rallar.bb.command.result',
            commandId: `${producer.recipeId}-armed`,
            severity: 'info' as const,
            payload: {}
        };
        const toApplied = (activeSessionCount: number) => ({
            kind: 'diagnostic' as const,
            topic: 'rallar.browser.group_state.applied',
            payload: {
                data: {
                    groupRef: { applicationId: 'app', workspaceId: 'ws', groupId: 'room-alm' },
                    groupRevision: 7,
                    presenceRevision: 9,
                    rosterVersion: 1,
                    activeSessionCount,
                    change: 'held'
                }
            }
        });

        expect(await runWaitAfterEvents(left, [toApplied(3), toApplied(4), armed])).toBe(false);
        expect(await runWaitAfterEvents(left, [toApplied(3), armed, toApplied(4)])).toBe(false);
        expect(await runWaitAfterEvents(left, [toApplied(4), armed, toApplied(3)])).toBe(true);
    });

    // The lane selects the revoke-disconnected receipt check by this metadata, as it selects the receipt-role check.
    it('only the revoke-disconnected sender names the role none of its receipts may confirm', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const named = createAlmConformanceRecipes(toConformanceInput(carrier))
                .flatMap((scenario) => toAlmUnconfirmedReceiptRole(scenario.sender) === undefined ? [] : [scenario]);

            expect(named.map((scenario) => scenario.scenarioKey), carrier).toEqual(['subscription-revoke-disconnected']);
            expect(toAlmUnconfirmedReceiptRole(named[0]!.sender), carrier).toBe('sibling');
        }
    });

    it.each(
        [
            { carrier: 'ws', unelected: 0 },
            { carrier: 'rtc', unelected: 1 },
            { carrier: 'rtc-with-ws-fallback', unelected: 1 }
        ] as const
    )('expects the receiver alone while the sibling is closed over $carrier, both subscribers around it', ({ carrier, unelected }) => {
        const scenario = findOrderedScenario(carrier, 'subscription-ordered-reconnect');
        for (const [role, track] of PRODUCER_TRACKS) {
            const producer = requireRoleRecipe(scenario, role);

            for (const name of ['probe-ready', `${track}-p1`, `${track}-p2`, 'probe-reentered', `${track}-p5`]) {
                expect(toPublicationCounts(producer, name), `${role} ${name}`).toEqual(toCounts(2, unelected));
            }
            for (const name of ['probe-receiver-alone', `${track}-p3`, `${track}-p4`]) {
                expect(toPublicationCounts(producer, name), `${role} ${name}`).toEqual(toCounts(1, unelected));
            }
            expect(toPublicationSend(producer, 'probe-receiver-alone'), role).not.toHaveProperty('orderingKey');
            expect(toPublicationSend(producer, 'probe-reentered'), role).not.toHaveProperty('orderingKey');
            expect(toPublicationSend(producer, `${track}-p5`), role).toMatchObject({ orderingKey: 'subscription-ordered-reconnect' });
        }
    });

    it('re-enters the sibling only once its reopened socket\'s generation names its row and its room presence', () => {
        const scenario = findOrderedScenario('ws', 'subscription-ordered-reconnect');
        const prefix = 'alm-ws-subscription-ordered-reconnect-sibling';
        const continuation = scenario.continuation!.recipe.commands;
        const children = (name: string) => {
            const poll = continuation.find(({ commandId }) => commandId === `${prefix}-${name}`);
            return poll?.kind === 'loop' ? poll.commands : [];
        };
        const reconnected = `"connectionGenerationId":"{resultCache.${prefix}-tokens-reconnected.value.connectionGenerationId}"`;

        expect(children('reasserted').at(-1)).toMatchObject({
            match: {
                topic: 'rallar.bb.messages.subscriptions',
                contains: `"connectionGenerationId":"{resultCache.${prefix}-tokens-before-drop.value.connectionGenerationId}"`
            },
            absent: true
        });
        expect(children('rows-reconnected').map(({ kind }) => kind)).toEqual(['http.request', 'assert', 'wait']);
        expect(children('rows-reconnected')[2]).toMatchObject({ match: { topic: 'rallar.bb.http.response', contains: reconnected } });
        // The room's presence names the session under the reopened socket: Task 4's re-assertion, read over REST.
        expect(children('presence-reasserted').map(({ kind }) => kind)).toEqual(['http.request', 'wait']);
        expect(children('presence-reasserted')[0]).toMatchObject({
            request: {
                method: 'GET',
                path: '/api/state/apps/app/workspaces/ws/groups/room-alm'
            }
        });
        expect(children('presence-reasserted')[1]).toMatchObject({ match: { topic: 'rallar.bb.http.response', contains: reconnected } });
        expect(children('presence-reasserted')[1]).not.toHaveProperty('absent');
    });

    it('reads the reopened sibling\'s p5 as an omission after p2 on each track, and p3 and p4 absent', () => {
        const scenario = findOrderedScenario('rtc', 'subscription-ordered-reconnect');
        const prefix = 'alm-rtc-subscription-ordered-reconnect-sibling';
        const continuation = scenario.continuation!.recipe.commands;
        const step = (name: string) => continuation.find(({ commandId }) => commandId === `${prefix}-${name}`);

        expect(step('omitted-c-p5')).toMatchObject({
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.alm.inbound_diagnostics',
                contains: `"trackKey":"subscription-ordered-reconnect:{resultCache.${prefix}-received-c-p5.value.event.payload.senderId}:`,
                payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'omitted', 'data.priorSeq': 2 }
            }
        });
        expect(['a-p3', 'a-p4', 'c-p3', 'c-p4'].map((publication) => {
            const wait = step(`absent-${publication}`);
            return wait?.kind === 'wait' ? [wait.absent, wait.timeoutMs] : [];
        })).toEqual([[true, 5_000], [true, 0], [true, 0], [true, 0]]);
    });
});
