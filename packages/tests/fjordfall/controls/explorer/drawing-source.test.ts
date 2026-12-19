import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { DrawingSource } from '../../../../../apps/fjordfall/src/controls/explorer/drawing-source.tsx';
import { createObject, createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

it.each(['block', 'face'])('shows the selected %s paint when two sources have identical names', (paint) => {
    const base = createObject(createWorld('home'), 'draft', { x: 0, z: 0 });
    const choices = [4, 9].map((ink) => ({
        label: base.name,
        item: {
            ...base,
            sketch: {
                ...base.sketch,
                overrides: { 0: paint === 'block' ? ink : 2 },
                faceInks: paint === 'face' ? { 5: ink } : undefined
            }
        }
    }));
    for (const index of [0, 1]) {
        const markup = renderToStaticMarkup(createElement(DrawingSource, { choices, index, select() {} }));
        expect(markup).toContain(base.sketch.palette[index ? 8 : 3].colour);
        expect(markup).not.toContain(base.sketch.palette[index ? 3 : 8].colour);
    }
});
