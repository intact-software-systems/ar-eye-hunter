import { expect, it } from 'vitest';
import { outerShape } from '../../../../../apps/fjordfall/living-clay/assist/repair.ts';
import { Creation } from '../../../../../apps/fjordfall/living-clay/creation.ts';

it('offers a restorable outside silhouette for a crossed sketch without overwriting it', () => {
    const crossed = [{ x: 0, y: 0 }, { x: 120, y: 120 }, { x: 100, y: 0 }, { x: 0, y: 80 }, { x: 0, y: 0 }];
    const before = structuredClone(crossed);
    expect(Creation.draw(crossed)).toBeUndefined();
    const repaired = outerShape(crossed)!;
    expect(repaired.record.stroke).toHaveLength(5);
    expect(Creation.restore(repaired.record)).toBeDefined();
    expect(crossed).toEqual(before);
    expect(outerShape(crossed.slice(0, 2))).toBeUndefined();
});
