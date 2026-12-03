import { describe, expect, it } from 'vitest';

import { toPublicationWorkloadChurnerCycleCommandIds } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-churner-commands.ts';
import {
    createPublicationWorkloadRecipes,
    resolvePublicationWorkloadPrincipals,
    type PublicationWorkloadRoleRecipe
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { distributedRecipePreflight } from '@shared-test/rallar-bb-test/distributed-recipe-preflight/distributed-recipe-preflight.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/mod.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toNestedCommands } from '../to-nested-commands.ts';
import {
    GRANTED_POINT,
    GRANTED_ROOM_PRINCIPAL_IDS,
    QUARTER_LOSS,
    toCommandsAfterBarrier
} from './publication-workload-test-point.ts';

/** One of the granted room's two subscribers churns its election twice: 6 s subscribed, 3 s not, in a 45 s window. */
const SUBSCRIPTION_CHURN_POINT: PublicationWorkloadParameters = {
    ...GRANTED_POINT,
    windowMs: 45_000,
    churn: { kind: 'cycles', of: 'subscription', churnersPerRoom: 1, cycleCount: 2, presentMs: 6_000, absentMs: 3_000 }
};

function createRolesOf(parameters: PublicationWorkloadParameters): readonly PublicationWorkloadRoleRecipe[] {
    const created = createPublicationWorkloadRecipes(parameters);
    if (created.right === undefined) {
        throw new Error(`The point is not valid: ${JSON.stringify(created.left)}`);
    }
    return resolvePublicationWorkloadPrincipals(created.right, [GRANTED_ROOM_PRINCIPAL_IDS]).rooms[0].roles;
}

function toRecipe(parameters: PublicationWorkloadParameters, role: string): RallarBlackBoxTestRecipe {
    const found = createRolesOf(parameters).find((candidate) => candidate.role === role);
    if (found === undefined) {
        throw new Error(`The room holds no ${role}.`);
    }
    return found.recipe;
}

function expectRecipeAdmitted(recipe: RallarBlackBoxTestRecipe): void {
    expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe)).toEqual({ ok: true, errors: [] });
    expect(toNestedCommands(recipe.commands).map((command) => validateRallarBlackBoxTestCommand(command)))
        .toEqual(toNestedCommands(recipe.commands).map(() => ({ ok: true })));
    expect(distributedRecipePreflight(recipe).errors).toEqual([]);
}

function toCycleCommandIds(cycle: number): readonly string[] {
    const prefix = `publication-workload-subscriber-cycle-${cycle}`;
    return [`${prefix}-present`, `${prefix}-leave`, `${prefix}-assert-lapsed`, `${prefix}-absent`, `${prefix}-subscribe`];
}

describe('the recipes of a point whose subscribers churn their election', () => {
    it('hands out the granted room of five with one of its two subscribers churning, in the order of the roles', () => {
        expect(createRolesOf(SUBSCRIPTION_CHURN_POINT).map(({ role, kind, agentCount }) => ({ role, kind, agentCount })))
            .toEqual([
                { role: 'publisher', kind: 'publisher', agentCount: 1 },
                { role: 'subscriber', kind: 'subscriber', agentCount: 1 },
                { role: 'churning-subscriber', kind: 'subscriber', agentCount: 1 },
                { role: 'unsubscribed-holder', kind: 'excluded', agentCount: 1 },
                { role: 'non-holder', kind: 'excluded', agentCount: 1 }
            ]);
    });

    it('grants the churner subscribe and has it subscribe before the window as a stable subscriber does, on a connect that stays in the room', () => {
        const stable = toRecipe(SUBSCRIPTION_CHURN_POINT, 'subscriber');
        const churner = toRecipe(SUBSCRIPTION_CHURN_POINT, 'churning-subscriber');
        const setupOf = (recipe: RallarBlackBoxTestRecipe) =>
            recipe.commands.slice(
                0,
                recipe.commands.findIndex((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-setup-complete') + 1
            );

        expect(setupOf(churner)).toEqual(setupOf(stable));
        expect(churner.commands.find((command) => command.kind === 'rtc.connect')?.rallar).not.toHaveProperty('leaveRoomOnClose');
        // Agents 2 and 3 subscribe: the stable subscriber and the churner.
        expect(JSON.stringify(toRecipe(SUBSCRIPTION_CHURN_POINT, 'publisher'))).toContain('/publication-grants/principal-3/grant/');
    });

    it('has the churner run two cycles after the setup-complete barrier, each a stay, an unsubscribe that ends lapsed, an absence and a subscribe until active, and then count like a subscriber', () => {
        const window = toCommandsAfterBarrier(toRecipe(SUBSCRIPTION_CHURN_POINT, 'churning-subscriber'), 'publication-workload-setup-complete');

        expect(window.map((command) => command.commandId)).toEqual([
            ...toCycleCommandIds(1),
            ...toCycleCommandIds(2),
            'publication-workload-subscriber-complete',
            'publication-workload-subscriber-received',
            'publication-workload-subscriber-assert-every-copy-aged',
            'publication-workload-subscriber-assert-ages-cover-copies',
            'publication-workload-subscriber-assert-copies-within-frames',
            'publication-workload-subscriber-stats'
        ]);
        expect(window.slice(1, 3)).toEqual([
            {
                kind: 'messages.unsubscribe',
                commandId: 'publication-workload-subscriber-cycle-1-leave',
                connection: 'publication-workload-subscriber',
                subscriptionId: 'publication-workload',
                timeoutMs: 5_000
            },
            {
                kind: 'assert',
                commandId: 'publication-workload-subscriber-cycle-1-assert-lapsed',
                source: 'resultCache.publication-workload-subscriber-cycle-1-leave.value.status',
                operator: 'equals',
                expected: 'lapsed',
                timeoutMs: 5_000
            }
        ]);
        expect(window[4]).toMatchObject({
            kind: 'loop',
            until: 'first-success',
            commands: [
                {
                    kind: 'messages.subscribe',
                    commandId: 'publication-workload-subscriber-cycle-1-subscribe-election',
                    connection: 'publication-workload-subscriber',
                    subscriptionId: 'publication-workload'
                },
                { kind: 'assert', commandId: 'publication-workload-subscriber-cycle-1-assert-subscribed', expected: 'active' }
            ]
        });
        expect(toNestedCommands(window).filter((command) => command.kind === 'close' || command.kind === 'rtc.connect'))
            .toEqual([]);
    });

    it('names each cycle\'s unsubscribe and subscribe by the ids a caller reads the cycle\'s times from: the subscribe both returns and readies', () => {
        const commandIds = toNestedCommands(toRecipe(SUBSCRIPTION_CHURN_POINT, 'churning-subscriber').commands)
            .map((command) => command.commandId);

        for (const cycle of [1, 2]) {
            const ids = toPublicationWorkloadChurnerCycleCommandIds('publication-workload-subscriber', cycle, 'subscription');
            expect(ids).toEqual({
                leave: `publication-workload-subscriber-cycle-${cycle}-leave`,
                rejoin: `publication-workload-subscriber-cycle-${cycle}-subscribe`,
                ready: `publication-workload-subscriber-cycle-${cycle}-subscribe`
            });
            expect(commandIds).toEqual(expect.arrayContaining(Object.values(ids)));
        }
    });

    it('has the churner count the 12 frames sent before its first unsubscribe, as a membership churner does', () => {
        const [count] = toCommandsAfterBarrier(toRecipe(SUBSCRIPTION_CHURN_POINT, 'churning-subscriber'), 'publication-workload-complete');

        expect(count).toMatchObject({ kind: 'messages.received', count: 12 });
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'gives a subscription churn point on %s, with no loss and under a seeded loss, recipes the schema, the control validation and the preflight all admit',
        (carrier) => {
            for (const loss of [{ kind: 'none' } as const, QUARTER_LOSS]) {
                const roles = createRolesOf({ ...SUBSCRIPTION_CHURN_POINT, carrier, loss });

                expect(roles).toHaveLength(5);
                roles.forEach(({ recipe }) => expectRecipeAdmitted(recipe));
            }
        }
    );
});
