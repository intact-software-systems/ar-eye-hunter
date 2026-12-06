import { describe, expect, it } from 'vitest';

import { RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES } from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import { RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES } from '@shared/api/rallar-validation.ts';
import { RALLAR_CRDT_ROOM_TOPIC_ID, RALLAR_CRDT_UPDATE_TYPE_ID } from '@shared/crdt/crdt-types.ts';
import { computeUtf8ByteLength } from '@shared/encoding/compute-utf8-byte-length.ts';

import { ALM_CONFORMANCE_CARRIERS, type AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    createAlmConformanceRecipes,
    type AlmConformanceScenario
} from '@shared-test/rallar-bb-test/conformance/alm/create-alm-conformance-recipes.ts';
import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import type { RallarBlackBoxTestCommand, RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { createDefaultRallarBlackBoxTestRuntime } from '@shared-test/rallar-bb-test/runtime/create-rallar-black-box-test-runtime.ts';

import { toConformanceInput } from './alm-conformance-test-input.ts';
import { toNestedCommands } from './to-nested-commands.ts';

const GRANTED_TOPIC_ID = 'room.alm-conformance-granted';
const ROOM_SCOPED_TOPIC_ID = 'app.alm-conformance-room-scoped';
const PROLOGUE = ['ensure-group', 'ensure-member', 'connect'] as const;
const EPILOGUE = ['stats'] as const;

/** Written by hand from the dispatch's refusal, never read from the matrix: a cell that drifts from it fails here. */
const REFUSED_WITHOUT_ATTEMPT = { state: 'rejected', attempts: 0 } as const;

function requireCell(scenarioId: string, carrier: AlmConformanceCarrier): AlmConformanceScenario {
    const cell = createAlmConformanceRecipes(toConformanceInput(carrier)).find((scenario) => scenario.scenarioId === scenarioId);
    if (cell === undefined) {
        throw new Error(`The catalogue holds no ${scenarioId} over ${carrier}.`);
    }
    return cell;
}

function toCommandNames(recipe: RallarBlackBoxTestRecipe): readonly string[] {
    const prefix = `${recipe.recipeId}-`;
    return recipe.commands.map((command) => (command.commandId ?? '').replace(prefix, ''));
}

/** Runs the recipe's verdict as the lane would, the page answering the observation of the refused send with `answer`. */
async function runVerdict(recipe: RallarBlackBoxTestRecipe, answer: object): Promise<boolean> {
    const body = recipe.commands.filter((command) => command.kind === 'messages.observe' || command.kind === 'assert');
    const runtime = createDefaultRallarBlackBoxTestRuntime({
        commandExecutor: (command) => command.kind === 'messages.observe' ? { status: 'ok', value: answer } : undefined
    });
    return (await runtime.execute({ kind: 'recipe.run', recipe: { ...recipe, commands: body } })).ok;
}

function requireSend(recipe: RallarBlackBoxTestRecipe): Extract<RallarBlackBoxTestCommand, { kind: 'messages.send'; }> {
    const send = recipe.commands.find((command) => command.kind === 'messages.send');
    if (send?.kind !== 'messages.send') {
        throw new Error(`${recipe.recipeId} sends nothing.`);
    }
    return send;
}

function expectValidCommands(cell: AlmConformanceScenario): void {
    const commands = toNestedCommands([...cell.sender.commands, ...cell.receiver.commands]);
    expect(commands.filter((command) => !validateRallarBlackBoxTestCommand(command).ok)).toEqual([]);
}

describe('a send on the granted topic from a member that holds no grant', () => {
    const scenarioId = 'granted-topic-send-without-grant';

    it.each(ALM_CONFORMANCE_CARRIERS)('runs over %s in the full scope on the two-agent pages, naming the receiver\'s principal', (carrier) => {
        const { laneFamily, roles, tags } = requireCell(scenarioId, carrier);

        expect({ laneFamily, roles, tags }).toEqual({ laneFamily: 'two-agent', roles: ['sender', 'receiver'], tags: ['full'] });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'over %s revokes every permission of its own, applies the revoke, sends once on the granted topic as a member, and reads the refusal',
        (carrier) => {
            const { receiver } = requireCell(scenarioId, carrier);
            const revoke = toNestedCommands(receiver.commands).find((command) => command.commandId?.endsWith('start-revoke-receiver-ps-request'));

            expect(toCommandNames(receiver)).toEqual([
                ...PROLOGUE,
                'start-revoke-receiver-ps',
                'revoke-head-read',
                'revoke-head-applied',
                'send-1',
                'observe-rejected-1',
                'assert-refused-1',
                'assert-no-publish-grant-1',
                'assert-no-attempt-1',
                ...EPILOGUE
            ]);
            expect(revoke).toMatchObject({
                request: {
                    path: expect.stringContaining('/publication-grants/principal-bob/revoke/'),
                    body: { topicId: GRANTED_TOPIC_ID, publish: true, subscribe: true }
                }
            });
            // The raw lane: the connect declares no granted selector, so the send's channel is a members one.
            expect(receiver.commands.find((command) => command.commandId?.endsWith('-connect'))).not.toHaveProperty('rallar.messageSelector');
            expect(requireSend(receiver)).toMatchObject({ carrier, topicId: GRANTED_TOPIC_ID, ack: 'none' });
            expect(requireSend(receiver)).not.toHaveProperty('observe');
            expectValidCommands(requireCell(scenarioId, carrier));
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s passes only on the origin\'s no-publish-grant refusal, with no attempt', async (carrier) => {
        const { receiver } = requireCell(scenarioId, carrier);
        const refused = { ...REFUSED_WITHOUT_ATTEMPT, failure: { kind: 'refused', reason: 'no-publish-grant' } };

        expect(await runVerdict(receiver, refused)).toBe(true);
        expect(await runVerdict(receiver, { ...refused, failure: { kind: 'refused', reason: 'unsupported' } })).toBe(false);
        expect(await runVerdict(receiver, { ...refused, attempts: 1 })).toBe(false);
        expect(await runVerdict(receiver, { ...refused, failure: { kind: 'relay-rejected', reason: 'no-publish-grant' } })).toBe(false);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s has the sender page receive no copy', (carrier) => {
        const { sender } = requireCell(scenarioId, carrier);

        expect(toCommandNames(sender)).toEqual([...PROLOGUE, 'storage-counters-connected', 'received-1', ...EPILOGUE]);
        expect(sender.commands.find((command) => command.kind === 'messages.received')).toMatchObject({ count: 1, absent: true });
    });
});

describe('a live publication on the granted topic, whose fanout is outbox', () => {
    const scenarioId = 'live-publication-on-outbox-topic';

    it.each(ALM_CONFORMANCE_CARRIERS)('runs over %s in the full scope on the two-agent pages, naming no principal', (carrier) => {
        const { laneFamily, roles, tags } = requireCell(scenarioId, carrier);

        expect({ laneFamily, roles, tags }).toEqual({ laneFamily: 'two-agent', roles: ['sender', 'receiver'], tags: ['full'] });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s sends once on the live channel onto the granted topic as a member and reads the refusal', (carrier) => {
        const { sender } = requireCell(scenarioId, carrier);

        expect(toCommandNames(sender)).toEqual([
            ...PROLOGUE,
            'storage-counters-connected',
            'send-1',
            'observe-rejected-1',
            'assert-refused-1',
            'assert-unsupported-1',
            'assert-no-attempt-1',
            ...EPILOGUE
        ]);
        expect(sender.commands.find((command) => command.commandId?.endsWith('-connect'))).not.toHaveProperty('rallar.messageSelector');
        expect(requireSend(sender)).toMatchObject({ carrier, topicId: GRANTED_TOPIC_ID, purpose: 'live', publication: { retainNewest: 1 } });
        expect(requireSend(sender)).not.toHaveProperty('observe');
        expectValidCommands(requireCell(scenarioId, carrier));
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s passes only on the origin\'s unsupported refusal, with no attempt', async (carrier) => {
        const { sender } = requireCell(scenarioId, carrier);
        const refused = { ...REFUSED_WITHOUT_ATTEMPT, failure: { kind: 'refused', reason: 'unsupported' } };

        expect(await runVerdict(sender, refused)).toBe(true);
        expect(await runVerdict(sender, { ...refused, failure: { kind: 'refused', reason: 'no-publish-grant' } })).toBe(false);
        expect(await runVerdict(sender, { ...refused, attempts: 1 })).toBe(false);
    });

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s has the receiver receive no copy', (carrier) => {
        const { receiver } = requireCell(scenarioId, carrier);

        expect(toCommandNames(receiver)).toEqual([...PROLOGUE, 'received-1', ...EPILOGUE]);
        expect(receiver.commands.find((command) => command.kind === 'messages.received')).toMatchObject({ count: 1, absent: true });
    });
});

describe('a send over the payload limit its topic declares', () => {
    const scenarioId = 'payload-over-declared-topic-limit';

    it.each(ALM_CONFORMANCE_CARRIERS)('runs over %s in the full scope on the two-agent pages, naming no principal', (carrier) => {
        const { laneFamily, roles, tags } = requireCell(scenarioId, carrier);

        expect({ laneFamily, roles, tags }).toEqual({ laneFamily: 'two-agent', roles: ['sender', 'receiver'], tags: ['full'] });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'over %s sends once on the CRDT update topic and type as a member, over their declared limit and under the page\'s own, and reads the refusal',
        (carrier) => {
            const { sender } = requireCell(scenarioId, carrier);
            const send = requireSend(sender);

            expect(toCommandNames(sender)).toEqual([
                ...PROLOGUE,
                'storage-counters-connected',
                'send-1',
                'observe-rejected-1',
                'assert-refused-1',
                'assert-oversized-1',
                'assert-no-attempt-1',
                ...EPILOGUE
            ]);
            expect(sender.commands.find((command) => command.commandId?.endsWith('-connect'))).not.toHaveProperty('rallar.messageSelector');
            expect(send).toMatchObject({ carrier, topicId: RALLAR_CRDT_ROOM_TOPIC_ID, typeId: RALLAR_CRDT_UPDATE_TYPE_ID, ack: 'none' });
            expect(send).not.toHaveProperty('observe');
            const payloadBytes = computeUtf8ByteLength(JSON.stringify('payload' in send ? send.payload : null));
            expect(payloadBytes).toBeGreaterThan(RALLAR_CRDT_SERVER_DEFAULT_MAX_UPDATE_BYTES);
            expect(payloadBytes).toBeLessThanOrEqual(RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES);
            expectValidCommands(requireCell(scenarioId, carrier));
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s passes only on the origin\'s oversized refusal, with no attempt', async (carrier) => {
        const { sender } = requireCell(scenarioId, carrier);
        const refused = { ...REFUSED_WITHOUT_ATTEMPT, failure: { kind: 'refused', reason: 'oversized' } };

        expect(await runVerdict(sender, refused)).toBe(true);
        expect(await runVerdict(sender, { ...refused, failure: { kind: 'refused', reason: 'unsupported' } })).toBe(false);
        expect(await runVerdict(sender, { ...refused, attempts: 1 })).toBe(false);
        expect(await runVerdict(sender, { ...refused, failure: { kind: 'relay-rejected', reason: 'oversized' } })).toBe(false);
    });

    // The CRDT update topic's fanout is `none`, and no receiver page opens its type, so no absence there could fail.
    it.each(ALM_CONFORMANCE_CARRIERS)('over %s has the receiver only connect', (carrier) => {
        const { receiver } = requireCell(scenarioId, carrier);

        expect(toCommandNames(receiver)).toEqual([...PROLOGUE, ...EPILOGUE]);
    });
});

describe('a send that names no room on a topic the server declares room-scoped', () => {
    const scenarioId = 'room-scoped-send-without-room';

    it.each(ALM_CONFORMANCE_CARRIERS)('runs over %s in the full scope on the two-agent pages, naming no principal', (carrier) => {
        const { laneFamily, roles, tags } = requireCell(scenarioId, carrier);

        expect({ laneFamily, roles, tags }).toEqual({ laneFamily: 'two-agent', roles: ['sender', 'receiver'], tags: ['full'] });
    });

    it.each(ALM_CONFORMANCE_CARRIERS)(
        'over %s sends once to the world on the room-scoped app. topic as a member, naming no room, and reads the refusal',
        (carrier) => {
            const { sender } = requireCell(scenarioId, carrier);
            const send = requireSend(sender);

            expect(toCommandNames(sender)).toEqual([
                ...PROLOGUE,
                'storage-counters-connected',
                'send-1',
                'observe-rejected-1',
                'assert-refused-1',
                'assert-unauthorized-1',
                'assert-no-attempt-1',
                ...EPILOGUE
            ]);
            expect(sender.commands.find((command) => command.commandId?.endsWith('-connect'))).not.toHaveProperty('rallar.messageSelector');
            expect(send).toMatchObject({ carrier, topicId: ROOM_SCOPED_TOPIC_ID, scope: 'world', ack: 'none', reliability: 'best-effort' });
            expect(send).not.toHaveProperty('roomRef');
            expect(send).not.toHaveProperty('observe');
            expectValidCommands(requireCell(scenarioId, carrier));
        }
    );

    it.each(ALM_CONFORMANCE_CARRIERS)('over %s passes only on the origin\'s unauthorized refusal, with no attempt', async (carrier) => {
        const { sender } = requireCell(scenarioId, carrier);
        const refused = { ...REFUSED_WITHOUT_ATTEMPT, failure: { kind: 'refused', reason: 'unauthorized' } };

        expect(await runVerdict(sender, refused)).toBe(true);
        expect(await runVerdict(sender, { ...refused, failure: { kind: 'refused', reason: 'unsupported' } })).toBe(false);
        expect(await runVerdict(sender, { ...refused, attempts: 1 })).toBe(false);
    });

    // The room-scoped topic's fanout is `none`, so no absence on it could fail.
    it.each(ALM_CONFORMANCE_CARRIERS)('over %s has the receiver only connect', (carrier) => {
        const { receiver } = requireCell(scenarioId, carrier);

        expect(toCommandNames(receiver)).toEqual([...PROLOGUE, ...EPILOGUE]);
    });
});
