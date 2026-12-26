import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { AREA } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { Thumbnail } from '../../../../apps/fjordfall/src/rules/target-picker.tsx';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
it('projects the front visible painted blocks including sculpted overrides', () => {
    const world = createWorld('w');
    const item = { ...createObject(world, 'gate', { x: 0, z: 0 }), sketch: { ...world.sketch, overrides: { 0: 1, [AREA]: 2 } } };
    const part = {
        id: 'front',
        name: 'Front',
        blocks: [AREA],
        locked: false,
        hidden: true,
        pivot: AREA,
        axis: 'y',
        travel: 1,
        light: '#ffffff',
        ability: 'Manual'
    } as const;
    expect(renderToStaticMarkup(createElement(Thumbnail, { item }))).toContain(item.sketch.palette[1].colour);
    expect(renderToStaticMarkup(createElement(Thumbnail, { item: { ...item, parts: [part] } }))).toContain(item.sketch.palette[0].colour);
});
