import {
    describe,
    expect,
    it
} from 'vitest';

import {
    ALM_CONFORMANCE_CARRIERS,
    type AlmConformanceCarrier
} from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_ROLES } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import type { AlmConformanceStepInput } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-scenario-definition.ts';
import {
    createAlmConformanceRecipes,
    toAlmConformanceRoleRecipe,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { toPublishUntilConfirmedCommands } from '@shared-test/rallar-bb-test/conformance/alm/scenarios/topic-subscription/topic-subscription-publications.ts';
import type {
    RallarBlackBoxTestAssertCommand,
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestHttpRequestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { CONFORMANCE_PRINCIPAL_IDS, toConformanceInput } from './alm-conformance-test-input.ts';
import {
    describeDeclaredStartStates,
    PERMISSIONS,
    toGrantRequests,
    toRecipeCommands,
    toStateAfter,
    type DeclaredState,
    type StartStateTable
} from './describe-declared-start-states.ts';
import { toNestedCommands } from './to-nested-commands.ts';

const { NONE, SUBSCRIBE, PUBLISH, BOTH } = PERMISSIONS;

/** The receiver elects itself in its body; the sender holds `publish` alone unless its cell says otherwise. */
const PUBLISHER_LISTENER: DeclaredState = { receiver: SUBSCRIBE, sender: PUBLISH };

/** Recipient-b is the second recipient: it holds the permissions its cell's subject needs of it. */
const toWithRecipientB = (recipientB: DeclaredState['recipient-b']): DeclaredState => ({
    ...PUBLISHER_LISTENER,
    'recipient-b': recipientB
});

const GRANTED_RTC_START_STATES: StartStateTable = {
    'granted-rtc-delivered': PUBLISHER_LISTENER,
    'granted-rtc-missing-proof': PUBLISHER_LISTENER,
    'granted-rtc-receipted-delivered': PUBLISHER_LISTENER,
    'granted-rtc-revoked-publisher': PUBLISHER_LISTENER,
    'granted-rtc-unicast-delivered': PUBLISHER_LISTENER,
    'granted-rtc-principal-delivered': { receiver: SUBSCRIBE, sender: BOTH },
    'granted-rtc-forged-sender': toWithRecipientB(NONE),
    'granted-rtc-not-subscribed': toWithRecipientB(SUBSCRIBE),
    'granted-rtc-list-delivered': toWithRecipientB(SUBSCRIBE),
    'granted-rtc-list-non-holder': toWithRecipientB(PUBLISH),
    'granted-rtc-list-lane-roles': toWithRecipientB(SUBSCRIBE),
    'granted-rtc-relay-only': toWithRecipientB(PUBLISH),
    'granted-rtc-ordered-relay': toWithRecipientB(PUBLISH),
    'granted-rtc-edge-order-stream': toWithRecipientB(PUBLISH)
};

const GRANTED_TOPIC_ID = 'room.alm-conformance-granted';
const INBOUND_DIAGNOSTICS_TOPIC = 'rallar.browser.alm.inbound_diagnostics';

interface GrantedSend {
    readonly kind: 'messages.send' | 'rtc.send';
    readonly ack: string | undefined;
    readonly reliability: string | undefined;
}

function toGrantedRtcScenarioOver(scenarioId: string, carrier: AlmConformanceCarrier): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(toConformanceInput(carrier))
        .find((candidate) => candidate.scenarioId === scenarioId);
    if (scenario === undefined) {
        throw new Error(`${scenarioId} is not planned over ${carrier}.`);
    }
    return scenario;
}

function toGrantedRtcScenario(scenarioId: string): AlmConformanceScenario {
    return toGrantedRtcScenarioOver(scenarioId, 'rtc');
}

/** Every command a recipe runs, the children of each poll included. */
function toNestedRecipeCommands(recipe: RallarBlackBoxTestRecipe | undefined): readonly RallarBlackBoxTestCommand[] {
    return toNestedCommands(recipe?.commands ?? []);
}

/** A granted send through a typed channel, or one through the `messages.rtc` lane entry, whose envelope names the topic. */
function toGrantedSends(recipe: RallarBlackBoxTestRecipe | undefined): readonly GrantedSend[] {
    return toNestedRecipeCommands(recipe).flatMap((command): readonly GrantedSend[] => {
        if (command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.topicId === GRANTED_TOPIC_ID) {
            return [{ kind: command.kind, ack: command.ack, reliability: command.reliability }];
        }
        const envelope = command.kind === 'rtc.send' ? command.send : undefined;
        return isJsonRecordValue(envelope) && envelope.topicId === GRANTED_TOPIC_ID
            ? [{ kind: 'rtc.send', ack: String(envelope.ack), reliability: String(envelope.reliability) }]
            : [];
    });
}

/** The receipt counts a publish loop holds every attempt to: each recipient list's length, by its list. */
function toReceiptCounts(
    recipe: RallarBlackBoxTestRecipe | undefined
): Readonly<Record<string, RallarBlackBoxTestAssertCommand['expected']>> {
    return Object.fromEntries(
        toNestedRecipeCommands(recipe).flatMap((command) => {
            const list = command.kind === 'assert' ? command.source.match(/\.(\w+)RecipientPeerIds$/)?.[1] : undefined;
            return command.kind === 'assert' && list !== undefined ? [[list, command.expected]] : [];
        })
    );
}

function toObservedStates(recipe: RallarBlackBoxTestRecipe | undefined): readonly (readonly string[])[] {
    return toNestedRecipeCommands(recipe).flatMap((command) =>
        command.kind === 'messages.observe' && command.commandId?.includes('publication') === true &&
            command.commandId.includes('-cue-') === false
            ? [command.state]
            : []
    );
}

/** The index of the first command whose id ends with `suffix`, so a test can pin the order of two steps. */
function toStepIndex(recipe: RallarBlackBoxTestRecipe | undefined, suffix: string): number {
    const index = toNestedRecipeCommands(recipe).findIndex((command) => command.commandId?.endsWith(suffix) === true);
    if (index < 0) {
        throw new Error(`${recipe?.recipeId} runs no command ending ${suffix}.`);
    }
    return index;
}

function toRequests(recipe: RallarBlackBoxTestRecipe | undefined): readonly RallarBlackBoxTestHttpRequestCommand[] {
    return toNestedRecipeCommands(recipe).filter((command): command is RallarBlackBoxTestHttpRequestCommand => command.kind === 'http.request');
}

function toPublicationAbsences(recipe: RallarBlackBoxTestRecipe | undefined): readonly string[] {
    return toNestedRecipeCommands(recipe).flatMap((command) =>
        command.kind === 'wait' && command.absent === true && command.match.kind === 'message' && isJsonRecordValue(command.match.equals)
            ? [String(command.match.equals.publication)]
            : []
    );
}

function toAbsenceTimeouts(recipe: RallarBlackBoxTestRecipe | undefined): readonly number[] {
    return toNestedRecipeCommands(recipe).flatMap((command) =>
        command.kind === 'wait' && command.absent === true && command.match.kind === 'message' ? [command.timeoutMs ?? 0] : []
    );
}

/** A publishing page first holds until its snapshot names its own key, then releases, before the cell's rewrite. */
function toOwnKeyGate(role: keyof typeof CONFORMANCE_PRINCIPAL_IDS) {
    const rewrite = { forgeSender: { principal: CONFORMANCE_PRINCIPAL_IDS[role] } };
    return [
        expect.objectContaining({ commandId: expect.stringMatching(/-own-key-hold-inject$/), action: { rewrite }, remaining: 'until-cleared' }),
        expect.objectContaining({ commandId: expect.stringMatching(/-own-key-release$/), action: { rewrite }, remaining: 0 })
    ];
}

function toRewriteFaults(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return toNestedRecipeCommands(recipe).filter((command) =>
        command.kind === 'fault.inject' && command.carrier === 'rtc' && typeof command.action === 'object' &&
        'rewrite' in command.action
    );
}

function toOutcomeWaits(recipe: RallarBlackBoxTestRecipe | undefined): readonly string[] {
    return toNestedRecipeCommands(recipe).flatMap((command) =>
        command.kind === 'wait' && command.match.topic === INBOUND_DIAGNOSTICS_TOPIC && command.match.contains !== undefined
            ? [command.match.contains]
            : []
    );
}

/** The `[field, expected]` of each assertion a refusal poll makes on the rejected handle its lane send returned. */
function toVerdictFacts(
    recipe: RallarBlackBoxTestRecipe
): readonly (readonly [string, RallarBlackBoxTestAssertCommand['expected']])[] {
    return toNestedRecipeCommands(recipe).flatMap((command) =>
        command.kind === 'assert' && command.source.includes('-refusal-send.value.message.')
            ? [[command.source.split('.value.message.')[1]!, command.expected] as const]
            : []
    );
}

describe('the granted rtc cells', () => {
    it('plans the granted family over rtc, the revoked publisher over the fallback carrier too, every cell full-only and the three path cells last', () => {
        const families = {
            ws: [],
            rtc: [
                ['granted-rtc-delivered', 'two-agent'],
                ['granted-rtc-missing-proof', 'two-agent'],
                ['granted-rtc-publish-refused', 'two-agent'],
                ['granted-rtc-receipted-delivered', 'two-agent'],
                ['granted-rtc-revoked-publisher', 'two-agent'],
                ['granted-rtc-unicast-delivered', 'two-agent'],
                ['granted-rtc-principal-delivered', 'same-principal'],
                ['granted-rtc-forged-sender', 'three-agent'],
                ['granted-rtc-not-subscribed', 'three-agent'],
                ['granted-rtc-list-delivered', 'three-agent'],
                ['granted-rtc-list-non-holder', 'three-agent'],
                ['granted-rtc-list-lane-roles', 'three-agent'],
                ['granted-rtc-relay-only', 'three-agent'],
                ['granted-rtc-ordered-relay', 'three-agent'],
                ['granted-rtc-edge-order-stream', 'three-agent']
            ],
            'rtc-with-ws-fallback': [['granted-rtc-revoked-publisher', 'two-agent']]
        } as const;
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const granted = createAlmConformanceRecipes(toConformanceInput(carrier))
                .filter(({ scenarioId }) => scenarioId.startsWith('granted-rtc-'));
            expect(granted.map(({ scenarioKey, laneFamily }) => [scenarioKey, laneFamily]), carrier).toEqual(families[carrier]);
            expect(granted.every(({ tags }) => tags.length === 1 && tags[0] === 'full')).toBe(true);
            expect(granted.map(({ scenarioKey }) => scenarioKey)).not.toContain('granted-rtc-receipted-unsupported');
        }
    });

    it('creates a cell that names a principal only for a caller that names each of them, so a hosted manifest has none', () => {
        const namesPrincipal = ({ scenarioId }: AlmConformanceScenario) =>
            scenarioId.startsWith('granted-rtc-') || scenarioId.startsWith('subscription-') ||
            scenarioId.startsWith('room-rtc-') || scenarioId.startsWith('server-ordered-') ||
            scenarioId === 'granted-topic-send-without-grant' || scenarioId === 'hand-over-frozen-unsubscribed' ||
            scenarioId === 'fast-delivery';
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const unnamed = createAlmConformanceRecipes({ ...toConformanceInput(carrier), principalIdsByRole: {} });
            const named = createAlmConformanceRecipes(toConformanceInput(carrier));

            expect(unnamed.filter(namesPrincipal), carrier).toEqual([]);
            expect(unnamed.map(({ scenarioKey }) => scenarioKey), carrier)
                .toEqual(named.filter((scenario) => !namesPrincipal(scenario)).map(({ scenarioKey }) => scenarioKey));
        }
        const pair = createAlmConformanceRecipes({
            ...toConformanceInput('rtc'),
            principalIdsByRole: { sender: CONFORMANCE_PRINCIPAL_IDS.sender, receiver: CONFORMANCE_PRINCIPAL_IDS.receiver }
        });
        expect(pair.filter(namesPrincipal).map(({ scenarioKey }) => scenarioKey)).toEqual([
            'granted-rtc-delivered',
            'granted-rtc-missing-proof',
            'granted-rtc-publish-refused',
            'granted-rtc-receipted-delivered',
            'granted-rtc-revoked-publisher',
            'granted-rtc-unicast-delivered',
            // The topic-policy cell revokes its receiver's own permissions before it sends.
            'granted-topic-send-without-grant',
            // The same-principal cell grants the sender's principal, which its sibling shares.
            'granted-rtc-principal-delivered',
            'fast-delivery',
            // A room cell's publisher names its own principal to wait for its key: recipient-b forges in the ordered
            // sequence cell, and the forged sender cell names recipient-b's principal.
            'room-rtc-missing-proof'
        ]);
    });

    it('declares in principalRoles exactly the roles every scenario writes as {principal:<role>}', () => {
        const sentinels = Object.fromEntries(ALM_CONFORMANCE_ROLES.map((role) => [role, `principal-sentinel-${role}`]));
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const input = { ...toConformanceInput(carrier), principalIdsByRole: sentinels };
            // A role is declared exactly when creation without it leaves the scenario out.
            const keysWithout = new Map(ALM_CONFORMANCE_ROLES.map((role) => {
                const { [role]: _omitted, ...others } = sentinels;
                const created = createAlmConformanceRecipes({ ...input, principalIdsByRole: others });
                return [role, new Set(created.map(({ scenarioKey }) => scenarioKey))] as const;
            }));
            for (const scenario of createAlmConformanceRecipes(input)) {
                const text = JSON.stringify(scenario);
                const written = ALM_CONFORMANCE_ROLES.filter((role) => text.includes(sentinels[role]!));
                const declared = ALM_CONFORMANCE_ROLES.filter((role) => !keysWithout.get(role)!.has(scenario.scenarioKey));

                expect(declared, `${carrier} ${scenario.scenarioKey}`).toEqual(written);
            }
        }
    });

    it('states its receipt and reliability on every granted send, through the typed channel or the lane entry', () => {
        const unreceipted = 'none/best-effort';
        const receipted = 'all-logical-recipients/at-least-once';
        const deliveries = createAlmConformanceRecipes(toConformanceInput('rtc'))
            .filter(({ scenarioId }) => scenarioId.startsWith('granted-rtc-'))
            .map((scenario) => {
                const sends = scenario.roles.flatMap((role) => toGrantedSends(toAlmConformanceRoleRecipe(scenario, role)));
                return [
                    scenario.scenarioKey,
                    [...new Set(sends.map(({ kind, ack, reliability }) => `${kind} ${String(ack)}/${String(reliability)}`))]
                ];
            });

        expect(deliveries).toEqual([
            ['granted-rtc-delivered', [`messages.send ${unreceipted}`]],
            ['granted-rtc-missing-proof', [`messages.send ${unreceipted}`]],
            ['granted-rtc-publish-refused', [`rtc.send ${unreceipted}`]],
            ['granted-rtc-receipted-delivered', [`messages.send ${receipted}`]],
            ['granted-rtc-revoked-publisher', [`messages.send ${receipted}`]],
            ['granted-rtc-unicast-delivered', ['messages.send receiver/at-least-once']],
            ['granted-rtc-principal-delivered', [`messages.send ${receipted}`]],
            ['granted-rtc-forged-sender', [`messages.send ${unreceipted}`]],
            ['granted-rtc-not-subscribed', [`messages.send ${receipted}`]],
            ['granted-rtc-list-delivered', [`messages.send ${receipted}`]],
            ['granted-rtc-list-non-holder', [`messages.send ${receipted}`]],
            ['granted-rtc-list-lane-roles', [`messages.send ${receipted}`]],
            ['granted-rtc-relay-only', [`messages.send ${unreceipted}`]],
            ['granted-rtc-ordered-relay', [`messages.send ${receipted}`]],
            ['granted-rtc-edge-order-stream', [`messages.send ${receipted}`]]
        ]);
    });

    it('names its audience on the granted send: the unicast cell toPeer receiver with ack receiver, the list cells their principal or lane-role lists, the principal cell its own principal', () => {
        const audiences = Object.fromEntries([
            'granted-rtc-unicast-delivered',
            'granted-rtc-list-delivered',
            'granted-rtc-list-non-holder',
            'granted-rtc-list-lane-roles',
            'granted-rtc-principal-delivered'
        ].map((scenarioId) => {
            const sends = toNestedRecipeCommands(toGrantedRtcScenario(scenarioId).sender).flatMap((command) =>
                command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.topicId === GRANTED_TOPIC_ID
                    ? [{
                        ack: command.ack,
                        purpose: command.purpose,
                        toPeer: command.toPeer,
                        scope: command.scope,
                        principalId: command.principalId,
                        recipientPeers: command.recipientPeers,
                        recipientPrincipalIds: command.recipientPrincipalIds
                    }]
                    : []
            );
            return [scenarioId, sends];
        }));
        const absent = {
            purpose: undefined,
            toPeer: undefined,
            scope: undefined,
            principalId: undefined,
            recipientPeers: undefined,
            recipientPrincipalIds: undefined
        };

        expect(audiences).toEqual({
            'granted-rtc-unicast-delivered': [{ ...absent, ack: 'receiver', purpose: 'notification', toPeer: 'receiver' }],
            'granted-rtc-list-delivered': [{
                ...absent,
                ack: 'all-logical-recipients',
                recipientPrincipalIds: [CONFORMANCE_PRINCIPAL_IDS.receiver]
            }],
            'granted-rtc-list-non-holder': [{
                ...absent,
                ack: 'all-logical-recipients',
                recipientPrincipalIds: [CONFORMANCE_PRINCIPAL_IDS.receiver, CONFORMANCE_PRINCIPAL_IDS['recipient-b']]
            }],
            'granted-rtc-list-lane-roles': [{
                ...absent,
                ack: 'all-logical-recipients',
                recipientPeers: ['receiver', 'recipient-b']
            }],
            'granted-rtc-principal-delivered': [{
                ...absent,
                ack: 'all-logical-recipients',
                scope: 'principal',
                principalId: '{auth.clientId}'
            }]
        });
    });

    it('delivers a publication the owner granted and its own election heard over rtc', () => {
        const { sender, receiver } = toGrantedRtcScenario('granted-rtc-delivered');
        const arrival = toNestedRecipeCommands(receiver).find((command) =>
            command.kind === 'wait' && command.match.kind === 'message' &&
            command.match.payloadFields?.['data.transport'] === 'rtc'
        );

        expect(toGrantedSends(sender)).toHaveLength(1);
        expect(arrival).toMatchObject({ match: { payloadPath: 'data.payload' } });
        expect(arrival).not.toHaveProperty('match.absent');
        expect(toNestedRecipeCommands(receiver).map((command) => command.kind)).toContain('messages.subscribe');
    });

    it('forges the sender as recipient-b, a member that is neither the sender nor the receiver, and releases the hold', () => {
        const scenario = toGrantedRtcScenario('granted-rtc-forged-sender');
        const rewrite = { forgeSender: { principal: CONFORMANCE_PRINCIPAL_IDS['recipient-b'] } };

        expect(toRewriteFaults(scenario.sender)).toEqual([
            ...toOwnKeyGate('sender'),
            expect.objectContaining({ action: { rewrite }, remaining: 'until-cleared' }),
            expect.objectContaining({ action: { rewrite }, remaining: 0 })
        ]);
        expect(CONFORMANCE_PRINCIPAL_IDS['recipient-b']).not.toBe(CONFORMANCE_PRINCIPAL_IDS.sender);
        expect(CONFORMANCE_PRINCIPAL_IDS['recipient-b']).not.toBe(CONFORMANCE_PRINCIPAL_IDS.receiver);
        expect(toOutcomeWaits(scenario.receiver)).toEqual([
            `"typeId":"alm.conformance.rtc.granted-rtc-forged-sender","carrier":"rtc","outcome":"unauthorized","reason":"unauthorized: invalid-signature"`
        ]);
        expect(toNestedRecipeCommands(scenario.receiver).some((command) => command.kind === 'wait' && command.absent === true))
            .toBe(true);
        expect(toNestedRecipeCommands(scenario.recipientB).map((command) => command.kind)).not.toContain('messages.subscribe');
    });

    it('asserts recipient-b drops the forged frame for its signature too, before it waits for the cue', () => {
        const recipe = toGrantedRtcScenario('granted-rtc-forged-sender').recipientB!;
        const recipientB = toNestedRecipeCommands(recipe);
        const outcome = recipientB.findIndex((command) => command.kind === 'wait' && command.match.topic === INBOUND_DIAGNOSTICS_TOPIC);
        const cue = recipientB.findIndex((command) => command.kind === 'wait' && command.match.kind === 'message');

        expect(toOutcomeWaits(recipe)).toEqual([
            `"typeId":"alm.conformance.rtc.granted-rtc-forged-sender","carrier":"rtc","outcome":"unauthorized","reason":"unauthorized: invalid-signature"`
        ]);
        expect(outcome).toBeGreaterThanOrEqual(0);
        expect(outcome).toBeLessThan(cue);
    });

    it('strips the proof and waits for the receiver to drop the frame unauthorized for its missing proof', () => {
        const scenario = toGrantedRtcScenario('granted-rtc-missing-proof');

        expect(toRewriteFaults(scenario.sender)).toEqual([
            ...toOwnKeyGate('sender'),
            expect.objectContaining({ action: { rewrite: 'strip-proof' }, remaining: 'until-cleared' }),
            expect.objectContaining({ action: { rewrite: 'strip-proof' }, remaining: 0 })
        ]);
        expect(toOutcomeWaits(scenario.receiver)).toEqual([
            `"typeId":"alm.conformance.rtc.granted-rtc-missing-proof","carrier":"rtc","outcome":"unauthorized","reason":"unauthorized: missing-proof"`
        ]);
    });

    it('refuses the subscribe-only receiver\'s publication through the messages.rtc lane entry no-publish-grant before any attempt', () => {
        const publishRefused = toGrantedRtcScenario('granted-rtc-publish-refused');
        const laneSends = toNestedRecipeCommands(publishRefused.receiver).filter((command) => command.kind === 'rtc.send');

        expect(toGrantedSends(publishRefused.sender)).toEqual([]);
        expect(toNestedRecipeCommands(publishRefused.receiver).map((command) => command.kind)).not.toContain('messages.send');
        expect(laneSends).toEqual([expect.objectContaining({ transport: 'messages.rtc', observe: 'rejected' })]);
        expect(toVerdictFacts(publishRefused.receiver)).toEqual([
            ['failure.kind', 'refused'],
            ['failure.reason', 'no-publish-grant'],
            ['attempts', 0]
        ]);
        // The cell's receiver opens no granted channel: only the snapshot's grant makes its send a granted one.
        expect(toNestedRecipeCommands(publishRefused.receiver).find((command) => command.kind === 'rtc.connect'))
            .not.toHaveProperty('rallar.messageSelector');
    });

    it('makes the publish-refused receiver subscribe-only and rowless whatever an earlier cell left, by the start state\'s own sequence', () => {
        const receiver = toGrantedRtcScenario('granted-rtc-publish-refused').receiver;
        const requests = toGrantRequests(toRecipeCommands({ ...toGrantedRtcScenario('granted-rtc-publish-refused') }, 'receiver'));
        const earlier = [NONE, SUBSCRIBE, PUBLISH, BOTH].flatMap((state) =>
            state.subscribe ? [{ ...state, row: false }, { ...state, row: true }] : [{ ...state, row: false }]
        );

        expect(receiver).toBeDefined();
        for (const state of earlier) {
            expect(toStateAfter(state, requests), JSON.stringify(state)).toEqual({ ...SUBSCRIBE, row: false });
        }
    });

    it('confirms a receipted granted publication over rtc to the one subscribed receiver, nobody outside it', () => {
        const { sender, receiver } = toGrantedRtcScenario('granted-rtc-receipted-delivered');

        expect(toReceiptCounts(sender)).toEqual({ expected: 1, confirmed: 1, outsideAudience: 0 });
        expect(toObservedStates(sender)).toEqual([['acknowledged']]);
        expect(toNestedRecipeCommands(receiver).some((command) => command.kind === 'wait' && command.match.payloadFields?.['data.transport'] === 'rtc')).toBe(
            true
        );
        expect(toNestedRecipeCommands(receiver).map((command) => command.kind)).toContain('messages.subscribe');
    });

    it('counts recipient-b, granted subscribe without an election, outside the receipt while the receiver confirms', () => {
        const { sender, receiver, recipientB } = toGrantedRtcScenario('granted-rtc-not-subscribed');
        const grants = toRequests(receiver).filter(({ request }) => request.path?.includes('/publication-grants/principal-charlie/grant/'));

        expect(toReceiptCounts(sender)).toEqual({ expected: 2, confirmed: 1, outsideAudience: 1 });
        expect(toObservedStates(sender)).toEqual([['acknowledged']]);
        expect(grants.map(({ request }) => request.body)).toEqual([
            { topicId: GRANTED_TOPIC_ID, publish: false, subscribe: true }
        ]);
        expect(toNestedRecipeCommands(recipientB).map((command) => command.kind)).not.toContain('messages.subscribe');
        // Its frame is admitted over RTC and, with the absence below, delivered nowhere on its page.
        expect(toOutcomeWaits(recipientB)).toEqual([
            `"typeId":"alm.conformance.rtc.granted-rtc-not-subscribed","carrier":"rtc","outcome":"committed","reason":"admitted"`
        ]);
        expect(toPublicationAbsences(recipientB)).toEqual(['publication']);
        expect(toNestedRecipeCommands(receiver).map((command) => command.kind)).toContain('messages.subscribe');
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'revokes the sender\'s publish after its first publication was confirmed, so the next one settles rejected no-publish-grant over %s',
        (carrier) => {
            const { sender, receiver } = toGrantedRtcScenarioOver('granted-rtc-revoked-publisher', carrier);
            const revoke = toRequests(receiver).find(({ commandId }) => commandId?.endsWith('-revoke-sender-p-request'));
            const refusal = toNestedRecipeCommands(sender).filter((command) =>
                command.kind === 'assert' && command.source.includes('-publication-2-observe.value.')
            );

            expect(revoke?.request.body).toEqual({ topicId: GRANTED_TOPIC_ID, publish: true, subscribe: false });
            expect(toStepIndex(receiver, '-received-publication-1')).toBeLessThan(toStepIndex(receiver, '-revoke-sender-p'));
            expect(toStepIndex(receiver, '-revoke-sender-p')).toBeLessThan(toStepIndex(receiver, '-cue-revoked'));
            expect(toReceiptCounts(sender)).toEqual({ expected: 1, confirmed: 1, outsideAudience: 0 });
            expect(toStepIndex(sender, '-cue-revoked-received')).toBeLessThan(toStepIndex(sender, '-publication-2-send'));
            expect(toObservedStates(sender)).toEqual([['acknowledged'], ['rejected']]);
            expect(refusal).toEqual([
                expect.objectContaining({ source: expect.stringMatching(/\.failure\.reason$/), expected: 'no-publish-grant' })
            ]);
            expect(toPublicationAbsences(receiver)).toEqual(['publication-2']);
        }
    );

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'granted-rtc-revoked-publisher: every page the revoke must reach waits for its applied revision after its cue instead of a fixed pause over %s',
        (carrier) => {
            const { sender, receiver } = toGrantedRtcScenarioOver('granted-rtc-revoked-publisher', carrier);
            const names = toNestedRecipeCommands(sender).map((command) => (command.commandId ?? '').replace(`${sender?.recipeId}-`, ''));
            const head = `{resultCache.${sender?.recipeId}-revoke-head-read.value.body.causalRevision`;

            expect(names.indexOf('cue-revoked-received')).toBeGreaterThan(-1);
            expect(names.slice(names.indexOf('cue-revoked-received') + 1, names.indexOf('cue-revoked-received') + 3))
                .toEqual(['revoke-head-read', 'revoke-head-applied']);
            expect(names.indexOf('revoke-head-applied')).toBeLessThan(names.findIndex((name) => name.startsWith('publication-2-')));
            expect(toNestedRecipeCommands(sender).find((command) => command.commandId === `${sender?.recipeId}-revoke-head-read`))
                .toMatchObject({ kind: 'http.request', request: { method: 'GET' } });
            expect(toNestedRecipeCommands(sender).find((command) => command.commandId === `${sender?.recipeId}-revoke-head-applied`))
                .toMatchObject({
                    kind: 'wait',
                    match: {
                        topic: 'rallar.browser.group_state.applied',
                        payloadMinimums: {
                            'data.groupRevision': `${head}.groupRevision}`,
                            'data.presenceRevision': `${head}.presenceRevision}`
                        },
                        sinceCommandIdPrefix: `${sender?.recipeId}-`
                    },
                    timeoutMs: 30_000
                });
            for (const recipe of [sender, receiver]) {
                expect(toNestedRecipeCommands(recipe).some((command) => command.commandId?.endsWith('-revoke-delta-margin')), recipe?.recipeId)
                    .toBe(false);
            }
            // The receiver wrote the revoke, and nothing it judges waits on its own page's snapshot.
            expect(toNestedRecipeCommands(receiver).some((command) => command.commandId?.includes('-revoke-head-'))).toBe(false);
        }
    );

    it('reshapes the room into a path before the sender publishes, and proves the publisher-only member never delivers', () => {
        const { sender, receiver, recipientB } = toGrantedRtcScenario('granted-rtc-relay-only');
        const topology = toRequests(receiver).filter(({ request }) => request.path?.includes('/topology/config/requests/'));

        expect(topology.map(({ request }) => [request.method, request.body])).toEqual([
            ['PUT', { config: { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 } }],
            ['DELETE', undefined]
        ]);
        expect(toStepIndex(receiver, '-start-grant-receiver-s-request')).toBeLessThan(toStepIndex(receiver, '-topology-tree'));
        // A cue reaches only a role that already listens, so the owner cues the start once the sender said it listens.
        expect(toStepIndex(sender, '-cue-ready-sent')).toBeLessThan(toStepIndex(sender, '-cue-start-received'));
        expect(toStepIndex(receiver, '-cue-ready-received')).toBeLessThan(toStepIndex(receiver, '-cue-start'));
        expect(toStepIndex(receiver, '-cue-recorded-received')).toBeLessThan(toStepIndex(receiver, '-topology-reset'));
        expect(toNestedRecipeCommands(sender).find((command) => command.kind === 'rtc.connect'))
            .toMatchObject({ readiness: { minReadyPeers: 1 } });
        expect(toStepIndex(sender, '-cue-start-received')).toBeLessThan(toStepIndex(sender, '-publish'));
        expect(toNestedRecipeCommands(receiver).some((command) => command.kind === 'wait' && command.match.payloadFields?.['data.transport'] === 'rtc')).toBe(
            true
        );
        // A publish-only leaf receives nothing on the frozen-audience multicast, so recipient-b waits for no admission.
        expect(toOutcomeWaits(recipientB)).toEqual([]);
        expect(toPublicationAbsences(recipientB)).toEqual(['publication']);
        expect(toNestedRecipeCommands(recipientB).map((command) => command.kind)).not.toContain('messages.subscribe');
        for (const recipe of [sender, receiver, recipientB]) {
            expect(toNestedRecipeCommands(recipe).filter((command) => command.kind === 'health'), recipe?.recipeId)
                .toEqual([expect.objectContaining({ commandId: `${recipe!.recipeId}-overlay-next-hops` })]);
        }
    });

    it('keeps the held publication and its successor alive for the receiver’s repair window', () => {
        const { sender, receiver } = toGrantedRtcScenario('granted-rtc-ordered-relay');
        const receive = toNestedRecipeCommands(receiver).find((command) => command.commandId?.endsWith('-received-p2'));
        if (receive?.kind !== 'wait' || receive.timeoutMs === undefined) {
            throw new Error('Missing repair wait or its deadline');
        }

        for (const index of [2, 3]) {
            const send = toNestedRecipeCommands(sender).find((command) => command.commandId?.endsWith(`-send-${index}`));
            if (send?.kind !== 'messages.send' || 'replayOnCarrier' in send) {
                throw new Error('Missing ordered publication');
            }
            expect(send.ttlMs).toBeGreaterThanOrEqual(receive.timeoutMs);
        }
    });

    it('publishes a minted receipted track over the path and holds p2 until its repair was dispatched, then releases it', () => {
        const { sender } = toGrantedRtcScenario('granted-rtc-ordered-relay');
        const prefix = 'alm-rtc-granted-rtc-ordered-relay-sender';
        const sends = toNestedRecipeCommands(sender).flatMap((command) =>
            command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.commandId?.startsWith(`${prefix}-send-`) === true
                ? [command]
                : []
        );

        expect(sends.map(({ commandId, topicId, payload, orderingKey, ack, reliability }) => ({ commandId, topicId, payload, orderingKey, ack, reliability })))
            .toEqual([1, 2, 3].map((index) => ({
                commandId: `${prefix}-send-${index}`,
                topicId: GRANTED_TOPIC_ID,
                payload: { marker: 'granted-rtc-ordered-relay', carrier: 'rtc', publication: `p${index}` },
                orderingKey: 'granted-rtc-ordered-relay',
                ack: 'all-logical-recipients',
                reliability: 'at-least-once'
            })));
        expect(sends.some((send) => 'seq' in send)).toBe(false);
        // The readiness probe rides no track and expects the receiver alone: recipient-b and the sender hold no subscribe.
        expect(toReceiptCounts(sender)).toEqual({ expected: 1, confirmed: 1, outsideAudience: 0 });
        const order = [
            '-cue-start-received',
            '-probe-ready',
            '-send-1',
            '-observe-acknowledged-1',
            '-assert-reached-1',
            '-hold-rtc',
            '-send-2',
            '-hold-message-2-rtc',
            '-release-rtc',
            '-send-3',
            '-repair-dispatch-2',
            '-release-message-2-rtc',
            '-cue-received-received',
            '-overlay-next-hops'
        ].map((suffix) => toStepIndex(sender, suffix));
        expect(order).toEqual(order.toSorted((left, right) => left - right));
        // `p1` reached the receiver before the hold: its receipt ended acknowledged, whichever next hops the layout drew.
        expect(toStepIndex(sender, '-hold-rtc')).toBe(toStepIndex(sender, '-assert-reached-1') + 1);
        expect(toNestedRecipeCommands(sender).find(({ commandId }) => commandId === `${prefix}-observe-acknowledged-1`)).toMatchObject({
            kind: 'messages.observe',
            handleId: 'alm-rtc-granted-rtc-ordered-relay-send-1',
            state: ['acknowledged']
        });
        expect(toNestedRecipeCommands(sender).find(({ commandId }) => commandId === `${prefix}-assert-reached-1`)).toMatchObject({
            kind: 'assert',
            source: `resultCache.${prefix}-observe-acknowledged-1.value.state`,
            operator: 'equals',
            expected: 'acknowledged'
        });
        expect(toNestedRecipeCommands(sender).some(({ commandId }) => commandId === `${prefix}-assert-sent-1`)).toBe(false);
        expect(toNestedRecipeCommands(sender).find(({ commandId }) => commandId === `${prefix}-repair-dispatch-2`)).toMatchObject({
            match: {
                topic: 'rallar.browser.alm.outbound_diagnostics',
                contains: `"msgId":"{resultCache.${prefix}-send-2.value.msgId}","typeId":"alm.conformance.rtc.granted-rtc-ordered-relay",` +
                    '"origin":"repair"'
            }
        });
        expect(toNestedRecipeCommands(sender).find(({ commandId }) => commandId === `${prefix}-release-message-2-rtc`)).toMatchObject({
            match: { msgId: `{resultCache.${prefix}-send-2.value.msgId}` },
            remaining: 0
        });
    });

    it('reads the receiver entered at p1 and never omitted on the track, over the path the relay-only cell draws', () => {
        const { sender, receiver, recipientB } = toGrantedRtcScenario('granted-rtc-ordered-relay');
        const prefix = 'alm-rtc-granted-rtc-ordered-relay-receiver';
        const track = `"trackKey":"granted-rtc-ordered-relay:{resultCache.${prefix}-received-p1.value.event.payload.senderId}:`;
        const step = (name: string) => toNestedRecipeCommands(receiver).find(({ commandId }) => commandId === `${prefix}-${name}`);

        for (const publication of ['p1', 'p2', 'p3']) {
            expect(step(`received-${publication}`), publication).toMatchObject({
                kind: 'wait',
                match: { equals: { marker: 'granted-rtc-ordered-relay', carrier: 'rtc', publication } }
            });
            expect(step(`received-${publication}`), publication).not.toHaveProperty('absent');
        }
        expect(step('entered-p1')).toMatchObject({
            match: {
                contains: track,
                payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'entered', 'data.priorSeq': 0 }
            }
        });
        expect(step('entered-p1')).not.toHaveProperty('absent');
        // Any prior: an omission of the held p2 would name whatever prior the sender recorded.
        expect(step('no-omitted')).toMatchObject({
            absent: true,
            match: { contains: track, payloadFields: { 'data.kind': 'ordering-position', 'data.status': 'omitted' } }
        });
        expect(step('no-omitted')).not.toHaveProperty(['match', 'payloadFields', 'data.priorSeq']);
        expect(toStepIndex(receiver, '-received-p3')).toBeLessThan(toStepIndex(receiver, '-cue-received'));
        expect(
            toRequests(receiver).filter(({ request }) => request.path?.includes('/topology/config/requests/'))
                .map(({ request }) => [request.method, request.body])
        ).toEqual([
            ['PUT', { config: { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 } }],
            ['DELETE', undefined]
        ]);
        expect(
            toRequests(receiver).filter(({ request }) => request.path?.includes('/publication-grants/principal-charlie/'))
                .map(({ request }) => request.body)
        ).toEqual([
            // The start state: recipient-b's `subscribe` revoked, then its `publish` granted.
            { topicId: GRANTED_TOPIC_ID, publish: false, subscribe: true },
            { topicId: GRANTED_TOPIC_ID, publish: true, subscribe: false }
        ]);
        expect(toPublicationAbsences(recipientB)).toEqual(['p1', 'p2', 'p3']);
        // The first absence's window for a late copy covers the others, which read the history alone.
        const [absenceWindow, ...historyReads] = toAbsenceTimeouts(recipientB);
        expect(absenceWindow).toBeGreaterThan(0);
        expect(historyReads).toEqual([0, 0]);
        expect(toNestedRecipeCommands(recipientB).map((command) => command.kind)).not.toContain('messages.subscribe');
        for (const recipe of [sender, receiver, recipientB]) {
            expect(toNestedRecipeCommands(recipe).filter((command) => command.kind === 'health'), recipe?.recipeId)
                .toEqual([expect.objectContaining({ commandId: `${recipe!.recipeId}-overlay-next-hops` })]);
        }
    });

    describe('the edge-ordered granted stream', () => {
        const key = 'granted-rtc-edge-order-stream';
        const typeId = `alm.conformance.rtc.${key}`;
        const toStep = (recipe: RallarBlackBoxTestRecipe | undefined, name: string) =>
            toNestedRecipeCommands(recipe).find(({ commandId }) => commandId === `${recipe!.recipeId}-${name}`);

        it('connects every page with its granted channel declared edge-ordered', () => {
            const { sender, receiver, recipientB } = toGrantedRtcScenario(key);

            for (const recipe of [sender, receiver, recipientB]) {
                expect(toStep(recipe, 'connect'), recipe?.recipeId).toMatchObject({
                    kind: 'rtc.connect',
                    rallar: { channelOrder: 'edge', messageSelector: { topicId: GRANTED_TOPIC_ID, access: 'granted' } }
                });
            }
        });

        it('starts the stream with a probe the receiver alone confirms, then sends four receipted publications that state no hop order', () => {
            const { sender } = toGrantedRtcScenario(key);
            const prefix = `alm-rtc-${key}-sender`;
            const sends = toNestedRecipeCommands(sender).flatMap((command) =>
                command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.commandId?.startsWith(`${prefix}-send-`) === true
                    ? [command]
                    : []
            );

            expect(toStep(sender, 'probe-entry')).toMatchObject({ kind: 'loop', until: 'first-success' });
            expect(toStep(sender, 'probe-entry-send')).toMatchObject({
                kind: 'messages.send',
                topicId: GRANTED_TOPIC_ID,
                payload: { marker: key, carrier: 'rtc', probe: 'probe-entry' }
            });
            expect(toReceiptCounts(sender)).toEqual({ expected: 1, confirmed: 1, outsideAudience: 0 });
            expect(sends.map(({ commandId, topicId, payload, ack, reliability }) => ({ commandId, topicId, payload, ack, reliability })))
                .toEqual([1, 2, 3, 4].map((index) => ({
                    commandId: `${prefix}-send-${index}`,
                    topicId: GRANTED_TOPIC_ID,
                    payload: { marker: key, carrier: 'rtc', publication: `p${index}` },
                    ack: 'all-logical-recipients',
                    reliability: 'at-least-once'
                })));
            for (const send of sends) {
                expect(send, send.commandId).not.toHaveProperty('orderingKey');
                expect(send, send.commandId).not.toHaveProperty('seq');
            }
        });

        it('holds p2 at the sender until p3 is acknowledged, and every publication ends acknowledged', () => {
            const { sender } = toGrantedRtcScenario(key);
            const prefix = `alm-rtc-${key}-sender`;
            const order = [
                '-probe-entry',
                '-cue-entered-received',
                '-send-1',
                '-assert-reached-1',
                '-hold-rtc',
                '-send-2',
                '-hold-message-2-rtc',
                '-release-rtc',
                '-send-3',
                '-observe-acknowledged-3',
                '-assert-reached-3',
                '-release-message-2-rtc',
                '-send-4',
                '-cue-received-received'
            ].map((suffix) => toStepIndex(sender, suffix));

            expect(order).toEqual(order.toSorted((left, right) => left - right));
            expect(toStep(sender, 'hold-message-2-rtc')).toMatchObject({
                kind: 'fault.inject',
                carrier: 'rtc',
                match: { msgId: `{resultCache.${prefix}-send-2.value.msgId}` },
                remaining: 'until-cleared'
            });
            expect(toStep(sender, 'release-message-2-rtc')).toMatchObject({
                match: { msgId: `{resultCache.${prefix}-send-2.value.msgId}` },
                remaining: 0
            });
            for (const index of [1, 2, 3, 4]) {
                expect(toStep(sender, `observe-acknowledged-${index}`), `p${index}`).toMatchObject({
                    kind: 'messages.observe',
                    handleId: `alm-rtc-${key}-send-${index}`,
                    state: ['acknowledged']
                });
                expect(toStep(sender, `assert-reached-${index}`), `p${index}`).toMatchObject({
                    kind: 'assert',
                    source: `resultCache.${prefix}-observe-acknowledged-${index}.value.state`,
                    operator: 'equals',
                    expected: 'acknowledged'
                });
            }
            expect(toStepIndex(sender, '-observe-acknowledged-2')).toBeGreaterThan(toStepIndex(sender, '-release-message-2-rtc'));
        });

        it('reads the receiver held the sender\'s overtaking p3 after its entry, then handed each publisher\'s stream over rtc in send order with no gap', () => {
            const { receiver } = toGrantedRtcScenario(key);
            const prefix = `alm-rtc-${key}-receiver`;
            const toOrdinal = (publication: string) => `resultCache.${prefix}-received-${publication}.value.event.history.ordinal`;
            const toAfterPairs = (recipe: RallarBlackBoxTestRecipe | undefined) =>
                toNestedRecipeCommands(recipe).flatMap((command) =>
                    command.kind === 'assert' && command.commandId?.includes('-after-') === true
                        ? [[command.commandId, command.source, command.operator, command.comparisonSource]]
                        : []
                );

            expect(toStep(receiver, 'received-probe-entry')).toMatchObject({
                kind: 'wait',
                match: { equals: { marker: key, carrier: 'rtc', probe: 'probe-entry' }, payloadFields: { 'data.transport': 'rtc' } }
            });
            expect(toStepIndex(receiver, '-received-probe-entry')).toBeLessThan(toStepIndex(receiver, '-cue-entered'));
            expect(toStep(receiver, 'cue-entered')).toMatchObject({ kind: 'messages.send', payload: { cue: 'entered' } });
            expect(toStep(receiver, 'held-overtaking-publication')).toMatchObject({
                kind: 'wait',
                match: {
                    kind: 'diagnostic',
                    topic: INBOUND_DIAGNOSTICS_TOPIC,
                    payloadFields: { 'data.kind': 'edge-order-arrival', 'data.outcome': 'held', 'data.typeId': typeId },
                    // Held behind the sender's p2, not recipient-b's stream at its entry.
                    contains: `"senderId":"{resultCache.${prefix}-received-probe-entry.value.event.payload.senderId}"`,
                    sinceCommandIdPrefix: `${prefix}-cue-entered`
                }
            });
            expect(toStep(receiver, 'held-overtaking-publication')).not.toHaveProperty('absent');
            for (const publication of ['p1', 'p2', 'p3', 'p4', 'b1', 'b2']) {
                expect(toStep(receiver, `received-${publication}`), publication).toMatchObject({
                    kind: 'wait',
                    match: { equals: { marker: key, carrier: 'rtc', publication }, payloadFields: { 'data.transport': 'rtc' } }
                });
                expect(toStep(receiver, `received-${publication}`), publication).not.toHaveProperty('absent');
            }
            expect(toAfterPairs(receiver)).toEqual(
                [['p2', 'p1'], ['p3', 'p2'], ['p4', 'p3'], ['b2', 'b1']].map(([later, earlier]) => [
                    `${prefix}-assert-${later}-after-${earlier}`,
                    toOrdinal(later!),
                    'gte',
                    toOrdinal(earlier!)
                ])
            );
            const order = [
                '-received-p4',
                '-assert-p4-after-p3',
                '-received-b1',
                '-received-b2',
                '-assert-b2-after-b1',
                '-no-order-gap'
            ].map((suffix) => toStepIndex(receiver, suffix));
            expect(order).toEqual(order.toSorted((left, right) => left - right));
            expect(toStep(receiver, 'no-order-gap')).toMatchObject({
                kind: 'wait',
                absent: true,
                match: { kind: 'diagnostic', payloadFields: { 'data.kind': 'edge-order-gap', 'data.typeId': typeId } }
            });
        });

        it('has recipient-b publish its own receipted b1 and b2 once the owner cued start, and record no message of the cell\'s type on the granted topic', () => {
            const { recipientB } = toGrantedRtcScenario(key);
            const prefix = `alm-rtc-${key}-recipient-b`;
            const sends = toNestedRecipeCommands(recipientB).flatMap((command) =>
                command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.commandId?.startsWith(`${prefix}-send-`) === true
                    ? [command]
                    : []
            );
            const order = [
                '-cue-start-received',
                '-probe-member',
                '-send-1',
                '-assert-reached-1',
                '-send-2',
                '-assert-reached-2',
                '-cue-received-received',
                '-absent-granted-arrival'
            ].map((suffix) => toStepIndex(recipientB, suffix));

            expect(order).toEqual(order.toSorted((left, right) => left - right));
            expect(toStep(recipientB, 'probe-member')).toMatchObject({ kind: 'loop', until: 'first-success' });
            expect(toStep(recipientB, 'probe-member-send')).toMatchObject({
                kind: 'messages.send',
                topicId: GRANTED_TOPIC_ID,
                payload: { marker: key, carrier: 'rtc', probe: 'probe-member' }
            });
            expect(toReceiptCounts(recipientB)).toEqual({ expected: 1, confirmed: 1, outsideAudience: 0 });
            expect(sends.map(({ commandId, topicId, payload, ack, reliability }) => ({ commandId, topicId, payload, ack, reliability })))
                .toEqual([1, 2].map((index) => ({
                    commandId: `${prefix}-send-${index}`,
                    topicId: GRANTED_TOPIC_ID,
                    payload: { marker: key, carrier: 'rtc', publication: `b${index}` },
                    ack: 'all-logical-recipients',
                    reliability: 'at-least-once'
                })));
            for (const send of sends) {
                expect(send, send.commandId).not.toHaveProperty('orderingKey');
            }
            for (const index of [1, 2]) {
                expect(toStep(recipientB, `observe-acknowledged-${index}`), `b${index}`).toMatchObject({
                    kind: 'messages.observe',
                    handleId: `${prefix}-send-${index}`,
                    state: ['acknowledged']
                });
                expect(toStep(recipientB, `assert-reached-${index}`), `b${index}`).toMatchObject({
                    source: `resultCache.${prefix}-observe-acknowledged-${index}.value.state`,
                    operator: 'equals',
                    expected: 'acknowledged'
                });
            }
            expect(toStep(recipientB, 'absent-granted-arrival')).toMatchObject({
                kind: 'wait',
                absent: true,
                match: { kind: 'message', payloadFields: { 'data.typeId': typeId, 'data.topicId': GRANTED_TOPIC_ID } }
            });
            expect(toStep(recipientB, 'absent-granted-arrival')).not.toHaveProperty(['match', 'equals']);
            expect(toNestedRecipeCommands(recipientB).map((command) => command.kind)).not.toContain('messages.subscribe');
        });
    });

    it('keeps the path cells\' topology commands as recorded', () => {
        const toTopologyCommand = (scenarioId: string, suffix: string): string => {
            const { receiver } = toGrantedRtcScenario(scenarioId);
            return JSON.stringify(toNestedRecipeCommands(receiver).find((command) => command.commandId?.endsWith(suffix) === true));
        };
        // Recorded at deeb93218, before the command moved beside the receipted relay-path cell; its meshParamK is 1
        // since a mesh parameter must stay below the degree limit.
        expect(toTopologyCommand('granted-rtc-relay-only', '-topology-tree')).toBe(
            '{"kind":"http.request","commandId":"alm-rtc-granted-rtc-relay-only-receiver-topology-tree","timeoutMs":5000,"request":{"method":"PUT","path":"/api/state/apps/app/workspaces/ws/groups/room-alm/topology/config/requests/alm-topology-{runtimeIdentity}-rtc-granted-rtc-relay-only-receiver-topology-tree","body":{"config":{"topologyKind":"tree","degreeLimit":2,"meshParamK":1}}},"response":{"body":"json","acceptedStatusCodes":[200]},"metadata":{"purpose":"The room owner\'s tree of the room\'s topology config."}}'
        );
        expect(toTopologyCommand('granted-rtc-relay-only', '-topology-reset')).toBe(
            '{"kind":"http.request","commandId":"alm-rtc-granted-rtc-relay-only-receiver-topology-reset","timeoutMs":5000,"request":{"method":"DELETE","path":"/api/state/apps/app/workspaces/ws/groups/room-alm/topology/config/requests/alm-topology-{runtimeIdentity}-rtc-granted-rtc-relay-only-receiver-topology-reset"},"response":{"body":"json","acceptedStatusCodes":[200]},"metadata":{"purpose":"The room owner\'s reset of the room\'s topology config."}}'
        );
        expect(toTopologyCommand('granted-rtc-ordered-relay', '-topology-tree')).toBe(
            '{"kind":"http.request","commandId":"alm-rtc-granted-rtc-ordered-relay-receiver-topology-tree","timeoutMs":5000,"request":{"method":"PUT","path":"/api/state/apps/app/workspaces/ws/groups/room-alm/topology/config/requests/alm-topology-{runtimeIdentity}-rtc-granted-rtc-ordered-relay-receiver-topology-tree","body":{"config":{"topologyKind":"tree","degreeLimit":2,"meshParamK":1}}},"response":{"body":"json","acceptedStatusCodes":[200]},"metadata":{"purpose":"The room owner\'s tree of the room\'s topology config."}}'
        );
        expect(toTopologyCommand('granted-rtc-ordered-relay', '-topology-reset')).toBe(
            '{"kind":"http.request","commandId":"alm-rtc-granted-rtc-ordered-relay-receiver-topology-reset","timeoutMs":5000,"request":{"method":"DELETE","path":"/api/state/apps/app/workspaces/ws/groups/room-alm/topology/config/requests/alm-topology-{runtimeIdentity}-rtc-granted-rtc-ordered-relay-receiver-topology-reset"},"response":{"body":"json","acceptedStatusCodes":[200]},"metadata":{"purpose":"The room owner\'s reset of the room\'s topology config."}}'
        );
    });
});

describe('the room rtc cells', () => {
    const MEMBERS_TOPIC_ID = 'room.alm-conformance';
    const toRoomRtcScenario = (scenarioId: string, carrier: AlmConformanceCarrier) => toGrantedRtcScenarioOver(scenarioId, carrier);
    /** The cell's own publications: every send but the cues, which ride WS on the members topic. */
    const toPublicationSends = (recipe: RallarBlackBoxTestRecipe | undefined) =>
        toNestedRecipeCommands(recipe).flatMap((command) =>
            command.kind === 'messages.send' && !('replayOnCarrier' in command) && command.carrier !== 'ws' ? [command] : []
        );
    const toRefusal = (scenarioKey: string, carrier: AlmConformanceCarrier, code: string) =>
        `"typeId":"alm.conformance.${carrier}.${scenarioKey}","carrier":"rtc","outcome":"unauthorized","reason":"unauthorized: ${code}"`;

    it('plans the three room frame proof cells three-agent over both carriers that lead with rtc, full-only, after the granted cells that keep the topology', () => {
        const keys = ['room-rtc-missing-proof', 'room-rtc-forged-sender', 'room-rtc-forged-ordered-sequence'];
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarios = createAlmConformanceRecipes(toConformanceInput(carrier));
            const room = scenarios.filter(({ scenarioId }) => scenarioId.startsWith('room-rtc-'));

            expect(room.map(({ scenarioKey }) => scenarioKey), carrier).toEqual(carrier === 'ws' ? [] : keys);
            expect(room.every(({ laneFamily, tags }) => laneFamily === 'three-agent' && tags.join() === 'full')).toBe(true);
            for (const scenario of room) {
                const sends = [scenario.sender, scenario.receiver, scenario.recipientB].flatMap(toPublicationSends);
                expect(sends.length, scenario.scenarioKey).toBeGreaterThan(0);
                expect(sends.every((send) => send.topicId === MEMBERS_TOPIC_ID && send.carrier === carrier)).toBe(true);
            }
        }
        const rtcKeys = createAlmConformanceRecipes(toConformanceInput('rtc')).map(({ scenarioKey }) => scenarioKey);
        expect(rtcKeys.indexOf('room-rtc-missing-proof')).toBe(rtcKeys.indexOf('granted-rtc-list-lane-roles') + 1);
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'strips the proof of an ack: none room send over %s, and both members drop it missing-proof and deliver nothing',
        (carrier) => {
            const scenario = toRoomRtcScenario('room-rtc-missing-proof', carrier);

            expect(toRewriteFaults(scenario.sender)).toEqual([
                ...toOwnKeyGate('sender'),
                expect.objectContaining({ action: { rewrite: 'strip-proof' }, remaining: 'until-cleared' }),
                expect.objectContaining({ action: { rewrite: 'strip-proof' }, remaining: 0 })
            ]);
            expect(toStepIndex(scenario.sender, '-own-key-release')).toBeLessThan(toStepIndex(scenario.sender, '-publish-send'));
            expect(toPublicationSends(scenario.sender)).toEqual([expect.objectContaining({ ack: 'none', reliability: 'best-effort' })]);
            expect(toPublicationSends(scenario.sender)[0]).not.toHaveProperty('orderingKey');
            for (const member of [scenario.receiver, scenario.recipientB]) {
                expect(toOutcomeWaits(member), member?.recipeId).toEqual([toRefusal('room-rtc-missing-proof', carrier, 'missing-proof')]);
                expect(toPublicationAbsences(member), member?.recipeId).toEqual(['publication']);
            }
        }
    );

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'forges an ack: none room send over %s as recipient-b, and both members drop it invalid-signature before its absence',
        (carrier) => {
            const scenario = toRoomRtcScenario('room-rtc-forged-sender', carrier);
            const rewrite = { forgeSender: { principal: CONFORMANCE_PRINCIPAL_IDS['recipient-b'] } };

            expect(toRewriteFaults(scenario.sender)).toEqual([
                ...toOwnKeyGate('sender'),
                expect.objectContaining({ action: { rewrite }, remaining: 'until-cleared' }),
                expect.objectContaining({ action: { rewrite }, remaining: 0 })
            ]);
            expect(toStepIndex(scenario.sender, '-own-key-release')).toBeLessThan(toStepIndex(scenario.sender, '-publish-send'));
            expect(toPublicationSends(scenario.sender)).toEqual([expect.objectContaining({ ack: 'none' })]);
            for (const member of [scenario.receiver, scenario.recipientB]) {
                expect(toOutcomeWaits(member), member?.recipeId).toEqual([toRefusal('room-rtc-forged-sender', carrier, 'invalid-signature')]);
                expect(toStepIndex(member, '-invalid-signature-outcome')).toBeLessThan(toStepIndex(member, '-absent-publication'));
            }
            expect(toStepIndex(scenario.recipientB, '-invalid-signature-outcome'))
                .toBeLessThan(toStepIndex(scenario.recipientB, '-cue-refused-received'));
        }
    );

    describe.each(['rtc', 'rtc-with-ws-fallback'] as const)('the forged ordered sequence over %s (S2)', (carrier) => {
        const scenario = toRoomRtcScenario('room-rtc-forged-ordered-sequence', carrier);
        const [origin] = toPublicationSends(scenario.sender);
        const forged = toPublicationSends(scenario.recipientB);

        it('has recipient-b forge the sender unsigned on the sender\'s track, asking no receipt, until the receiver refused one, then release and cue (D759)', () => {
            const rewrite = { forgeUnsignedSender: { principal: CONFORMANCE_PRINCIPAL_IDS.sender } };

            expect(toRewriteFaults(scenario.recipientB!)).toEqual([
                ...toOwnKeyGate('recipient-b'),
                expect.objectContaining({ action: { rewrite }, remaining: 'until-cleared' }),
                expect.objectContaining({ action: { rewrite }, remaining: 0 })
            ]);
            expect(toStepIndex(scenario.recipientB, '-own-key-release')).toBeLessThan(toStepIndex(scenario.recipientB, '-publish-send'));
            expect(forged).toEqual([expect.objectContaining({ ack: 'none', orderingKey: origin?.orderingKey })]);
            expect(forged[0]).not.toHaveProperty('seq');
            expect(toStepIndex(scenario.recipientB, '-rewrite-release'))
                .toBeLessThan(toStepIndex(scenario.recipientB, '-cue-released'));
        });

        it('has the sender send sequence 1 of its track asking a receiver receipt only after the release, and read it acknowledged', () => {
            expect(origin).toMatchObject({
                ack: 'receiver',
                reliability: 'at-least-once',
                seq: 1,
                orderingKey: `alm-${carrier}-room-rtc-forged-ordered-sequence`
            });
            expect(toRewriteFaults(scenario.sender)).toEqual(toOwnKeyGate('sender'));
            expect(toStepIndex(scenario.sender, '-own-key-release')).toBeLessThan(toStepIndex(scenario.sender, '-send-1'));
            expect(toStepIndex(scenario.sender, '-cue-released-received')).toBeLessThan(toStepIndex(scenario.sender, '-send-1'));
            expect(toNestedRecipeCommands(scenario.sender).find((command) => command.commandId?.endsWith('-assert-reached-1')))
                .toMatchObject({ expected: 'acknowledged' });
        });

        it('has the receiver refuse a forged copy for its missing proof and deliver none, then enter the origin\'s track at its copy, prior 0, with no omission', () => {
            const receiver = toNestedRecipeCommands(scenario.receiver);
            const positions = receiver.flatMap((command) =>
                command.kind === 'wait' && command.match.payloadFields?.['data.kind'] === 'ordering-position'
                    ? [[command.match.payloadFields['data.status'], command.match.payloadFields['data.priorSeq'], command.absent ?? false]]
                    : []
            );

            expect(toOutcomeWaits(scenario.receiver)).toEqual([
                toRefusal('room-rtc-forged-ordered-sequence', carrier, 'missing-proof'),
                expect.stringContaining(`"trackKey":"${origin?.orderingKey}:{resultCache.`),
                expect.stringContaining(`"trackKey":"${origin?.orderingKey}:{resultCache.`)
            ]);
            expect(toPublicationAbsences(scenario.receiver)).toEqual(['publication']);
            expect(positions).toEqual([['entered', 0, false], ['omitted', undefined, true]]);
            expect(toStepIndex(scenario.receiver, '-missing-proof-outcome'))
                .toBeLessThan(toStepIndex(scenario.receiver, '-received-origin'));
        });
    });
});

describe('a rewriting publisher\'s release', () => {
    /** Each cell whose publishing page releases a rewrite hold, with the role of that page and its recipe. */
    const toRewritingCells = (carrier: AlmConformanceCarrier) =>
        createAlmConformanceRecipes(toConformanceInput(carrier)).flatMap((scenario) =>
            scenario.roles.flatMap((role) => {
                const recipe = toAlmConformanceRoleRecipe(scenario, role);
                return toNestedRecipeCommands(recipe).some((command) => command.commandId?.endsWith('-rewrite-release'))
                    ? [{ scenario, publisher: role }]
                    : [];
            })
        );

    /** The roles whose undelivered cue the publisher waits for, in its recipe's order. */
    const toUndeliveredCueSenders = (recipe: RallarBlackBoxTestRecipe | undefined) =>
        toNestedRecipeCommands(recipe).flatMap((command) => {
            const sender = /-cue-(.+)-undelivered-received$/u.exec(command.commandId ?? '')?.[1];
            return sender === undefined ? [] : [sender];
        });

    const ROOM_RTC_PUBLISHERS = [
        'room-rtc-missing-proof:sender',
        'room-rtc-forged-sender:sender',
        'room-rtc-forged-ordered-sequence:recipient-b'
    ];

    it.each(
        [
            ['rtc', ['granted-rtc-missing-proof:sender', 'granted-rtc-forged-sender:sender', ...ROOM_RTC_PUBLISHERS]],
            ['rtc-with-ws-fallback', ROOM_RTC_PUBLISHERS]
        ] as const
    )(
        'over %s releases a hold in each cell that forges or strips a room frame, so the order below binds them all',
        (carrier, publishers) => {
            expect(toRewritingCells(carrier).map(({ scenario, publisher }) => `${scenario.scenarioKey}:${publisher}`))
                .toEqual(publishers);
        }
    );

    /**
     * A publication still queued when the publisher heard its cue writes its frames after the cue: run 47174166760
     * released the hold between the two frames of such a publication, and the receiver delivered the genuine one
     * inside its absence window. The hold must outlast every window that claims the publication's absence.
     */
    it.each(['rtc', 'rtc-with-ws-fallback'] as const)(
        'over %s holds until each member that claims the publication absent closed that window and cued so',
        (carrier) => {
            for (const { scenario, publisher } of toRewritingCells(carrier)) {
                const publisherRecipe = toAlmConformanceRoleRecipe(scenario, publisher);
                const watchers = scenario.roles.filter((role) => toPublicationAbsences(toAlmConformanceRoleRecipe(scenario, role)).includes('publication'));

                expect(watchers.length, scenario.scenarioKey).toBeGreaterThan(0);
                // A publisher waiting for a member that never cues would hold until its cue wait times out.
                expect(toUndeliveredCueSenders(publisherRecipe), scenario.scenarioKey).toEqual(watchers);
                for (const watcher of watchers) {
                    const watcherRecipe = toAlmConformanceRoleRecipe(scenario, watcher);
                    const cue = `-cue-${watcher}-undelivered`;

                    expect(toStepIndex(watcherRecipe, '-absent-publication'), `${scenario.scenarioKey} ${watcher}`)
                        .toBeLessThan(toStepIndex(watcherRecipe, cue));
                    expect(toStepIndex(publisherRecipe, `${cue}-received`), `${scenario.scenarioKey} ${watcher}`)
                        .toBeLessThan(toStepIndex(publisherRecipe, '-rewrite-release'));
                    expect(toStepIndex(publisherRecipe, '-publish'), scenario.scenarioKey)
                        .toBeLessThan(toStepIndex(publisherRecipe, `${cue}-received`));
                }
            }
        }
    );
});

describeDeclaredStartStates('granted-rtc-', GRANTED_RTC_START_STATES);

describe('topic-subscription-publications', () => {
    const step: AlmConformanceStepInput = {
        input: toConformanceInput('rtc'),
        scenarioId: 'granted-rtc-delivered',
        scenarioKey: 'granted-rtc-delivered',
        role: 'sender',
        roles: ['sender', 'receiver'],
        messages: {},
        connect: undefined
    };
    const toLoopSend = (commands: readonly RallarBlackBoxTestCommand[]) =>
        commands.flatMap((command) => command.kind === 'loop' ? command.commands : [])
            .find((command) => command.kind === 'messages.send');

    it('publishes until confirmed to the audience it names: a peer as a receipted notification, a principal list as a granted list', () => {
        const base = { step, name: 'p1', confirmations: 1, outsideAudience: 0, kind: 'publication' as const };

        const toPeer = toLoopSend(toPublishUntilConfirmedCommands({ ...base, audience: { toPeer: 'receiver' } }));
        expect(toPeer).toMatchObject({ toPeer: 'receiver', ack: 'receiver', purpose: 'notification' });

        const listed = toLoopSend(
            toPublishUntilConfirmedCommands({ ...base, audience: { recipientPrincipalIds: ['{principal:receiver}'] } })
        );
        expect(listed).toMatchObject({
            recipientPrincipalIds: ['{principal:receiver}'],
            ack: 'all-logical-recipients'
        });
        expect(listed).not.toHaveProperty('toPeer');
        expect(listed).not.toHaveProperty('purpose');
    });
});
