import { describe, expect, it } from 'vitest';

import {
    MATERIALIZED_MANIFEST_PATH,
    materializeHetznerManifestText,
    type HetznerManifestTextMaterializationInput
} from '../rallar-black-box/hetzner-manifest-test-materialization.ts';

interface RoomScope {
    readonly applicationId: string;
    readonly workspaceId: string;
    readonly groupId: string;
}

const SCOPE = { applicationId: 'rallar-server', workspaceId: 'default' };
const AUTHORED_ROOM_IDS = ['template-room', 'template-room-2', 'template-room-3', 'template-room-4', 'template-room-5'];
/** A spawned run of its own, which names its rooms itself. */
const ISOLATED_RUN: Omit<HetznerManifestTextMaterializationInput, 'sourceText'> = {
    agentSource: 'hetzner',
    operatorPhase: 'full',
    applicationId: '',
    workspaceId: '',
    roomId: '',
    principalsText: undefined
};

/** A recipe that names its room in each of the ways a hosted recipe does. */
function toRoomSelection(label: string, room: RoomScope): object {
    const { applicationId, workspaceId, groupId } = room;
    return {
        recipeId: `recipe-${label}`,
        recipe: {
            recipeId: `recipe-${label}`,
            commands: [
                { kind: 'configure', config: { roomId: groupId } },
                {
                    kind: 'http.request',
                    request: {
                        path: `/api/state/apps/${applicationId}/workspaces/${workspaceId}/groups/${groupId}/topology`,
                        body: { requestId: `probe:ensure-group:${applicationId}:${workspaceId}:${groupId}:{auth.sessionId}` }
                    }
                },
                { kind: 'rtc.connect', roomId: groupId, roomRef: { applicationId, workspaceId, groupId } },
                { kind: 'wait', match: { contains: `"roomRef":{"groupId":"${groupId}"}`, payloadFields: { 'data.roomRef.groupId': groupId } } }
            ]
        }
    };
}

/** Five rooms, the first with two recipes, as a manifest of one publisher and several subscribers a room has them. */
function toRoomSelections(rooms: readonly RoomScope[]): readonly object[] {
    return [
        toRoomSelection('0-publisher', rooms[0]),
        toRoomSelection('0-subscriber', rooms[0]),
        ...rooms.slice(1).map((room, index) => toRoomSelection(String(index + 1), room))
    ];
}

function toRooms(roomIds: readonly string[], scope = SCOPE): readonly RoomScope[] {
    return roomIds.map((groupId) => ({ ...scope, groupId }));
}

const AUTHORED_MANIFEST = {
    group: { ...SCOPE, groupId: AUTHORED_ROOM_IDS[0] },
    recipes: toRoomSelections(toRooms(AUTHORED_ROOM_IDS)),
    metadata: { family: 'several-rooms', furtherRooms: AUTHORED_ROOM_IDS.slice(1) }
};

async function materialize(manifest: object, run: Partial<HetznerManifestTextMaterializationInput> = {}) {
    const { outcome, writtenTextByPath } = await materializeHetznerManifestText({ ...ISOLATED_RUN, ...run, sourceText: JSON.stringify(manifest) });
    const text = writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH);
    return { outcome, materialized: text === undefined ? undefined : JSON.parse(text), writtenPaths: [...writtenTextByPath.keys()] };
}

async function expectRefused(manifest: object, issues: readonly string[]): Promise<void> {
    const { outcome, writtenPaths } = await materialize(manifest);
    expect(outcome.left).toEqual({ kind: 'validation', message: `Source manifest scope is inconsistent:\n- ${issues.join('\n- ')}` });
    expect(writtenPaths).toEqual([]);
}

describe('materializing a hosted manifest of several rooms', () => {
    it('gives an isolated run five rooms named after its own group, each recipe in the room it was written for', async () => {
        const { outcome, materialized } = await materialize(AUTHORED_MANIFEST);
        const groupId = materialized.group.groupId;
        const roomIds = [groupId, `${groupId}-2`, `${groupId}-3`, `${groupId}-4`, `${groupId}-5`];

        expect(groupId).toMatch(/^hetzner-run-[a-f0-9]{64}$/);
        expect(materialized.recipes).toEqual(toRoomSelections(toRooms(roomIds)));
        expect(materialized.metadata).toMatchObject({ family: 'several-rooms', furtherRooms: roomIds.slice(1) });
        expect(outcome.right).toMatchObject({ isolationMode: 'isolated', effectiveGroupRef: { ...SCOPE, groupId } });
    });

    it('gives a run in an explicit room and scope the rooms named after that room, all in that scope', async () => {
        const scope = { applicationId: 'operator-app', workspaceId: 'operator-workspace' };
        const { outcome, materialized } = await materialize(AUTHORED_MANIFEST, { ...scope, roomId: 'operator-room' });
        const roomIds = ['operator-room', 'operator-room-2', 'operator-room-3', 'operator-room-4', 'operator-room-5'];

        expect(outcome.right?.isolationMode).toBe('explicit');
        expect(materialized.group).toEqual({ ...scope, groupId: 'operator-room' });
        expect(materialized.recipes).toEqual(toRoomSelections(toRooms(roomIds, scope)));
        expect(materialized.metadata.furtherRooms).toEqual(roomIds.slice(1));
    });

    it('keeps every authored room in a run that keeps its manifest\'s group', async () => {
        const authoredIds = ['north', 'south', 'east', 'west', 'centre'];
        const manifest = {
            ...AUTHORED_MANIFEST,
            group: { ...SCOPE, groupId: 'north' },
            recipes: toRoomSelections(toRooms(authoredIds)),
            metadata: { furtherRooms: authoredIds.slice(1) }
        };
        const { outcome, materialized } = await materialize(manifest, { agentSource: 'external' });

        expect(outcome.right?.isolationMode).toBe('preserved');
        expect(materialized).toMatchObject({ group: manifest.group, recipes: manifest.recipes, metadata: manifest.metadata });
    });

    it('mixes no rooms up when the explicit room has the authored id of another one', async () => {
        const { materialized } = await materialize(AUTHORED_MANIFEST, { roomId: 'template-room-2' });
        const roomIds = ['template-room-2', 'template-room-2-2', 'template-room-2-3', 'template-room-2-4', 'template-room-2-5'];

        expect(materialized.recipes).toEqual(toRoomSelections(toRooms(roomIds)));
        expect(materialized.metadata.furtherRooms).toEqual(roomIds.slice(1));
    });

    it('refuses a recipe in no declared room, naming the recipe, the room it is compared with and what it holds instead', async () => {
        const [publisher, , ...others] = AUTHORED_MANIFEST.recipes;
        const stray = { recipeId: 'stray', recipe: { commands: [{ kind: 'configure', config: { roomId: 'stray-room' } }] } };

        await expectRefused({ ...AUTHORED_MANIFEST, recipes: [publisher, stray, ...others] }, [
            '$.recipes[1] is in none of the declared rooms ' +
            '"template-room", "template-room-2", "template-room-3", "template-room-4", "template-room-5"; compared with "template-room"',
            '$.recipes[1].recipe.commands[0].config.roomId is "stray-room"; expected "template-room"'
        ]);
    });

    it('refuses a recipe that mixes two declared rooms, reporting it against the one it names more', async () => {
        const mixed = {
            recipe: {
                commands: [
                    { kind: 'configure', config: { roomId: 'template-room-2' } },
                    { kind: 'rtc.connect', roomId: 'template-room-3', roomRef: { ...SCOPE, groupId: 'template-room-3' } }
                ]
            }
        };

        await expectRefused({ ...AUTHORED_MANIFEST, recipes: [...AUTHORED_MANIFEST.recipes, mixed] }, [
            '$.recipes[6] is in none of the declared rooms ' +
            '"template-room", "template-room-2", "template-room-3", "template-room-4", "template-room-5"; compared with "template-room-3"',
            '$.recipes[6].recipe.commands[0].config.roomId is "template-room-2"; expected "template-room-3"'
        ]);
    });

    it('refuses a declared room no recipe is in, the manifest\'s own group as any other', async () => {
        await expectRefused({ ...AUTHORED_MANIFEST, recipes: AUTHORED_MANIFEST.recipes.slice(2, 5) }, [
            'no recipe is in the declared room "template-room"',
            'no recipe is in the declared room "template-room-5"'
        ]);
    });

    it('refuses a recipe that names no room, since several rooms could be meant', async () => {
        const roomless = { recipe: { commands: [{ kind: 'health' }] } };

        await expectRefused({ ...AUTHORED_MANIFEST, recipes: [...AUTHORED_MANIFEST.recipes, roomless] }, [
            '$.recipes[6] names no room; a recipe of a manifest of several rooms names its own'
        ]);
    });

    it('refuses another declared room beside the recipes, which belong to the manifest\'s group', async () => {
        const probe = { ...SCOPE, groupId: 'template-room-2' };

        await expectRefused({ ...AUTHORED_MANIFEST, metadata: { ...AUTHORED_MANIFEST.metadata, probe } }, [
            '$.metadata.probe.groupId is "template-room-2"; expected "template-room"'
        ]);
    });

    it.each([
        ['the group\'s own room', ['template-room-2', 'template-room'], '$.metadata.furtherRooms declares room "template-room" a second time'],
        ['one further room twice', ['room-b', 'room-b'], '$.metadata.furtherRooms declares room "room-b" a second time'],
        ['one string', 'template-room-2', '$.metadata.furtherRooms is "template-room-2"; expected an array of one room id or more'],
        ['no room', [], '$.metadata.furtherRooms is []; expected an array of one room id or more'],
        ['null', null, '$.metadata.furtherRooms is null; expected an array of one room id or more'],
        ['a number among the ids', ['room-b', 3], '$.metadata.furtherRooms is ["room-b",3]; expected an array of one room id or more'],
        ['a blank id', [' '], '$.metadata.furtherRooms is [" "]; expected an array of one room id or more']
    ])('refuses a list of further rooms that holds %s', async (_case, furtherRooms, issue) => {
        await expectRefused({ ...AUTHORED_MANIFEST, metadata: { furtherRooms } }, [issue]);
    });
});

describe('materializing a hosted manifest of one room', () => {
    it('writes no further rooms, and still refuses a second room with the issues alone', async () => {
        const group = { ...SCOPE, groupId: 'template-room' };
        const own = toRoomSelection('own', group);
        const { materialized } = await materialize({ group, recipes: [own], metadata: {} }, { roomId: 'operator-room' });

        expect(materialized.recipes).toEqual([toRoomSelection('own', { ...SCOPE, groupId: 'operator-room' })]);
        expect(materialized.metadata).not.toHaveProperty('furtherRooms');
        await expectRefused({ group, recipes: [own, { recipe: { commands: [{ kind: 'rtc.connect', roomId: 'template-room-2' }] } }] }, [
            '$.recipes[1].recipe.commands[0].roomId is "template-room-2"; expected "template-room"'
        ]);
    });
});
