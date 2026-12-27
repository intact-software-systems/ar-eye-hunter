import { expect, it } from 'vitest';

import {
    createRoomEntryRecipe,
    createRoomNotesRecipe
} from '@shared-test/rallar-bb-test/fixtures/create-room-notes-recipe.ts';
import { validateExecutableRecipe } from '@shared-test/rallar-bb-test/recipe/validate-executable-recipe.ts';

const GROUP = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };

it('creates an entry and a paced sender that the recipe runtime admits, with no director in the room', () => {
    const entry = createRoomEntryRecipe(GROUP, 'sender');
    const notes = createRoomNotesRecipe({ group: GROUP, noteCount: 5, noteIntervalMs: 200 });

    expect([entry, notes].flatMap(validateExecutableRecipe)).toEqual([]);
    expect(entry.commands.map(({ kind }) => kind)).toEqual(['http.request', 'http.request', 'rtc.connect']);
    expect(notes.commands).toMatchObject([{ kind: 'loop', count: 5, intervalMs: 200 }]);
});
