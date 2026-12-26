import { expect, it } from 'vitest';
import { actionLabelKey, readActionLabel } from '../../../../apps/fjordfall/src/play/action-label.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { drivingPreset } from '../rules/driving-preset.ts';
it('reads only the intended icon and label from local storage', () => {
    expect(readActionLabel({ icon: '★', name: '  Sail  ', unused: true })).toEqual({ icon: '★', name: 'Sail' });
});
it('ignores unknown icons and empty, multiline or oversized names', () => {
    for (const value of [null, 42, {}, { icon: 'wrong', name: 'Open' }, ...[null, 2, ' ', 'bare\nline', 'x'.repeat(25)].map((name) => ({ icon: '★', name }))]) {
        expect(readActionLabel(value)).toBeUndefined();
    }
});

it('keeps labels through renames while separating actions, objects and worlds', () => {
    const item = createObject(createWorld('cove'), 'boat', { x: 0, z: 0 });
    expect(actionLabelKey('bay', item)).toBe('["bay","boat",[],[]]');
    expect(actionLabelKey('bay', { ...item, name: 'Ferry' })).toBe(actionLabelKey('bay', item));
    expect(actionLabelKey('bay', { ...item, rules: drivingPreset })).not.toBe(actionLabelKey('bay', item));
    const values = ['', 'null', '-', 'a/b', 'a%2Fb', 'a,b', 'a／b'];
    const keys = values.flatMap((world) => values.map((id) => actionLabelKey(world, { ...item, id })));
    expect(new Set(keys).size).toBe(values.length ** 2);
});
