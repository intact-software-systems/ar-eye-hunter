// @vitest-environment happy-dom
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { AbilityEditor } from '../../../../apps/fjordfall/src/abilities/ability-editor.tsx';
import { motionConflict } from '../../../../apps/fjordfall/src/abilities/recipes/motion-conflict.ts';
import { createRecipe } from '../../../../apps/fjordfall/src/abilities/recipes/motion-recipe.ts';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const creation = createObject(createWorld('bay'), 'fish', { x: 0, z: 0 });
const item = { ...creation, behavior: defaultBehavior(creation) };

function createStudio() {
    const nextId = () => 'draft';
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => {
            throw new Error('Opening settings must not require storage');
        }
    });
    return new Studio({ library, nextId });
}

it('points a blocked recipe to the shared behavior control and its off option', () => {
    expect(motionConflict(item, createRecipe('Walk'))).toMatch(/Autonomous behavior.*None/);
});

it('shows how to clear a Follow trial conflict in either editor', async () => {
    const studio = createStudio();
    const panel = document.createElement('div');
    const root = createRoot(panel);
    try {
        flushSync(() => root.render(createElement(AbilityEditor, { studio, item, audio: new SoundBank() })));
        const follow = panel.querySelector<HTMLButtonElement>('button[aria-label="Follow"]');
        expect(follow).toBeTruthy();
        flushSync(() => follow?.click());
        expect(panel.querySelector('[role="alert"]')?.textContent).toMatch(/Autonomous behavior.*None/);
    }
    finally {
        root.unmount();
        await studio.dispose();
    }
});
