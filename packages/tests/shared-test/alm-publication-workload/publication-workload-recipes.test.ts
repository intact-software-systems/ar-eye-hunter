import { describe, expect, it } from 'vitest';

import { toPublicationWorkloadChurnerCycleCommandIds } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-churner-commands.ts';
import {
    createPublicationWorkloadRecipes,
    type PublicationWorkloadRoleRecipe,
    type PublicationWorkloadRoomRecipes
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { resolveLoopPlan } from '@shared-test/rallar-bb-test/loop/resolve-loop-plan.ts';
import {
    RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS,
    type RallarBlackBoxTestCommand,
    type RallarBlackBoxTestLoopCommand,
    type RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/mod.ts';

import { toNestedCommands } from '../to-nested-commands.ts';
import {
    CHURN_POINT,
    createChurnerRecipe,
    createRecipes,
    createRoles,
    createRooms,
    expectAdmittedRecipe,
    FILLER,
    FRAME_TYPE_ID,
    GROUP,
    ONE_CHURNER,
    POINT,
    QUARTER_LOSS,
    SIX_AGENT_CHURN_POINT,
    toCommandsAfterBarrier,
    WS_LOSS_POINT
} from './publication-workload-test-point.ts';

const SECOND_GROUP = { ...GROUP, groupId: 'workload-room-2' };

/** The loops at the top level of a recipe whose children send: a loop nested in another would be missing here. */
function toSendLoops(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestLoopCommand[] {
    return recipe.commands
        .filter((command) => command.kind === 'loop')
        .filter((loop) => loop.commands.some((child) => child.kind === 'messages.send'));
}

function toSoleSendLoop(recipe: RallarBlackBoxTestRecipe): RallarBlackBoxTestLoopCommand {
    const [loop, ...others] = toSendLoops(recipe);
    if (loop === undefined || others.length > 0) {
        throw new Error(`The recipe ${recipe.recipeId} must hold exactly one top-level loop of sends.`);
    }
    return loop;
}

function toFaultInjects(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return toNestedCommands(recipe.commands).filter((command) => command.kind === 'fault.inject');
}

function toBarrierIds(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    return recipe.commands.flatMap((command) => command.kind === 'barrier' ? [command.barrierId] : []);
}

/** The requests of a recipe that write: only the agent that creates the room's group has any. */
function toWriteRequests(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return recipe.commands.filter((command) => command.kind === 'http.request' && command.request.method !== 'GET');
}

describe('the recipes of one point of the publication workload family', () => {
    it('gives the publisher one loop of 60 frames 500 ms apart whose one child is the stamped live send, and has a subscriber count 57 copies and read their age', () => {
        const { publisher, subscriber } = createRecipes(POINT);

        const loop = toSoleSendLoop(publisher.recipe);
        expect(loop).toMatchObject({ count: 60, intervalMs: 500, continueOnFailure: true });
        expect(loop.commands).toEqual([{
            kind: 'messages.send',
            commandId: 'publication-workload-publisher-send',
            connection: 'publication-workload-publisher',
            carrier: 'rtc',
            roomRef: GROUP,
            topicId: 'room.publication-workload',
            typeId: FRAME_TYPE_ID,
            purpose: 'live',
            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
            resourceId: 'publication-workload',
            ttlMs: 5_000,
            payload: { seq: '{loop.iteration}', sentAtEpochMs: '{loop.atEpochMs}', pad: FILLER },
            // The harness's own budget for a send, not the frame's lifetime of 5,000 ms.
            timeoutMs: 10_000
        }]);
        expect(toNestedCommands(subscriber.recipe.commands).filter((command) => command.kind === 'messages.received'))
            .toEqual([{
                kind: 'messages.received',
                commandId: 'publication-workload-subscriber-received',
                connection: 'publication-workload-subscriber',
                typeId: FRAME_TYPE_ID,
                count: 57,
                ageFrom: 'sentAtEpochMs',
                windowMs: 5_000,
                timeoutMs: 6_000
            }]);
    });

    it.each(
        [
            { role: 'publisher', connection: 'publication-workload-publisher' },
            { role: 'subscriber', connection: 'publication-workload-subscriber' }
        ] as const
    )(
        'connects the $role once, under the connection its send or its count names, on the one typed channel of the frame',
        ({ role, connection }) => {
            const { recipe } = createRecipes(POINT)[role];

            const connects = recipe.commands.filter((command) => command.kind === 'rtc.connect');
            expect(connects).toHaveLength(1);
            expect(connects[0]).toMatchObject({ connection, transport: 'messages.rtc', roomRef: GROUP });
            expect(connects[0]?.rallar).toMatchObject({
                typeId: 'room.publication-workload.frame.v1',
                topicId: 'room.publication-workload'
            });
            expect(Object.keys(connects[0]?.rallar ?? {})).not.toContain('messageSelector');
            expect(Object.keys(connects[0]?.rallar ?? {})).not.toContain('messageTypeIds');
        }
    );

    it.each([true, 'admissions'] as const)(
        'has every subscriber\'s page, a churner\'s on each rejoin too, record the ALM diagnostics the point states: %s',
        (subscriberAlmDiagnostics) => {
            const toRecorded = (point: PublicationWorkloadParameters) =>
                Object.fromEntries(
                    createRoles(point).map(({ role, recipe }) => [
                        role,
                        toNestedCommands(recipe.commands).flatMap((command) => command.kind === 'rtc.connect' ? [command.rallar?.almDiagnostics] : [])
                    ])
                );

            expect(toRecorded({ ...CHURN_POINT, subscriberAlmDiagnostics })).toEqual({
                publisher: [false],
                subscriber: [subscriberAlmDiagnostics],
                'churning-subscriber': [subscriberAlmDiagnostics, subscriberAlmDiagnostics, subscriberAlmDiagnostics]
            });
            createRoles({ ...CHURN_POINT, subscriberAlmDiagnostics }).forEach(({ recipe }) => expectAdmittedRecipe(recipe));
        }
    );

    it('returns the issues of a point that breaks its bounds and builds no recipe, though sizing its payload would throw', () => {
        const created = createPublicationWorkloadRecipes({ ...POINT, participantCount: 1, payloadBytes: 10 });

        expect(created.right).toBeUndefined();
        expect(created.left?.map(({ path, code }) => ({ path, code }))).toEqual([
            { path: '$.participantCount', code: 'invalid-participant-count' },
            { path: '$.payloadBytes', code: 'payload-bytes-below-template-minimum' }
        ]);
    });

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'sends on %s, with no loss and under a seeded loss, on recipes the schema, the control validation and the preflight all admit',
        (carrier) => {
            for (const loss of [{ kind: 'none' } as const, QUARTER_LOSS]) {
                const { publisher, subscriber } = createRecipes({ ...POINT, carrier, loss });

                expectAdmittedRecipe(publisher.recipe);
                expectAdmittedRecipe(subscriber.recipe);
                expect(
                    toNestedCommands(publisher.recipe.commands).flatMap((command) =>
                        command.kind === 'messages.send' && 'carrier' in command ? [command.carrier] : []
                    )
                ).toEqual([carrier]);
            }
        }
    );

    it.each(['ws', 'rtc', 'rtc-with-ws-fallback'] as const)(
        'gives a point of two publishers on %s, with no loss and under a seeded loss, three recipes the schema, the control validation and the preflight all admit',
        (carrier) => {
            for (const loss of [{ kind: 'none' } as const, QUARTER_LOSS]) {
                const roles = createRoles({ ...POINT, publisherCount: 2, carrier, loss });

                expect(roles).toHaveLength(3);
                roles.forEach(({ recipe }) => expectAdmittedRecipe(recipe));
            }
        }
    );

    it('holds a quarter loss from seed 7 on a ws publisher\'s frames from before its first send until its stage holds none, and releases it under the same fault id', () => {
        const { publisher } = createRecipes(WS_LOSS_POINT);

        const window = toCommandsAfterBarrier(publisher.recipe, 'publication-workload-setup-complete');
        expect(window.map((command) => command.commandId)).toEqual([
            'publication-workload-publisher-loss-arm',
            'publication-workload-publisher-frames',
            'publication-workload-publisher-drain',
            'publication-workload-publisher-loss-release',
            'publication-workload-publisher-stats',
            'publication-workload-publisher-complete',
            'publication-workload-publisher-assert-accepted-sends',
            'publication-workload-publisher-assert-loss-acted'
        ]);
        const fault = {
            kind: 'fault.inject',
            faultId: 'publication-workload-loss',
            carrier: 'ws',
            match: { typeId: FRAME_TYPE_ID },
            action: { loss: { ratio: 0.25, seed: 7 } },
            timeoutMs: 3_000
        };
        expect(window[0]).toEqual({ ...fault, commandId: 'publication-workload-publisher-loss-arm', remaining: 'until-cleared' });
        expect(window[3]).toEqual({ ...fault, commandId: 'publication-workload-publisher-loss-release', remaining: 0 });
        // The release's own count of the sends its fault dropped, read once the stage holds nothing of the window.
        expect(window[7]).toEqual({
            kind: 'assert',
            commandId: 'publication-workload-publisher-assert-loss-acted',
            source: 'resultCache.publication-workload-publisher-loss-release.value.acted.drop',
            operator: 'gte',
            expected: 1
        });
        expect(toFaultInjects(publisher.recipe)).toEqual([window[0], window[3]]);
    });

    it.each(['rtc', 'rtc-with-ws-fallback'] as const)('arms the loss on rtc for an %s point', (carrier) => {
        const { publisher } = createRecipes({ ...WS_LOSS_POINT, carrier });

        expect(toFaultInjects(publisher.recipe).map((command) => 'carrier' in command ? command.carrier : undefined))
            .toEqual(['rtc', 'rtc']);
    });

    it('arms nothing on a subscriber, and nothing on a publisher of a point with no loss', () => {
        const { publisher, subscriber } = createRecipes(POINT);

        expect(toFaultInjects(createRecipes(WS_LOSS_POINT).subscriber.recipe)).toEqual([]);
        expect(toFaultInjects(publisher.recipe)).toEqual([]);
        expect(toFaultInjects(subscriber.recipe)).toEqual([]);
    });

    it('meets every role of a loss point at the same complete barrier, whose timeout holds the two fault steps', () => {
        const recipes = createRoles({ ...WS_LOSS_POINT, publisherCount: 2 }).map((role) => role.recipe);

        // Twice the 30,000 ms window for the loop, the 5,100 ms drain, the 3,000 ms stats read, and 3,000 ms for each of
        // the arm and the release.
        for (const recipe of recipes) {
            expect(
                recipe.commands.find((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-complete'),
                recipe.recipeId
            ).toMatchObject({ timeoutMs: 74_100 });
        }
    });

    it.each([
        {
            split: '3 agents with 1 publisher into that publisher and 2 subscribers',
            point: { participantCount: 3, publisherCount: 1 },
            roleAgents: [['publisher', 1], ['subscriber', 2]]
        },
        {
            split: '50 agents with 1 publisher into that publisher and 49 subscribers',
            point: { participantCount: 50, publisherCount: 1 },
            roleAgents: [['publisher', 1], ['subscriber', 49]]
        },
        {
            split: '3 agents with 2 publishers into one publisher, 1 joining publisher and 1 subscriber',
            point: { participantCount: 3, publisherCount: 2 },
            roleAgents: [['publisher', 1], ['publisher', 1], ['subscriber', 1]]
        },
        {
            split: '15 agents with 5 publishers into one publisher, 4 joining publishers and 10 subscribers',
            point: { participantCount: 15, publisherCount: 5 },
            roleAgents: [['publisher', 1], ['publisher', 4], ['subscriber', 10]]
        }
    ])(
        'splits $split: the first publisher alone writes the group, and every role waits for all the agents',
        ({ point, roleAgents }) => {
            const { participantCount } = point;
            const [publisher, ...joining] = createRoles({ ...POINT, ...point });

            expect([publisher, ...joining].map((role) => [role.kind, role.agentCount])).toEqual(roleAgents);
            expect(toWriteRequests(publisher.recipe)[0])
                .toMatchObject({ request: { body: { groupId: 'workload-room', maxMembers: participantCount } } });
            expect(joining.flatMap(({ recipe }) => toWriteRequests(recipe))).toEqual([]);
            for (const { recipe } of [publisher, ...joining]) {
                expect(recipe.commands.find((command) => command.kind === 'wait' && command.absent !== true))
                    .toMatchObject({ match: { payloadFields: { 'data.activeSessionCount': participantCount } } });
            }
        }
    );

    it('gives a point of two publishers a joining publisher: it writes no group, connects once a peer exists under the publisher\'s connection, and runs the first publisher\'s window, barrier and gate', () => {
        const [publisher, joiningPublisher, subscriber] = createRoles({ ...POINT, publisherCount: 2 });

        expect([publisher, joiningPublisher, subscriber].map((role) => role.recipe.recipeId)).toEqual([
            'publication-workload-room-1-publisher',
            'publication-workload-room-1-joining-publisher',
            'publication-workload-room-1-subscriber'
        ]);
        const joining = joiningPublisher.recipe;
        expect(toWriteRequests(joining)).toEqual([]);
        const connects = joining.commands.filter((command) => command.kind === 'rtc.connect');
        expect(connects).toHaveLength(1);
        expect(connects[0]).toMatchObject({
            commandId: 'publication-workload-publisher-connect',
            connection: 'publication-workload-publisher',
            readiness: { minReadyPeers: 1 }
        });
        // The publisher that writes the group connects before any peer exists, so its connect waits for none.
        expect(publisher.recipe.commands.find((command) => command.kind === 'rtc.connect')).not.toHaveProperty('readiness');
        expect(toBarrierIds(joining)).toEqual([
            'publication-workload-group-created',
            'publication-workload-connected',
            'publication-workload-setup-complete',
            'publication-workload-complete'
        ]);
        const window = toCommandsAfterBarrier(joining, 'publication-workload-setup-complete');
        expect(window.map((command) => command.commandId)).toEqual([
            'publication-workload-publisher-frames',
            'publication-workload-publisher-drain',
            'publication-workload-publisher-stats',
            'publication-workload-publisher-complete',
            'publication-workload-publisher-assert-accepted-sends'
        ]);
        // Each publisher's gate is its own stage's count against 95 % of its own 60 frames.
        expect(window[4]).toMatchObject({ operator: 'gte', expected: 57 });
        expect(window).toEqual(toCommandsAfterBarrier(publisher.recipe, 'publication-workload-setup-complete'));
        expect(joining.eventHistory).toBeUndefined();
    });

    it('runs in a second room the commands of the same point in that room alone, under recipe ids of its own', () => {
        const [first, second] = createRooms({ ...POINT, groups: [GROUP, SECOND_GROUP] });
        const [alone] = createRooms({ ...POINT, groups: [SECOND_GROUP] });
        const toRecipes = (room: PublicationWorkloadRoomRecipes): readonly RallarBlackBoxTestRecipe[] => room.roles.map((role) => role.recipe);

        expect([first.group, second.group]).toEqual([GROUP, SECOND_GROUP]);
        expect([first, second].flatMap(toRecipes).map(({ recipeId, name }) => ({ recipeId, name }))).toEqual([
            { recipeId: 'publication-workload-room-1-publisher', name: 'Publication workload room 1 publisher' },
            { recipeId: 'publication-workload-room-1-subscriber', name: 'Publication workload room 1 subscriber' },
            { recipeId: 'publication-workload-room-2-publisher', name: 'Publication workload room 2 publisher' },
            { recipeId: 'publication-workload-room-2-subscriber', name: 'Publication workload room 2 subscriber' }
        ]);
        expect(second.roles.map(({ kind, agentCount, recipe }) => ({ kind, agentCount, commands: recipe.commands })))
            .toEqual(alone.roles.map(({ kind, agentCount, recipe }) => ({ kind, agentCount, commands: recipe.commands })));
        expect(toSoleSendLoop(toRecipes(second)[0]).commands[0]).toMatchObject({ roomRef: SECOND_GROUP });
        // Each room's commands name its own group id and never the other's.
        expect(JSON.stringify(toRecipes(second).map((recipe) => recipe.commands))).not.toContain('"workload-room"');
        expect(JSON.stringify(toRecipes(first).map((recipe) => recipe.commands))).not.toContain('"workload-room-2"');
    });

    it('meets every role of both rooms at the same four barriers with the same timeouts', () => {
        const recipes = createRooms({ ...POINT, publisherCount: 2, groups: [GROUP, SECOND_GROUP] })
            .flatMap((room) => room.roles.map((role) => role.recipe));

        expect(recipes).toHaveLength(6);
        for (const recipe of recipes) {
            expect(
                recipe.commands.flatMap((command) => command.kind === 'barrier' ? [{ barrierId: command.barrierId, timeoutMs: command.timeoutMs }] : []),
                recipe.recipeId
            ).toEqual([
                { barrierId: 'publication-workload-group-created', timeoutMs: 45_000 },
                // A joining agent's connect: the SDK connect and the room join at 45,000 ms each with a 5,000 ms
                // margin, then its readiness of 45,000 ms and 650 ms for each of the room's 3 agents.
                { barrierId: 'publication-workload-connected', timeoutMs: 141_950 },
                // The 45,000 ms to settle and one held reshape of 60,000 ms.
                { barrierId: 'publication-workload-setup-complete', timeoutMs: 105_000 },
                // Twice the 30,000 ms window for the loop, the 5,100 ms drain and the 3,000 ms stats read.
                { barrierId: 'publication-workload-complete', timeoutMs: 68_100 }
            ]);
        }
    });

    it('gives the stretch rung of five rooms of ten ten recipes for its 50 agents, each one the schema, the control validation and the preflight admit', () => {
        const groups = ['a', 'b', 'c', 'd', 'e'].map((room) => ({ ...GROUP, groupId: `workload-room-${room}` }));
        const roles = createRooms({ ...POINT, groups, participantCount: 10 }).flatMap((room) => room.roles);

        expect(roles.map((role) => role.agentCount)).toEqual([1, 9, 1, 9, 1, 9, 1, 9, 1, 9]);
        expect(new Set(roles.map((role) => role.recipe.recipeId)).size).toBe(10);
        roles.forEach(({ recipe }) => expectAdmittedRecipe(recipe));
    });

    it('meets both roles at the same four barriers, in order, under command ids of their own', () => {
        const { publisher, subscriber } = createRecipes(POINT);

        const barrierIds = [
            'publication-workload-group-created',
            'publication-workload-connected',
            'publication-workload-setup-complete',
            'publication-workload-complete'
        ];
        expect(toBarrierIds(publisher.recipe)).toEqual(barrierIds);
        expect(toBarrierIds(subscriber.recipe)).toEqual(barrierIds);
        const publisherCommandIds = toNestedCommands(publisher.recipe.commands).map((command) => command.commandId);
        const subscriberCommandIds = toNestedCommands(subscriber.recipe.commands).map((command) => command.commandId);
        expect(publisherCommandIds.filter((commandId) => subscriberCommandIds.includes(commandId))).toEqual([]);
    });

    it('starts the window at the setup-complete barrier: the publisher sends, drains and reads its stats, a subscriber waits at the complete barrier through all of it, and keeps its whole inbound log', () => {
        const { publisher, subscriber } = createRecipes(POINT);

        // Twice the 30,000 ms window for the loop, the 5,100 ms drain and the 3,000 ms stats read.
        const completeBarrier = { kind: 'barrier', barrierId: 'publication-workload-complete', timeoutMs: 68_100 };
        const publisherWindow = toCommandsAfterBarrier(publisher.recipe, 'publication-workload-setup-complete');
        expect(publisherWindow.map((command) => command.commandId)).toEqual([
            'publication-workload-publisher-frames',
            'publication-workload-publisher-drain',
            'publication-workload-publisher-stats',
            'publication-workload-publisher-complete',
            'publication-workload-publisher-assert-accepted-sends'
        ]);
        expect(publisherWindow[3]).toMatchObject(completeBarrier);
        // The stage's own count of the values it handed to a carrier, against 95 % of 60 frames.
        expect(publisherWindow[4]).toEqual({
            kind: 'assert',
            commandId: 'publication-workload-publisher-assert-accepted-sends',
            source: 'resultCache.publication-workload-publisher-stats.value.rallar.alm.publication.counters.admitted',
            operator: 'gte',
            expected: 57
        });
        expect(toCommandsAfterBarrier(subscriber.recipe, 'publication-workload-setup-complete')[0])
            .toMatchObject(completeBarrier);
        expect(subscriber.recipe.eventHistory).toEqual({ mode: 'full' });
    });
});

describe('the frame limit of the family against the loop\'s own limit', () => {
    it('fills the loop\'s expansion limit exactly at 2,000 frames, because the loop holds one send per frame', () => {
        const loop = toSoleSendLoop(createRecipes({ ...POINT, windowMs: 1_000_000 }).publisher.recipe);

        expect(loop.commands).toHaveLength(1);
        expect(loop.count).toBe(RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxExpandedCommands);
        expect(resolveLoopPlan({ ...loop, commandId: 'frames' }).right?.plannedCommandCount)
            .toBe(RALLAR_BLACK_BOX_TEST_COMPOSITE_LIMITS.maxExpandedCommands);
        expect(resolveLoopPlan({ ...loop, commandId: 'frames', count: 2_001 }).left?.error?.code)
            .toBe('RALLAR_BLACK_BOX_LOOP_LIMIT_EXCEEDED');
        expect(createPublicationWorkloadRecipes({ ...POINT, windowMs: 1_000_500 }).left?.map((issue) => issue.code))
            .toEqual(['frame-count-above-limit']);
    });
});

function toCompleteBarrierTimeouts(roles: readonly PublicationWorkloadRoleRecipe[]): readonly (number | undefined)[] {
    return roles.map(({ recipe }) =>
        recipe.commands.find((command) => command.kind === 'barrier' && command.barrierId === 'publication-workload-complete')
            ?.timeoutMs
    );
}

/** A recipe's commands with the complete barrier's timeout left out, the one value churn changes for a stable role. */
function withoutCompleteTimeout(recipe: RallarBlackBoxTestRecipe): readonly RallarBlackBoxTestCommand[] {
    return recipe.commands.map((command) =>
        command.kind === 'barrier' && command.barrierId === 'publication-workload-complete'
            ? { ...command, timeoutMs: 0 }
            : command
    );
}

/** The cycle's commands of the churner in the order it runs them. */
function toCycleCommandIds(cycle: number): readonly string[] {
    return ['present', 'leave', 'absent', 'connect', 'audience-ready', 'layout-accepted']
        .map((step) => `publication-workload-subscriber-cycle-${cycle}-${step}`);
}

describe('the recipes of a point whose subscribers churn', () => {
    it.each([
        { point: 'one-room-churn', parameters: CHURN_POINT, stable: 1, churning: 1 },
        { point: 'six-agent-churn', parameters: SIX_AGENT_CHURN_POINT, stable: 3, churning: 2 }
    ])(
        'gives the $point point its publisher, its stable subscribers and its churning subscribers, the churners a subscriber\'s kind',
        ({ parameters, stable, churning }) => {
            const roles = createRoles(parameters);

            expect(roles.map(({ kind, role, agentCount, recipe }) => ({ kind, role, agentCount, recipeId: recipe.recipeId })))
                .toEqual([
                    { kind: 'publisher', role: 'publisher', agentCount: 1, recipeId: 'publication-workload-room-1-publisher' },
                    { kind: 'subscriber', role: 'subscriber', agentCount: stable, recipeId: 'publication-workload-room-1-subscriber' },
                    {
                        kind: 'subscriber',
                        role: 'churning-subscriber',
                        agentCount: churning,
                        recipeId: 'publication-workload-room-1-churning-subscriber'
                    }
                ]);
            expect(roles[2].recipe.name).toBe('Publication workload room 1 churning subscriber');
            expect(roles[2].recipe.eventHistory).toEqual({ mode: 'full' });
        }
    );

    it('names each role of a point with no churn by its own role, and gives it no churning subscriber', () => {
        expect(createRoles({ ...POINT, publisherCount: 2, participantCount: 4 }).map(({ role }) => role))
            .toEqual(['publisher', 'joining-publisher', 'subscriber']);
    });

    it('has the churner run two cycles after the setup-complete barrier, each a stay, a leave, an absence, a rejoin and its settling, and then count like a subscriber', () => {
        const window = toCommandsAfterBarrier(createChurnerRecipe(CHURN_POINT), 'publication-workload-setup-complete');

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
        expect(window.filter((command) => command.kind === 'barrier')).toHaveLength(1);
        expect(window.slice(0, 3)).toEqual([
            {
                kind: 'wait',
                commandId: 'publication-workload-subscriber-cycle-1-present',
                match: { kind: 'diagnostic', topic: 'rallar.black-box.alm.pause' },
                absent: true,
                timeoutMs: 6_000
            },
            // The page's leave runs under the SDK's 45,000 ms, and the close gets a 1,000 ms margin above it.
            { kind: 'close', commandId: 'publication-workload-subscriber-cycle-1-leave', timeoutMs: 46_000 },
            {
                kind: 'wait',
                commandId: 'publication-workload-subscriber-cycle-1-absent',
                match: { kind: 'diagnostic', topic: 'rallar.black-box.alm.pause' },
                absent: true,
                timeoutMs: 3_000
            }
        ]);
    });

    it('rejoins under the setup\'s own member connect, on the subscriber\'s connection, and leaves the room on every close', () => {
        const recipe = createChurnerRecipe(CHURN_POINT);
        const connects = recipe.commands.filter((command) => command.kind === 'rtc.connect');

        expect(connects.map((command) => command.commandId)).toEqual([
            'publication-workload-subscriber-connect',
            'publication-workload-subscriber-cycle-1-connect',
            'publication-workload-subscriber-cycle-2-connect'
        ]);
        for (const connect of connects) {
            expect({ ...connect, commandId: undefined }).toEqual({ ...connects[0], commandId: undefined });
        }
        expect(connects[0]).toMatchObject({
            connection: 'publication-workload-subscriber',
            transport: 'messages.rtc',
            roomRef: GROUP,
            readiness: { minReadyPeers: 1 },
            rallar: { restoreSession: true, leaveRoomOnClose: true, typeId: FRAME_TYPE_ID, topicId: 'room.publication-workload' }
        });
        // A stable subscriber's connect keeps the page's own setting, which a headless worker sets to stay in the room.
        expect(createRecipes(CHURN_POINT).subscriber.recipe.commands.find((command) => command.kind === 'rtc.connect')?.rallar)
            .not.toHaveProperty('leaveRoomOnClose');
    });

    it('waits after each rejoin for an audience of every agent, read only from the events since that cycle\'s connect', () => {
        const window = toCommandsAfterBarrier(createChurnerRecipe(SIX_AGENT_CHURN_POINT), 'publication-workload-setup-complete');

        expect(window.filter((command) => command.kind === 'wait' && command.absent !== true)).toEqual([1, 2].map((cycle) => ({
            kind: 'wait',
            commandId: `publication-workload-subscriber-cycle-${cycle}-audience-ready`,
            timeoutMs: 45_000,
            match: {
                kind: 'diagnostic',
                topic: 'rallar.browser.formation.changed',
                payloadFields: {
                    'data.roomRef.applicationId': GROUP.applicationId,
                    'data.roomRef.workspaceId': GROUP.workspaceId,
                    'data.roomRef.groupId': GROUP.groupId,
                    'data.activeSessionCount': 6
                },
                sinceCommandIdPrefix: `publication-workload-subscriber-cycle-${cycle}-connect`
            }
        })));
    });

    it('names each cycle\'s leave, rejoin and accepted-layout gate by the ids a caller reads the cycle\'s times from', () => {
        const commandIds = toNestedCommands(createChurnerRecipe(CHURN_POINT).commands).map((command) => command.commandId);

        for (const cycle of [1, 2]) {
            const ids = toPublicationWorkloadChurnerCycleCommandIds('publication-workload-subscriber', cycle, 'membership');
            expect(ids).toEqual({
                leave: `publication-workload-subscriber-cycle-${cycle}-leave`,
                rejoin: `publication-workload-subscriber-cycle-${cycle}-connect`,
                ready: `publication-workload-subscriber-cycle-${cycle}-layout-accepted`
            });
            expect(commandIds).toEqual(expect.arrayContaining(Object.values(ids)));
        }
    });

    it('gates each rejoin on an accepted layout read by its own cycle\'s result ids, and on no stable one', () => {
        const window = toCommandsAfterBarrier(createChurnerRecipe(CHURN_POINT), 'publication-workload-setup-complete');
        const gate = window.find((command) => command.commandId === 'publication-workload-subscriber-cycle-2-layout-accepted');

        expect(gate?.kind).toBe('loop');
        expect(gate?.kind === 'loop' ? gate.commands.map((command) => command.kind === 'assert' ? command.source : command.commandId) : [])
            .toEqual([
                'publication-workload-subscriber-cycle-2-layout-accepted-readiness',
                'resultCache.publication-workload-subscriber-cycle-2-layout-accepted:i{loop.iteration}:c1:' +
                'publication-workload-subscriber-cycle-2-layout-accepted-readiness.value.acceptedHeldSinceEpochMs'
            ]);
        // The ready point is the accepted layout: no cycle waits out a re-plan for a stable one.
        expect(toNestedCommands(window).filter((command) => command.commandId?.includes('-cycle-') && command.commandId.includes('layout-stable')))
            .toEqual([]);
    });

    it.each([
        // floor(6,000 / 500) = 12 frames of one publisher are sent before the first leave, and 12 of 12 reach 0.95.
        { point: 'one publisher', parameters: CHURN_POINT, count: 12 },
        // 12 frames of each of two publishers are 24, and 23 of 24 reach 0.95.
        { point: 'two publishers', parameters: { ...CHURN_POINT, participantCount: 4, publisherCount: 2 }, count: 23 },
        // Seed 7 drops 1, 2, 8 and 12 of the first 12 frames on ws: 8 remain, and 8 of 8 reach 0.95.
        { point: 'one publisher on ws under a quarter loss', parameters: { ...WS_LOSS_POINT, churn: ONE_CHURNER }, count: 8 },
        { point: 'one publisher on rtc under a quarter loss', parameters: { ...CHURN_POINT, loss: QUARTER_LOSS }, count: 12 },
        // floor(400 / 500) = 0 frames are sure to be sent before a leave 400 ms into the window, so none is owed.
        { point: 'one publisher that leaves within one interval', parameters: { ...CHURN_POINT, churn: { ...ONE_CHURNER, presentMs: 400 } }, count: 0 }
    ])('has the churner of $point count the frames it is owed before its first leave, under the guards of a stable subscriber', ({ parameters, count }) => {
        const { subscriber } = createRecipes(parameters);
        const counts = toCommandsAfterBarrier(createChurnerRecipe(parameters), 'publication-workload-complete');
        const stableCounts = toCommandsAfterBarrier(subscriber.recipe, 'publication-workload-complete');

        expect(counts[0]).toEqual({ ...stableCounts[0], count });
        expect(counts.slice(1)).toEqual(stableCounts.slice(1));
    });

    it('meets every role at the complete barrier under a timeout that holds the churner\'s two cycles, the longest timeline of the room', () => {
        // A cycle: 6,000 ms present, a 46,000 ms leave, 3,000 ms absent, a connect of 95,000 ms and a readiness of
        // 45,000 + 3 x 650 = 46,950 ms, a 45,000 ms audience wait and a 10,000 ms accepted-layout gate: 251,950 ms. Two
        // of them are 503,900 ms, above the publisher's 68,100 ms.
        expect(toCompleteBarrierTimeouts(createRoles(CHURN_POINT))).toEqual([503_900, 503_900, 503_900]);
    });

    it('keeps the commands of the publisher and of a stable subscriber, but for the complete barrier\'s timeout, those of the point with no churn', () => {
        const churning = createRecipes(SIX_AGENT_CHURN_POINT);
        const still = createRecipes({ ...SIX_AGENT_CHURN_POINT, churn: { kind: 'none' } });

        expect(withoutCompleteTimeout(churning.publisher.recipe)).toEqual(withoutCompleteTimeout(still.publisher.recipe));
        expect(withoutCompleteTimeout(churning.subscriber.recipe)).toEqual(withoutCompleteTimeout(still.subscriber.recipe));
    });

    it.each([
        { point: 'three agents with one churner', parameters: CHURN_POINT },
        { point: 'six agents with two churners', parameters: SIX_AGENT_CHURN_POINT },
        { point: 'a ws point under a seeded loss with one churner', parameters: { ...WS_LOSS_POINT, churn: ONE_CHURNER } },
        { point: 'an rtc point under a seeded loss with one churner', parameters: { ...CHURN_POINT, loss: QUARTER_LOSS } }
    ])('gives $point recipes the schema, the control validation and the preflight all admit', ({ parameters }) => {
        const roles = createRoles(parameters);

        expect(roles.map(({ role }) => role)).toEqual(['publisher', 'subscriber', 'churning-subscriber']);
        roles.forEach(({ recipe }) => expectAdmittedRecipe(recipe));
    });
});
