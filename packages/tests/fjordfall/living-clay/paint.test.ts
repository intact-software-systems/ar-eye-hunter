import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { paintMask } from '../../../../apps/fjordfall/living-clay/features.ts';

it('matches round brush coverage across cell boundaries, including after paint moves with clay', () => {
    const marks = Array.from({ length: 1200 }, (_, i) => new Vector3(Math.sin(i) * 1.4, Math.cos(i) * 1.5, .25 * Math.sin(i * 3)));
    marks.push(new Vector3(-.001, 0, .003));
    const painted = paintMask(marks);
    for (const p of [new Vector3(.1, 0, .003), new Vector3(.11, 0, 0), ...marks.map((p) => p.clone().addScalar(.064))]) {
        expect(painted(p)).toBe(marks.some((q) => q.distanceToSquared(p) < .011));
    }
});
