import { describe, expect, it } from 'vitest';

import { PUBLICATION_WORKLOAD_EXCLUDED_ROLES } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-excluded-figures.ts';
import {
    createPublicationWorkloadRecipes,
    resolvePublicationWorkloadPrincipals,
    toPublicationWorkloadCommandPrefix,
    type PublicationWorkloadRoleRecipe
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-topic.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { distributedRecipePreflight } from '@shared-test/rallar-bb-test/distributed-recipe-preflight/distributed-recipe-preflight.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/mod.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toNestedCommands } from '../to-nested-commands.ts';
import {
    GRANTED_POINT,
    GRANTED_ROOM_PRINCIPAL_IDS,
    GROUP,
    POINT,
    QUARTER_LOSS
} from './publication-workload-test-point.ts';

const GROUP_PATH = '/api/state/apps/workload-app/workspaces/workload-workspace/groups/workload-room';

function createGrantedRoles(parameters: PublicationWorkloadParameters): readonly PublicationWorkloadRoleRecipe[] {
    const created = createPublicationWorkloadRecipes(parameters);
    if (created.right === undefined) {
        throw new Error(`The point is not valid: ${JSON.stringify(created.left)}`);
    }
    return resolvePublicationWorkloadPrincipals(created.right, [GRANTED_ROOM_PRINCIPAL_IDS]).rooms[0].roles;
}

function toRoleRecipe(roles: readonly PublicationWorkloadRoleRecipe[], role: string): RallarBlackBoxTestRecipe {
    const found = roles.find((candidate) => candidate.role === role);
    if (found === undefined) {
        throw new Error(`The room holds no ${role}: ${roles.map((candidate) => candidate.role).join(', ')}`);
    }
    return found.recipe;
}

/** The commands from the connected barrier to the settling's accepted-layout gate, both left out. */
function toGrantedStretch(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    const start = recipe.commands.findIndex((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-connected');
    const end = recipe.commands.findIndex((command) => command.commandId?.endsWith('-layout-accepted') === true);
    return recipe.commands.slice(start + 1, end);
}

function expectRecipeAdmitted(recipe: RallarBlackBoxTestRecipe): void {
    expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe)).toEqual({ ok: true, errors: [] });
    expect(toNestedCommands(recipe.commands).map((command) => validateRallarBlackBoxTestCommand(command)))
        .toEqual(toNestedCommands(recipe.commands).map(() => ({ ok: true })));
    expect(distributedRecipePreflight(recipe).errors).toEqual([]);
}

describe('the recipes of a point on the granted topic', () => {
    it('hands out a room of five as its publisher, its two subscribers, its unsubscribed holder and its non-holder', () => {
        expect(createGrantedRoles(GRANTED_POINT).map(({ role, kind, agentCount }) => ({ role, kind, agentCount })))
            .toEqual([
                { role: 'publisher', kind: 'publisher', agentCount: 1 },
                { role: 'subscriber', kind: 'subscriber', agentCount: 2 },
                { role: 'unsubscribed-holder', kind: 'excluded', agentCount: 1 },
                { role: 'non-holder', kind: 'excluded', agentCount: 1 }
            ]);
    });

    it('has the publisher, once every member connected, grant itself publish, both subscribers and the unsubscribed holder subscribe, and the non-holder nothing', () => {
        const publisher = toRoleRecipe(createGrantedRoles(GRANTED_POINT), 'publisher');
        const grants = toGrantedStretch(publisher).filter((command) => command.kind === 'http.request');
        const toGrant = (slot: number, principalId: string, permissions: Readonly<Record<string, boolean>>) => ({
            kind: 'http.request',
            commandId: `publication-workload-publisher-grant-agent-${slot}`,
            timeoutMs: 5_000,
            request: {
                method: 'POST',
                path: `${GROUP_PATH}/publication-grants/${principalId}/grant/requests/` +
                    `publication-workload-grant-{runtimeIdentity}-agent-${slot}`,
                body: { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, ...permissions }
            },
            response: { body: 'json', acceptedStatusCodes: [200] },
            metadata: { purpose: `The room owner grants agent ${slot} of the room on the granted topic.`, group: GROUP }
        });

        expect(grants.slice(0, 4)).toEqual([
            // The publisher's own principal is its session's: the grant names it as the page resolves it.
            toGrant(1, '{auth.clientId}', { publish: true, subscribe: false }),
            toGrant(2, 'principal-2', { publish: false, subscribe: true }),
            toGrant(3, 'principal-3', { publish: false, subscribe: true }),
            toGrant(4, 'principal-4', { publish: false, subscribe: true })
        ]);
        expect(JSON.stringify(publisher)).not.toContain('principal-5');
    });

    it('has every role meet at the grants-written barrier once the publisher granted, then read the room head and wait until its page applied it, before the setup-complete barrier', () => {
        for (const { kind, recipe } of createGrantedRoles(GRANTED_POINT)) {
            const stretch = toGrantedStretch(recipe);
            const barrierAt = stretch.findIndex((command) => command.kind === 'barrier');
            const prefix = `publication-workload-${kind}`;

            expect(stretch[barrierAt]).toMatchObject({
                commandId: `${prefix}-grants-written`,
                barrierId: 'publication-workload-grants-written'
            });
            expect(stretch.slice(0, barrierAt).every((command) => command.kind === 'wait' || command.kind === 'http.request'))
                .toBe(true);
            expect(stretch[barrierAt + 1]).toMatchObject({
                kind: 'http.request',
                commandId: `${prefix}-grants-read`,
                request: { method: 'GET', path: GROUP_PATH }
            });
            expect(stretch[barrierAt + 2]).toMatchObject({
                kind: 'wait',
                commandId: `${prefix}-grants-applied`,
                match: {
                    topic: 'rallar.browser.group_state.applied',
                    payloadMinimums: {
                        'data.groupRevision': `{resultCache.${prefix}-grants-read.value.body.causalRevision.groupRevision}`,
                        'data.presenceRevision': `{resultCache.${prefix}-grants-read.value.body.causalRevision.presenceRevision}`
                    }
                }
            });
        }
    });

    it('waits for every grant before the barrier: its timeout holds the publisher\'s four requests', () => {
        const barriers = createGrantedRoles(GRANTED_POINT).map(({ recipe }) => toGrantedStretch(recipe).find((command) => command.kind === 'barrier'));

        expect(barriers.map((barrier) => barrier?.timeoutMs)).toEqual([20_000, 20_000, 20_000, 20_000]);
    });

    it('has a subscriber subscribe until its election is active, after its page applied the grants and before the setup-complete barrier; no other role subscribes', () => {
        const roles = createGrantedRoles(GRANTED_POINT);
        const subscriberStretch = toGrantedStretch(toRoleRecipe(roles, 'subscriber'));

        expect(subscriberStretch.at(-1)).toEqual({
            kind: 'loop',
            commandId: 'publication-workload-subscriber-subscribe',
            until: 'first-success',
            count: 360,
            intervalMs: 250,
            durationMs: 90_000,
            timeoutMs: 95_000,
            commands: [
                {
                    kind: 'messages.subscribe',
                    commandId: 'publication-workload-subscriber-subscribe-election',
                    connection: 'publication-workload-subscriber',
                    subscriptionId: 'publication-workload',
                    timeoutMs: 5_000
                },
                {
                    kind: 'assert',
                    commandId: 'publication-workload-subscriber-assert-subscribed',
                    source: 'resultCache.publication-workload-subscriber-subscribe:i{loop.iteration}:c1:' +
                        'publication-workload-subscriber-subscribe-election.value.status',
                    operator: 'equals',
                    expected: 'active',
                    timeoutMs: 5_000
                }
            ]
        });
        for (const { role, recipe } of roles.filter((candidate) => candidate.role !== 'subscriber')) {
            expect(toNestedCommands(recipe.commands).filter((command) => command.kind === 'messages.subscribe'), role)
                .toEqual([]);
        }
    });

    it('connects every role on the granted topic as granted, sends on it, and turns ALM diagnostics on for the two excluded roles alone', () => {
        const roles = createGrantedRoles(GRANTED_POINT);

        for (const { role, kind, recipe } of roles) {
            const [connect] = recipe.commands.filter((command) => command.kind === 'rtc.connect');
            expect(connect?.connection, role).toBe(`publication-workload-${kind}`);
            expect(connect?.rallar, role).toMatchObject({
                typeId: 'room.publication-workload.frame.v1',
                topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID,
                messageSelector: { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, access: 'granted' },
                almDiagnostics: kind === 'excluded'
            });
        }
        const sends = toNestedCommands(toRoleRecipe(roles, 'publisher').commands)
            .filter((command) => command.kind === 'messages.send');
        expect(sends.map((send) => 'topicId' in send ? send.topicId : undefined))
            .toEqual([PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID]);
    });

    it('has an excluded role prove its page records ALM diagnostics before the setup-complete barrier, and keep its whole event history', () => {
        for (const role of ['unsubscribed-holder', 'non-holder']) {
            const recipe = toRoleRecipe(createGrantedRoles(GRANTED_POINT), role);

            expect(toGrantedStretch(recipe).at(-1), role).toEqual({
                kind: 'wait',
                commandId: 'publication-workload-excluded-diagnostics-on',
                match: {
                    kind: 'diagnostic',
                    connection: 'publication-workload-excluded',
                    topic: 'rallar.browser.connect.phase_completed',
                    payloadFields: { 'data.phase': 'rallar-connect', 'data.almDiagnostics': true }
                },
                timeoutMs: 0
            });
            expect(recipe.eventHistory, role).toEqual({ mode: 'full' });
        }
    });

    it('names every principal of a room by its agent\'s place in it, so a run substitutes each room\'s own, and refuses a room it is not given', () => {
        const created = createPublicationWorkloadRecipes({ ...GRANTED_POINT, groups: [GROUP, { ...GROUP, groupId: 'workload-room-2' }] });
        const recipes = created.right!;
        const second = ['principal-6', 'principal-7', 'principal-8', 'principal-9', 'principal-10'];

        expect(JSON.stringify(recipes.rooms[0].roles[0].recipe)).toContain('/publication-grants/{principal:agent-2}/grant/');
        const resolved = resolvePublicationWorkloadPrincipals(recipes, [GRANTED_ROOM_PRINCIPAL_IDS, second]);
        expect(JSON.stringify(resolved.rooms[1].roles[0].recipe)).toContain('/publication-grants/principal-7/grant/');
        expect(JSON.stringify(resolved.rooms[1].roles[0].recipe)).not.toContain('principal-2');
        expect(() => resolvePublicationWorkloadPrincipals(recipes, [GRANTED_ROOM_PRINCIPAL_IDS])).toThrow(
            'Expected the principal ids of each of the 2 rooms, one for each of its 5 agents.'
        );
    });

    it('leaves a point on the room topic with no placeholder to resolve, and resolves it to itself', () => {
        const recipes = createPublicationWorkloadRecipes(POINT).right!;

        expect(resolvePublicationWorkloadPrincipals(recipes, [['a', 'b', 'c']])).toEqual(recipes);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'gives a granted point on %s, with no loss and under a seeded loss, recipes the schema, the control validation and the preflight all admit',
        (carrier) => {
            for (const loss of [{ kind: 'none' } as const, QUARTER_LOSS]) {
                const roles = createGrantedRoles({ ...GRANTED_POINT, carrier, loss });

                expect(roles).toHaveLength(4);
                roles.forEach(({ recipe }) => expectRecipeAdmitted(recipe));
            }
        }
    );

    it('gives a granted point of two publishers a joining publisher that the publisher grants publish', () => {
        const roles = createGrantedRoles({ ...GRANTED_POINT, publisherCount: 2 });
        const grants = toGrantedStretch(toRoleRecipe(roles, 'publisher'))
            .filter((command) => command.kind === 'http.request' && command.request.method === 'POST');

        expect(roles.map(({ role }) => role)).toEqual(['publisher', 'joining-publisher', 'subscriber', 'unsubscribed-holder', 'non-holder']);
        expect(grants.map((grant) => grant.kind === 'http.request' ? grant.request.body : undefined)).toEqual([
            { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, publish: true, subscribe: false },
            { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, publish: true, subscribe: false },
            { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, publish: false, subscribe: true },
            { topicId: PUBLICATION_WORKLOAD_GRANTED_TOPIC_ID, publish: false, subscribe: true }
        ]);
        expectRecipeAdmitted(toRoleRecipe(roles, 'joining-publisher'));
    });

    it('names its excluded roles once, as the roles of kind excluded a granted room hands out, whose stats carry the kind\'s prefix', () => {
        const excluded = createGrantedRoles(GRANTED_POINT).filter(({ kind }) => kind === 'excluded');

        expect(excluded.map(({ role }) => role)).toEqual([...PUBLICATION_WORKLOAD_EXCLUDED_ROLES]);
        expect(toPublicationWorkloadCommandPrefix('excluded')).toBe('publication-workload-excluded');
        for (const { recipe } of excluded) {
            expect(recipe.commands.map((command) => command.commandId)).toContain('publication-workload-excluded-stats');
        }
    });
});
