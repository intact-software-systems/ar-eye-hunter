// @vitest-environment happy-dom
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { AbilityEditor } from '../../../../apps/fjordfall/src/abilities/ability-editor.tsx';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { MovementOptions } from '../../../../apps/fjordfall/src/abilities/power-picker.tsx';
import { motionConflict } from '../../../../apps/fjordfall/src/abilities/recipes/motion-conflict.ts';
import { createRecipe } from '../../../../apps/fjordfall/src/abilities/recipes/motion-recipe.ts';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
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

it('explains only changed Swim settings and distinguishes a new speed from a restored home', () => {
    const world = createWorld('bay');
    const panel = document.createElement('div');
    const root = createRoot(panel);
    const driver = setAbility({ ...creation, speed: 7, solid: true }, 'Drive', true);
    function unexpectedChange(): never {
        throw new Error('A proposal should not change the drawing');
    }
    function propose(item: WorldObject, returning: boolean) {
        flushSync(() =>
            root.render(createElement(MovementOptions, {
                canUndoSwitch: true,
                world,
                item,
                apply: unexpectedChange,
                onEditSwim: unexpectedChange,
                swimReturn: returning ? { personality: 'Social', preview: unexpectedChange } : undefined
            }))
        );
        const swim = Array.from(panel.querySelectorAll('button')).find((entry) => entry.textContent === 'Swim');
        flushSync(() => swim?.click());
        const proposal = panel.querySelector('[aria-label="Change movement"]');
        expect(proposal).toBeTruthy();
        return proposal?.textContent;
    }
    try {
        const both = propose(driver, false);
        expect.soft(both).toMatch(/Solid off/i);
        expect.soft(both).toMatch(/speed.*2 m\/s/i);
        const same = propose({ ...driver, speed: 2, solid: false }, false);
        expect.soft(same).not.toMatch(/solid|speed/i);
        const returning = propose({ ...driver, solid: false }, true);
        expect.soft(returning).toMatch(/previous speed.*new swim settings.*2 m\/s/i);
        expect.soft(returning).not.toMatch(/solid/i);
    }
    finally {
        root.unmount();
    }
});

it('explains the surface before choosing a power and keeps a custom size through swim, walk and float', () => {
    const world = createWorld('bay');
    const panel = document.createElement('div');
    const root = createRoot(panel);
    const drawing = { ...creation, scale: .5 };
    let selected: WorldObject = drawing;
    function show() {
        flushSync(() =>
            root.render(createElement(MovementOptions, {
                canUndoSwitch: false,
                world,
                item: selected,
                apply(candidate) {
                    selected = candidate;
                },
                onEditSwim() {
                    throw new Error('Choosing a new power should not edit swimming settings');
                }
            }))
        );
    }
    function choose(name: string) {
        const button = Array.from(panel.querySelectorAll('button')).find((entry) => entry.textContent === name);
        expect(button, name).toBeDefined();
        flushSync(() => button?.click());
    }
    try {
        show();
        expect.soft(panel.textContent).toMatch(/Walk.*Crawl.*Drive.*land/i);
        expect.soft(panel.textContent).toMatch(/Swim.*Float.*water.*size stays the same/i);
        choose('Swim');
        expect(selected.swim).toBeDefined();
        expect(selected.scale).toBe(.5);
        show();
        choose('Fly');
        expect.soft(panel.textContent).toMatch(/adds wings.*Curious swim/i);
        choose('Cancel switch');
        choose('Walk');
        expect.soft(panel.textContent).toMatch(/land.*road.*size/i);
        expect.soft(panel.textContent).toMatch(/adds legs/i);
        expect(selected.swim).toBeDefined();
        choose('Switch to Walk');
        expect(selected.travelDesign?.gait?.kind).toBe('Walk');
        expect(selected.scale).toBe(.5);
        show();
        choose('Float');
        expect.soft(panel.textContent).toMatch(/water.*size/i);
        expect.soft(panel.textContent).toMatch(/keeps legs/i);
        choose('Switch to Float');
        expect(selected.abilities?.enabled).toContain('Float');
        expect(selected.scale).toBe(.5);
        show();
        choose('Fly');
        choose('Switch to Fly');
        show();
        choose('Drive');
        expect.soft(panel.textContent).toMatch(/adds wheels.*keeps wings.*removes legs/i);
    }
    finally {
        root.unmount();
    }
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
