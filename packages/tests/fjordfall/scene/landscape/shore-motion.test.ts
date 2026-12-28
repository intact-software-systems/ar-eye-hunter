import { expect, it } from 'vitest';

import { ShoreMotion } from '../../../../../apps/fjordfall/src/scene/landscape/cove/shore-motion.ts';

it('a wake travels from the swimming drawing towards the bank, bends reeds, then dies away', () => {
    const motion = new ShoreMotion();
    const swimmer = { id: 'fish', x: 1, z: 20 };
    motion.observe(swimmer, 0, 'Swim');
    expect(motion.wake).toBeUndefined();
    motion.observe({ ...swimmer, x: 1.5 }, 6, 'Swim');
    expect(motion.wake).toMatchObject({ x: 1.5, z: 20, tick: 6 });
    expect(motion.bend(1.5, 6)).toBe(0);
    expect(motion.bend(1.5, 30)).toBeGreaterThan(0);
    expect(motion.bend(-5, 30)).toBe(0);
    expect(motion.bend(1.5, 130)).toBe(0);
    motion.observe({ ...swimmer, x: 1.5 }, 620, 'Swim');
    expect(motion.wake).toBeUndefined();
});

it('scatters bank pebbles along a rolling path, ignoring teleports and distant crossings', () => {
    const motion = new ShoreMotion();
    const cart = { id: 'cart', x: -2, z: 16 };
    motion.observe(cart, 12, 'Roll');
    motion.observe({ ...cart, x: -2.5 }, 18, 'Roll');
    expect(motion.scatter?.dx).toBeLessThan(0);
    expect(motion.wake).toBeUndefined();
    motion.observe({ ...cart, x: 4 }, 19, 'Roll');
    expect(motion.scatter?.tick).toBe(18);
    motion.observe({ ...cart, z: 9 }, 130, 'Roll');
    motion.observe({ ...cart, z: 9.2 }, 132, 'Roll');
    expect(motion.scatter).toBeUndefined();
    motion.observe({ ...cart, z: 19 }, 0, 'Swim');
    expect(motion.wake).toBeUndefined();
});

it('a ripple crosses the water before the reeds turn, never spreading onto dry land', () => {
    const motion = new ShoreMotion();
    motion.observe({ id: 'fish', x: 0, z: 21 }, 0, 'Swim');
    motion.observe({ id: 'fish', x: 0, z: 20.5 }, 6, 'Swim');
    expect(motion.ripple(14)).toEqual({ x: 0, z: 20.5, radius: 1 });
    expect(motion.ripple(26)?.radius).toBe(2.5);
    expect(motion.ripple(92)).toBeUndefined();
});
