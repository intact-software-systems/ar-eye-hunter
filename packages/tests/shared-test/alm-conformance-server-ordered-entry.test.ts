import { describe, expect, it } from 'vitest';

import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-roles.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestRecipe
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { formatJsonSchemaValidationErrors, validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';

const PREFIX = 'alm-ws-server-ordered-entry';
const CUES = `${PREFIX}-cues`;

function toWriteRequestId(n: number): string {
    return `alm-conformance-{runtimeIdentity}-ws-server-ordered-entry-sender-profile-${n}`;
}

function readServerOrderedEntry(): AlmConformanceScenario {
    const scenario = createAlmConformanceRecipes(toConformanceInput('ws'))
        .find((candidate) => candidate.scenarioId === 'server-ordered-entry');
    if (scenario === undefined) {
        throw new Error('The ws cell builds no server-ordered-entry scenario.');
    }
    return scenario;
}

function findCommand(recipe: RallarBlackBoxTestRecipe, commandId: string): RallarBlackBoxTestCommand {
    const command = recipe.commands.find((candidate) => candidate.commandId === commandId);
    if (command === undefined) {
        throw new Error(`Missing ${commandId}.`);
    }
    return command;
}

describe('ALM server-ordered-entry cell', () => {
    it('runs over ws only, as a full cell of the same-principal family', () => {
        for (const carrier of ALM_CONFORMANCE_CARRIERS) {
            const scenarioIds = createAlmConformanceRecipes(toConformanceInput(carrier)).map(({ scenarioId }) => scenarioId);
            expect(scenarioIds.includes('server-ordered-entry'), carrier).toBe(carrier === 'ws');
        }
        const scenario = readServerOrderedEntry();
        expect(scenario).toMatchObject({
            scenarioKey: 'server-ordered-entry',
            roles: ALM_CONFORMANCE_SAME_PRINCIPAL_ROLES,
            laneFamily: 'same-principal'
        });
        expect(scenario.tags).toEqual(['full']);
        expect(findCommand(scenario.sibling!, `${PREFIX}-sibling-connect`)).toMatchObject({
            kind: 'rtc.connect',
            transport: 'messages.ws',
            rallar: { messageSelector: { topicId: 'client-state.event' } }
        });
    });

    it('writes the principal three times under distinct request ids, each once the sender received the one before it', () => {
        const sender = readServerOrderedEntry().sender;
        const writes = sender.commands.flatMap((command) =>
            command.kind === 'http.request' && command.request.path?.includes('/principal/') === true ? [command.request.path] : []
        );
        expect(writes).toEqual(
            [1, 2, 3].map((n) => `/api/state/apps/app/workspaces/ws/clients/{auth.clientId}/principal/requests/${toWriteRequestId(n)}`)
        );
        for (const n of [1, 2, 3]) {
            expect(findCommand(sender, `${PREFIX}-sender-profile-${n}`)).toMatchObject({
                kind: 'http.request',
                request: {
                    method: 'PUT',
                    body: { username: '{auth.username}', displayName: `server-ordered-entry ${n}`, status: 'active', roles: ['black-box'] }
                },
                response: { body: 'json', acceptedStatusCodes: [200, 201] }
            });
            expect(findCommand(sender, `${PREFIX}-sender-profile-${n}-arrived`)).toMatchObject({
                kind: 'wait',
                match: {
                    kind: 'message',
                    payloadFields: { 'data.topicId': 'client-state.event', 'data.payload.principalId': 'principal-alice' },
                    payloadPath: 'data.payload.requestId',
                    contains: `-ws-server-ordered-entry-sender-profile-${n}`
                }
            });
        }
        const body = sender.commands.map(({ commandId }) => commandId?.replace(`${PREFIX}-sender-`, ''));
        expect(body.slice(body.indexOf('profile-1'), body.indexOf('profile-3-arrived') + 1)).toEqual([
            'profile-1',
            'profile-1-arrived',
            'profile-2',
            'profile-2-arrived',
            'profile-3',
            'profile-3-arrived'
        ]);
        expect(sender.commands.filter((command) => command.kind === 'wait' && command.absent === true).map(({ commandId }) => commandId))
            .toEqual([`${PREFIX}-sender-no-stale`]);
    });

    it('waits on the principal\'s own pages for the last write\'s copy, its entry at prior 0 on the sender principal track from the page\'s history, and no stale copy; the sender above seq 1', () => {
        const scenario = readServerOrderedEntry();
        const expectations = [
            ['sender', scenario.sender, { aboveFirstSeq: true }],
            ['sibling', scenario.sibling!, { aboveFirstSeq: false }]
        ] as const;
        for (const [role, recipe, entry] of expectations) {
            const names = ['profile-3-arrived', 'entered', 'no-stale'].map((name) => `${PREFIX}-${role}-${name}`);
            const aboveFirst = `${PREFIX}-${role}-entered-above-first`;
            const ids = recipe.commands.map(({ commandId }) => commandId);
            const entryCommands = ids.slice(ids.indexOf(names[0]), ids.indexOf(names[2]) + 1);
            expect(entryCommands, role).toEqual(entry.aboveFirstSeq ? [names[0], names[1], aboveFirst, names[2]] : names);
            const arrival = `resultCache.${names[0]}.value.event.payload`;
            expect(findCommand(recipe, names[0]!), role).toEqual({
                kind: 'wait',
                commandId: names[0],
                match: {
                    kind: 'message',
                    topic: 'rallar.browser.ws.message',
                    connection: role === 'sender' ? 'sender' : 'receiver',
                    payloadFields: {
                        'data.topicId': 'client-state.event',
                        'data.payload.principalId': 'principal-alice'
                    },
                    payloadPath: 'data.payload.requestId',
                    contains: '-ws-server-ordered-entry-sender-profile-3',
                    sinceCommandIdPrefix: `${PREFIX}-${role}-`
                },
                timeoutMs: 27_000
            });
            expect(findCommand(recipe, names[1]!), role).toEqual({
                kind: 'wait',
                commandId: names[1],
                match: {
                    kind: 'diagnostic',
                    topic: 'rallar.browser.alm.inbound_diagnostics',
                    payloadPath: 'data',
                    contains: `"trackKey":"{${arrival}.contextId}:{${arrival}.senderId}:`,
                    payloadFields: {
                        'data.kind': 'ordering-position',
                        'data.status': 'entered',
                        'data.priorSeq': 0
                    }
                },
                timeoutMs: 27_000,
                // Only the session's first entry on the track carries prior 0, in whichever cell of the family first connected.
                metadata: { historyFrom: 'page' }
            });
            if (entry.aboveFirstSeq) {
                // The principal's track carries every earlier lane connect of it on the same API, so only "above 1" is stable.
                expect(findCommand(recipe, aboveFirst), role).toEqual({
                    kind: 'assert',
                    commandId: aboveFirst,
                    source: `resultCache.${names[1]}.value.event.payload.data.seq`,
                    operator: 'gt',
                    expected: 1,
                    timeoutMs: 2_000
                });
            }
            expect(findCommand(recipe, names[2]!), role).toEqual({
                kind: 'wait',
                commandId: names[2],
                match: {
                    kind: 'diagnostic',
                    topic: 'rallar.browser.alm.inbound_diagnostics',
                    payloadPath: 'data',
                    payloadFields: {
                        'data.kind': 'admission-outcome',
                        'data.typeId': 'client-state.event',
                        'data.reason': 'Ordering runtime rejected message as stale'
                    },
                    sinceCommandIdPrefix: `${PREFIX}-${role}-`
                },
                absent: true,
                timeoutMs: 5_000
            });
        }
    });

    it('cues the receiver once the sender\'s last write reached the sender\'s own page and its entry was judged', () => {
        const ids = readServerOrderedEntry().sender.commands.map(({ commandId }) => commandId);
        const written = ids.slice(ids.indexOf(`${PREFIX}-sender-no-stale`) + 1, ids.indexOf(`${CUES}-sender-cue-written-sent`) + 1);
        expect(written).toEqual([`${CUES}-sender-cue-written`, `${CUES}-sender-cue-written-sent`]);
    });

    it('holds the receiver, a co-member of another principal, to no client-state event of the sender principal across the cell', () => {
        const receiver = readServerOrderedEntry().receiver;
        const body = receiver.commands.map(({ commandId }) => commandId);
        const cueListen = body.indexOf(`${CUES}-receiver-cue-listen`);
        expect(body.slice(cueListen, cueListen + 4)).toEqual([
            `${CUES}-receiver-cue-listen`,
            `${CUES}-receiver-cue-listen-sent`,
            `${CUES}-receiver-cue-written-received`,
            `${PREFIX}-receiver-no-sender-event`
        ]);
        expect(findCommand(receiver, `${PREFIX}-receiver-no-sender-event`)).toEqual({
            kind: 'wait',
            commandId: `${PREFIX}-receiver-no-sender-event`,
            match: {
                kind: 'message',
                topic: 'rallar.browser.ws.message',
                connection: 'receiver',
                payloadFields: {
                    'data.topicId': 'client-state.event',
                    'data.payload.principalId': 'principal-alice'
                },
                payloadPath: 'data.payload.requestId',
                contains: '-ws-server-ordered-entry-sender-profile-',
                // The sender's writes precede the cue the receiver waited for, so the absence reads the cell's history.
                sinceCommandIdPrefix: `${PREFIX}-receiver-`
            },
            absent: true,
            timeoutMs: 5_000
        });
        expect(body.filter((commandId) => commandId?.includes('-entered') || commandId?.includes('profile-'))).toEqual([]);
    });

    it('no wait on a principal-scoped track names an absolute seq', () => {
        const scenario = readServerOrderedEntry();
        const seqConstraints = [scenario.sender, scenario.receiver, scenario.sibling!].flatMap((recipe) =>
            recipe.commands.flatMap((command) => {
                if (command.kind === 'wait') {
                    const fields = Object.entries({ ...command.match.payloadFields, ...command.match.payloadMinimums });
                    return fields.filter(([path]) => /seq$/i.test(path)).map(([path, value]) => `${command.commandId} ${path}=${value}`);
                }
                return command.kind === 'assert' && /seq$/i.test(command.source)
                    ? [`${command.commandId} ${command.operator} ${command.expected}`]
                    : [];
            })
        );

        expect(seqConstraints.toSorted()).toEqual([
            `${PREFIX}-sender-entered data.priorSeq=0`,
            `${PREFIX}-sender-entered-above-first gt 1`,
            `${PREFIX}-sibling-entered data.priorSeq=0`
        ]);
        expect(seqConstraints.filter((constraint) => constraint.includes('data.seq'))).toEqual([]);
    });

    it('validates every command against the recipe schema and the control protocol', () => {
        const scenario = readServerOrderedEntry();
        for (const recipe of [scenario.sender, scenario.receiver, scenario.sibling!]) {
            const validated = validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe);
            expect(validated.ok, validated.ok ? undefined : formatJsonSchemaValidationErrors(validated.errors)).toBe(true);
            for (const command of recipe.commands) {
                const accepted = validateRallarBlackBoxTestCommand(command);
                expect(accepted.ok, accepted.ok ? command.commandId : accepted.error).toBe(true);
            }
        }
    });
});
