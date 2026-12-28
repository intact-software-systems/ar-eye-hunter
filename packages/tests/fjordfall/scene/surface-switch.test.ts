// @vitest-environment happy-dom
import {
    expect,
    it,
    vi
} from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { displayCreations } from '../../../../apps/fjordfall/src/scene/editing/display-creations.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { SceneStage } from '../../../../apps/fjordfall/src/scene/rendering/scene-stage.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = document.createElement('canvas');
        dispose() {}
    }
}));

it('rebuilds only the changed surface on preview, placement and undo, even when both items share a sketch', () => {
    const graphics = new GraphicsQuality();
    graphics.choose('Low');
    const stage = new SceneStage(document.createElement('canvas'), graphics);
    const world = createWorld('bay');
    const trout = { ...createObject(world, 'trout', { x: 0, z: 7 }), sketch: createTrout() };
    const second = { ...trout, x: 7, id: 'second' };
    const smooth = { ...trout, surface: 'Smooth' as const };
    const placed = { selected: '', preview: false } as const;
    try {
        displayCreations(stage, [trout, second], placed);
        const neighbour = stage.objects.get(second.id)!;
        const first = stage.objects.get(trout.id)!;
        const geometry = first.pieces[0].surface.mesh.geometry;
        const vertices = geometry.getAttribute('position').array;
        const released: string[] = [];
        geometry.addEventListener('dispose', (event) => released.push(event.target.uuid));
        neighbour.pieces[0].surface.mesh.geometry.addEventListener('dispose', (event) => released.push(event.target.uuid));
        displayCreations(stage, [smooth, second], { selected: '', preview: { ghosts: [smooth.id], invalid: false, isolated: false } });
        const preview = stage.objects.get(trout.id)!;
        expect(released).toEqual([geometry.uuid]);
        const smoothGeometry = preview.pieces[0].surface.mesh.geometry;
        smoothGeometry.addEventListener('dispose', (event) => released.push(event.target.uuid));
        expect(preview.pieces[0].surface.mesh.geometry.getAttribute('position').array).not.toEqual(vertices);
        displayCreations(stage, [smooth, second], placed);
        expect(stage.objects.get(smooth.id)).toBe(preview);
        expect(released).toEqual([geometry.uuid]);
        displayCreations(stage, [trout, second], placed);
        expect(released).toEqual([geometry.uuid, smoothGeometry.uuid]);
        expect(stage.objects.get(trout.id)!.pieces[0].surface.mesh.geometry.getAttribute('position').array).toEqual(vertices);
        expect(stage.objects.get(second.id)).toBe(neighbour);
    }
    finally {
        stage.dispose();
    }
});
