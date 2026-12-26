import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { wakeSource } from '../../../../apps/fjordfall/src/drawing/wake/wake-arrival.tsx';
import { findDraftVersion } from '../../../../apps/fjordfall/src/library/working-drafts.ts';
import { motionPreview } from '../../../../apps/fjordfall/src/swimming/motion-picker.tsx';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { createPlacementDraft } from '../../../../apps/fjordfall/src/world/release-creation.ts';

it('reuses only the same paper and movement after a cold restart', () => {
    const paper = { ...createWorld('island'), sketch: createTrout() };
    const model = createObject(paper, 'wake-preview', { x: 0, z: 7 });
    function archive(origin: string, name: 'Bob' | 'Swing') {
        const preview = motionPreview(model, name).world.objects[0];
        return createPlacementDraft(wakeSource(preview, origin), paper.sketch, 'version-world');
    }
    const saved = { ...archive(paper.id, 'Bob'), id: 'kept' };
    const retry = archive(paper.id, 'Bob').world;
    expect(findDraftVersion([saved], retry, undefined)).toBe(saved);
    expect(findDraftVersion([saved], archive('second', 'Bob').world, undefined)).toBeUndefined();
    expect(findDraftVersion([saved], archive(paper.id, 'Swing').world, undefined)).toBeUndefined();
    const sketch = { ...paper.sketch, grid: paper.sketch.grid.map((ink) => ink === 3 ? 7 : ink) };
    expect(findDraftVersion([saved], { ...retry, sketch }, undefined)).toBeUndefined();
});

it('keeps handmade joints when the generated whole movement needs an ID', () => {
    const model = createObject(createWorld('cove'), 'draft', { x: 0, z: 7 });
    const part = motionPreview({ ...model, sketch: createTrout() }, 'Swing').motion;
    const { whole, ...movement } = part;
    expect(whole).toBe(true);
    const joint = { ...movement, id: 'wake' };
    const saved = wakeSource({ ...model, parts: [joint, part] }, model.id);
    expect(saved.parts?.[0]).toBe(joint);
    expect(saved.parts?.[1].id).toBeTruthy();
    expect(saved.parts?.[1].id).not.toBe(joint.id);
    expect(part.id).toBe('');
});
