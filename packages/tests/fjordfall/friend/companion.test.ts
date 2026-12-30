import { Box3, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { ClayBody } from '../../../../apps/fjordfall/creature/clay.ts';
import { inflate } from '../../../../apps/fjordfall/creature/drawing.ts';
import { wake } from '../../../../apps/fjordfall/creature/play/eyes.ts';
import { Companion } from '../../../../apps/fjordfall/friend/companion.ts';

it('fits a hand drawn animal with a long coloured tail on the island and keeps the original intact', () => {
    const clay = inflate([{ x: 2, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 0 }], '#feab37', .05);
    const tail = { id: 'tail', colour: '#12cebd', points: [{ x: 3, y: 1, z: .78 }, { x: 6, y: .3, z: .8 }], radius: .22 };
    const awake = wake({ ...clay, parts: [tail] }, new ClayBody(clay.outline, 1));
    if (typeof awake === 'string') {
        throw new Error(awake);
    }
    const copy = structuredClone(awake);
    const friend = new Companion(awake);
    const bounds = new Box3().setFromObject(friend.model, true);
    expect(bounds.min.y).toBeCloseTo(0, 2);
    expect(bounds.getSize(new Vector3()).x).toBeCloseTo(1.85, 1);
    expect(friend.gait).toBe('waddle');
    expect(friend.eyes).toHaveLength(2);
    expect(friend.model.getObjectByName('tail')).toBeDefined();
    friend.pose(1.2, true);
    expect(awake).toEqual(copy);
    friend.dispose();
});

it('leaves an unfinished outline as sleeping clay until it is shaped', () => {
    const friend = new Companion(inflate([{ x: 0, y: 0 }, { x: 1, y: 0 }], '#f17a39', .05));
    expect(friend.gait).toBeUndefined();
    expect(friend.eyes).toHaveLength(0);
    expect(new Box3().setFromObject(friend.model).isEmpty()).toBe(false);
    friend.dispose();
});
