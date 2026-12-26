// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { CreationChoice } from '../../../../apps/fjordfall/src/controls/actions/creation-choice.tsx';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

it('distinguishes matching copies by depth and paint while keeping distinct movements compact', () => {
    const drawing = createObject(createWorld('bay'), 'first', { x: 1, z: 4 });
    const near = { ...drawing, name: 'Moon', sketch: { ...drawing.sketch, overrides: { 0: 4 } } };
    const flyer = setAbility({ ...near, id: 'flyer' }, 'Fly', true);
    const far = { ...near, id: 'far', sketch: { ...drawing.sketch, overrides: { 0: 9 } } };
    const container = document.createElement('div');
    container.innerHTML = renderToStaticMarkup(createElement(CreationChoice, {
        items: [near, flyer, far],
        choose() {},
        close() {}
    }));
    const buttons = container.querySelectorAll('.creation-option');
    expect(Array.from(buttons, (button) => button.textContent)).toEqual([
        '1. Moon · Stay · Nearest',
        '2. Moon · Fly',
        '3. Moon · Stay · Farthest'
    ]);
    expect(buttons[0].querySelector('svg path')?.getAttribute('fill')).toBe(drawing.sketch.palette[3].colour);
    expect(buttons[1].querySelector('svg')).toBeNull();
    expect(buttons[2].querySelector('svg path')?.getAttribute('fill')).toBe(drawing.sketch.palette[8].colour);
});
