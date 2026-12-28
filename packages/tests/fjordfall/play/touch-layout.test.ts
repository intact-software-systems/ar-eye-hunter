import { expect, it } from 'vitest';
import { decodeTheme, decodeTouchLayout, stickMotion } from '../../../../apps/fjordfall/src/controls/input/touch-layout.ts';
it('accepts supported sizes only and restores safe defaults for corrupt or older preferences', () => {
    const valid = { left: true, stick: 132, action: 56 };
    expect(decodeTouchLayout(valid)).toEqual(valid);
    for (const value of [null, [], {}, { ...valid, left: 1 }, { ...valid, stick: 800 }, { ...valid, action: 0 }, { ...valid, action: '44' }]) {
        expect(decodeTouchLayout(value)).toEqual({ left: false, stick: 108, action: 44 });
    }
});
it('scales stick travel to its rendered size with a consistent usable range and a circular limit', () => {
    for (const diameter of [92, 108, 132]) {
        const radius = diameter / 2 - 16;
        expect(stickMotion(0, -radius / 2, diameter)).toMatchObject({ forward: .5 });
        const diagonal = stickMotion(500, 500, diameter);
        expect(Math.hypot(diagonal.forward, diagonal.sideways)).toBeCloseTo(1);
        expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(diameter / 2 - 24);
    }
});

it('loads supported interface themes and defaults to dark for missing or malformed choices', () => {
    for (const name of ['Dark', 'Light', 'High contrast']) {
        expect(decodeTheme(name)).toBe(name);
    }
    for (const value of [undefined, null, 42, {}, 'light', 'Yellow', ['Light']]) {
        expect(decodeTheme(value)).toBe('Dark');
    }
});
