import {
    describe,
    expect,
    it
} from 'vitest';

import { replaceCommandPlaceholders } from '@shared-test/rallar-bb-test/browser/browser-command-placeholders.ts';
import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_TAGS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { resolveLoopPlan } from '@shared-test/rallar-bb-test/loop/resolve-loop-plan.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { formatJsonSchemaValidationErrors, validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';

import { CONFORMANCE_BARRIERED_SETTLE, toConformanceInput } from './alm-conformance-test-input.ts';
import { toNestedCommands } from './to-nested-commands.ts';

/**
 * `not-yet-in-sync` is withheld from `ws`: its first hop must be RTC.
 * `cross-carrier-duplicate` needs both transports, in rtc-then-ws only (D760).
 * The fallback family (D56) needs the fallback cell.
 * The addressed family runs on two agents: server-command over ws and the fallback cell, which routes it to WS,
 * unicast-fallback on the fallback cell, and the server command refused at its call over rtc alone.
 * The server's group-state deltas and client-state events reach a page over ws only, so server-originated and
 * server-ordered-entry run there.
 * The membership fence runs where one hop judges the roster, its rejection only where the WS server does.
 * The leader refusal runs where one carrier judges the leader, its list refusal only where the WS server does.
 * Replies travel over WS only: the correlated reply runs on every carrier, every other reply cell over ws.
 * The buffered track drains over rtc alone: over ws the server's gap NACKs spend the held frame's one retransmit.
 * The topic subscription cells run on every carrier, the successor's over ws alone; a granted topic rides RTC as a
 * signed room multicast, whose cells run over rtc, the revoked publisher over the fallback carrier too. The room frame
 * proof cells run over both carriers that lead with RTC, where a page judges an ordinary room frame's proof.
 */
const TOPIC_SUBSCRIPTION_IDS = [
    'subscription-delivery',
    'subscription-token-count',
    'subscription-revoke-disconnected',
    'subscription-ordered-entry',
    'subscription-ordered-omission',
    'subscription-ordered-reconnect',
    'subscription-successor'
] as const;

const CARRIER_SCENARIO_IDS = {
    ws: [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'seeded-loss-stream',
        'seeded-loss-unreceipted-stream',
        'lost-stream-start',
        'seeded-jitter-stream',
        'edge-order-stream',
        'edge-order-jitter-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'ws-unicast-receipt',
        'room-less-unicast-receipt',
        'server-command',
        'server-originated',
        'server-ordered-entry',
        'server-ordered-gap-repair',
        'capacity',
        'capacity-age',
        'capacity-tracks',
        'ordered-track-rate',
        'reply-correlated',
        'reply-timeout-late',
        'reply-undelivered',
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        'granted-topic-send-without-grant',
        'live-publication-on-outbox-topic',
        'payload-over-declared-topic-limit',
        'room-scoped-send-without-room',
        'backpressure-deferred',
        'own-share-under-inbound',
        'buffered-track-drains',
        ...Array.from({ length: 3 }, () => 'receipted-audience' as const),
        'fenced-delivery',
        'fenced-catch-up',
        'fenced-rejection',
        'principal-delivery',
        'fixed-list-delivery',
        'edge-order-audiences',
        'world-routing',
        'leader-confirms',
        'no-leader-refused',
        'leader-outside-list',
        'claim-first-wins',
        'claim-expires-reclaims',
        'reply-first-wins',
        'fast-delivery',
        'durable-takeover',
        'flush-on-hide',
        ...TOPIC_SUBSCRIPTION_IDS
    ],
    rtc: [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'seeded-loss-stream',
        'lost-stream-start',
        'lost-stream-start-bounded',
        'ordering-skips-told',
        'edge-order-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'not-yet-in-sync',
        'ws-unicast-receipt',
        'server-command-refused-at-call',
        'capacity',
        'capacity-age',
        'ordered-track-rate',
        'reply-correlated',
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        'granted-rtc-delivered',
        'granted-rtc-missing-proof',
        'granted-rtc-publish-refused',
        'granted-rtc-receipted-delivered',
        'granted-rtc-revoked-publisher',
        'granted-rtc-unicast-delivered',
        'granted-topic-send-without-grant',
        'live-publication-on-outbox-topic',
        'payload-over-declared-topic-limit',
        'room-scoped-send-without-room',
        'backpressure-refused',
        'backpressure-deferred',
        'own-share-under-inbound',
        'buffered-track-drains',
        'churn-bounded-tracks',
        ...Array.from({ length: 6 }, () => 'receipted-audience' as const),
        'fenced-delivery',
        'fenced-catch-up',
        'left-sender-own-refusal',
        'principal-delivery',
        'fixed-list-delivery',
        'edge-order-audiences',
        'world-routing',
        'granted-rtc-principal-delivered',
        'leader-confirms',
        'no-leader-refused',
        'claim-refused-on-rtc',
        'fast-delivery',
        'durable-takeover',
        'flush-on-hide',
        ...TOPIC_SUBSCRIPTION_IDS.filter((scenarioId) => scenarioId !== 'subscription-successor'),
        'granted-rtc-forged-sender',
        'granted-rtc-not-subscribed',
        'granted-rtc-list-delivered',
        'granted-rtc-list-non-holder',
        'granted-rtc-list-lane-roles',
        'room-rtc-missing-proof',
        'room-rtc-forged-sender',
        'room-rtc-forged-ordered-sequence',
        'receipted-relay-path',
        'granted-rtc-relay-only',
        'granted-rtc-ordered-relay',
        'granted-rtc-edge-order-stream',
        'relayed-gap-renewal',
        'relayed-unreceipted-gap-renewal'
    ],
    'rtc-with-ws-fallback': [
        'volatile-default',
        'bounded-rejection',
        'deadline-expiry',
        'delivery-baseline',
        'delivery-lifecycle',
        'durable-opt-in',
        'delivery-reload',
        'storage-unavailable',
        'checkpoint-recovery',
        'checkpoint-lag',
        'ordering-resync',
        'ordering-gap-repair',
        'repair-exhausted',
        'edge-order-stream',
        'edge-order-loss-stream',
        'edge-order-reload',
        'edge-order-late-join',
        'edge-order-unretried-loss-stream',
        'edge-order-supersedence',
        'edge-order-live-stream',
        'cross-carrier-duplicate',
        'not-yet-in-sync',
        'fallback-within-deadline',
        'receipt-exhausted-fallback',
        'no-fallback-after-deadline',
        'hand-over-ws-leg-reorder',
        'hand-over-track-order',
        'hand-over-reload',
        'hand-over-reload-checkpoint',
        'ws-unicast-receipt',
        'unicast-fallback',
        'server-command',
        'capacity',
        'capacity-age',
        'capacity-tracks',
        'ordered-track-rate',
        'reply-correlated',
        'paced-latest',
        'paced-newest-n',
        'paced-expiry',
        'paced-capacity',
        'paced-fairness',
        'paced-cancel',
        'paced-isolation-resources',
        'paced-isolation-lists',
        'granted-rtc-revoked-publisher',
        'granted-topic-send-without-grant',
        'live-publication-on-outbox-topic',
        'payload-over-declared-topic-limit',
        'room-scoped-send-without-room',
        'backpressure-hands-over',
        ...Array.from({ length: 5 }, () => 'receipted-audience' as const),
        'fenced-catch-up',
        'left-sender-own-refusal',
        'hand-over-mid-stream',
        'hand-over-left-out',
        'hand-over-late-joiner',
        'hand-over-frozen-unsubscribed',
        'principal-delivery',
        'fixed-list-delivery',
        'edge-order-audiences',
        'world-routing',
        'leader-confirms',
        'claim-first-wins',
        'fast-delivery',
        'durable-takeover',
        ...TOPIC_SUBSCRIPTION_IDS.filter((scenarioId) => scenarioId !== 'subscription-successor'),
        'room-rtc-missing-proof',
        'room-rtc-forged-sender',
        'room-rtc-forged-ordered-sequence'
    ]
} as const;

function toRecipes(scenarios: readonly AlmConformanceScenario[]): readonly RallarBlackBoxTestRecipe[] {
    return scenarios.flatMap((scenario) =>
        [scenario.sender, scenario.receiver, scenario.recipientB, scenario.successor, scenario.sibling, scenario.publisherB]
            .filter((recipe): recipe is RallarBlackBoxTestRecipe => recipe !== undefined)
    );
}

/** Each role's recipe as its page runs it: the role's continuation, if any, follows on the same page. */
function toPageRecipes(scenario: AlmConformanceScenario): readonly RallarBlackBoxTestRecipe[] {
    const continuation = scenario.continuation;
    return scenario.roles.flatMap((role) => {
        const recipe = toAlmConformanceRoleRecipe(scenario, role);
        if (recipe === undefined || continuation?.role !== role) {
            return recipe === undefined ? [] : [recipe];
        }
        return [{ ...recipe, commands: [...recipe.commands, ...continuation.recipe.commands] }];
    });
}

/**
 * Recipe ids whose hold stays until the page ends. Recipient-b of the frozen audience withholds its ACK,
 * leaves and rejoins past the expiry; the hold matches only that scenario's type id, so no later block sees it.
 * The takeover's and the flush's senders hold their carrier until the lane ends their page, which no later block shares.
 * The exhausted repair's sender holds its second message through every retransmission: a release would let it reach
 * a receiver inside its absence window; the hold matches that one message id, so no later block sees it. The RTC
 * resync sender holds seq 299 the same way: a release would let it reach the receiver as an omission.
 */
const HELD_UNTIL_PAGE_ENDS_RECIPE_SUFFIXES = [
    '-frozen-audience-membership-recipient-b',
    '-durable-takeover-sender',
    '-flush-on-hide-sender',
    '-repair-exhausted-sender',
    '-ordering-resync-sender'
];

/**
 * A counted fault runs out after a number of frames, not after a time: a quick retry loop spends it before
 * the window the scenario means it to cover. So every fault holds until a later command of its own recipe
 * releases it with `0` or reloads the page, which replaces the page's fault port. A closed product socket counts
 * nothing: a later reopen of its own recipe releases it. A continuation's commands follow its role's first recipe on
 * the same page, so they count as that recipe's later commands.
 */
function toUnreleasedFaults(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.flatMap((command, index) => {
        if (command.kind !== 'fault.inject') {
            return [];
        }
        if (command.carrier === 'product-socket') {
            if (typeof command.action === 'object') {
                const received = recipe.commands.slice(index + 1).some((later) =>
                    later.kind === 'fault.inject' && later.carrier === 'product-socket' && later.action === 'receive-all'
                );
                return received ? [] : [`${recipe.recipeId} ${command.faultId} never receives all again`];
            }
            const reopened = command.action !== 'close' ||
                recipe.commands.slice(index + 1).some((later) =>
                    later.kind === 'fault.inject' && later.carrier === 'product-socket' && later.action === 'reopen'
                );
            return reopened ? [] : [`${recipe.recipeId} ${command.faultId} never reopens its product socket`];
        }
        if (command.remaining === 0) {
            return [];
        }
        if (command.remaining !== 'until-cleared') {
            return [`${recipe.recipeId} ${command.faultId} counts ${command.remaining} frames`];
        }
        const released = recipe.commands.slice(index + 1).some((later) =>
            later.kind === 'agent.reload' ||
            (later.kind === 'fault.inject' && later.carrier !== 'product-socket' && later.faultId === command.faultId &&
                later.remaining === 0)
        );
        const heldUntilPageEnds = HELD_UNTIL_PAGE_ENDS_RECIPE_SUFFIXES.some((suffix) => recipe.recipeId.endsWith(suffix));
        return released || heldUntilPageEnds ? [] : [`${recipe.recipeId} ${command.faultId} is never released`];
    });
}

describe('ALM conformance recipe validation', () => {
    it('produces carrier-scoped scenarios with distinct command ids and valid schemas', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));

            expect(scenarios.map((scenario) => scenario.scenarioId)).toEqual(CARRIER_SCENARIO_IDS[carrier]);
            const commandIds = toRecipes(scenarios)
                .flatMap((recipe) => recipe.commands.map((command) => command.commandId));
            expect(new Set(commandIds).size).toBe(commandIds.length);
            for (const recipe of toRecipes(scenarios)) {
                const validated = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe);
                expect(
                    validated.ok,
                    validated.ok ? undefined : formatJsonSchemaValidationErrors(validated.errors)
                ).toBe(true);
            }
        }
    });

    it.each([
        { name: 'actual fallback run', runId: 'alm-rtc-with-ws-fallback-1789846914072-83fc' },
        { name: 'oversized runtime identities', runId: `oversized-run-${'r'.repeat(1_000)}` }
    ])('keeps expanded mutation identities API-valid and distinct for $name', ({ runId }) => {
        const requestIds = new Set<string>();
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const recipe of toRecipes(createAlmConformanceRecipes(toConformanceInput(carrier)))) {
                const values = {
                    session: undefined,
                    wsTicket: undefined,
                    config: { runId, agentId: `${recipe.metadata?.role}-${'a'.repeat(1_000)}` }
                };
                for (const command of recipe.commands) {
                    // A read writes nothing, so its path ends in no mutation request id.
                    if (command.kind !== 'http.request' || command.request.method === 'GET') {
                        continue;
                    }
                    const template = command.request.path!.split('/').at(-1)!;
                    const requestId = replaceCommandPlaceholders(template, values);
                    expect(assertApiMutationRequestId(requestId)).toBe(requestId);
                    expect(replaceCommandPlaceholders(template, values)).toBe(requestId);
                    expect(requestIds.has(requestId), command.commandId).toBe(false);
                    requestIds.add(requestId);
                }
            }
        }
    });

    // The runtime refuses a loop whose attempts could expand past its command limit before it runs a single attempt.
    it('every loop of every cell, settled or not, plans within the runtime\'s loop limits', () => {
        const refused: string[] = [];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const cellSettle of [undefined, CONFORMANCE_BARRIERED_SETTLE]) {
                const input = { ...toConformanceInput(carrier), ...(cellSettle === undefined ? {} : { cellSettle }) };
                for (const scenario of createAlmConformanceRecipes(input)) {
                    for (const command of toPageRecipes(scenario).flatMap((recipe) => toNestedCommands(recipe.commands))) {
                        if (command.kind === 'loop' && resolveLoopPlan({ ...command, commandId: command.commandId! }).left !== undefined) {
                            refused.push(`${cellSettle?.kind ?? 'unsettled'} ${carrier} ${command.commandId}`);
                        }
                    }
                }
            }
        }

        expect(refused).toEqual([]);
    });

    // A mutation request is every `http.request` whose method is not GET; its path ends in `/requests/<requestId>`.
    // Every cell mutates at least once: its prologue ensures the run's group.
    it('every mutation request id of every cell carries {runtimeIdentity}', () => {
        const findings: string[] = [];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const cellSettle of [undefined, CONFORMANCE_BARRIERED_SETTLE]) {
                const input = { ...toConformanceInput(carrier), ...(cellSettle === undefined ? {} : { cellSettle }) };
                for (const scenario of createAlmConformanceRecipes(input)) {
                    const cell = `${cellSettle?.kind ?? 'unsettled'} ${carrier} ${scenario.scenarioKey}`;
                    const mutations = toPageRecipes(scenario)
                        .flatMap((recipe) => toNestedCommands(recipe.commands))
                        .flatMap((command) => command.kind === 'http.request' && command.request.method !== 'GET' ? [command] : []);
                    if (mutations.length === 0) {
                        findings.push(`${cell}: no mutation request`);
                    }
                    for (const mutation of mutations) {
                        const [requests, requestId] = mutation.request.path!.split('/').slice(-2);
                        if (requests !== 'requests' || !requestId!.includes('{runtimeIdentity}')) {
                            findings.push(`${cell}: ${mutation.commandId} ${mutation.request.path}`);
                        }
                    }
                }
            }
        }

        expect(findings).toEqual([]);
    });

    // The lane plan runs a cell that reshapes its room after the other cells of a shared room; a cell that writes the
    // room's topology config and does not say so would be shuffled in among them.
    it('every cell that writes its room\'s topology config declares that it reshapes the room, and no other does', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const cellSettle of [undefined, CONFORMANCE_BARRIERED_SETTLE]) {
                const input = { ...toConformanceInput(carrier), ...(cellSettle === undefined ? {} : { cellSettle }) };
                for (const scenario of createAlmConformanceRecipes(input)) {
                    const writesTopology = toPageRecipes(scenario)
                        .flatMap((recipe) => toNestedCommands(recipe.commands))
                        .some((command) => command.kind === 'http.request' && command.request.path!.includes('/topology/config/'));

                    expect(scenario.roomTopology, `${cellSettle?.kind ?? 'unsettled'} ${carrier} ${scenario.scenarioKey}`)
                        .toBe(writesTopology ? 'reshaped' : 'kept');
                }
            }
        }
    });

    // The lane keeps a cell of a scope when it carries the scope's tag, so the full scope runs a cell only if it is tagged.
    it('every cell of the catalog carries the full tag', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const untagged = createAlmConformanceRecipes(toConformanceInput(carrier))
                .filter((scenario) => !scenario.tags.includes('full'))
                .map((scenario) => scenario.scenarioKey);

            expect(untagged, carrier).toEqual([]);
        }
    });

    it('accepts every command over the control protocol', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            for (const recipe of toRecipes(createAlmConformanceRecipes(toConformanceInput(carrier)))) {
                for (const command of recipe.commands) {
                    const validated = validateRallarBlackBoxTestCommand(command);
                    expect(validated.ok, validated.ok ? undefined : validated.error).toBe(true);
                }
            }
        }
    });

    it('holds every fault until a later command of its own recipe releases it, on every carrier and scope', () => {
        const unreleased = ALM_CONFORMANCE_CARRIERS.flatMap((carrier) =>
            ALM_CONFORMANCE_TAGS.flatMap((scope) =>
                createAlmConformanceRecipes(toConformanceInput(carrier))
                    .filter((scenario) => scenario.tags.includes(scope))
                    .flatMap(toPageRecipes)
                    .flatMap(toUnreleasedFaults)
                    .map((finding) => `${scope}: ${finding}`)
            )
        );

        expect(unreleased).toEqual([]);
    });
});
