import { expect, it } from 'vitest';

import { BellRelay, BELL_RELAY_LAYOUTS } from '../../../../apps/dropworks/src/challenges/bell-relay.ts';

for (const layout of BELL_RELAY_LAYOUTS) {
    it(layout.name + ' holds blue until the bell rings and lets both marbles finish', () => {
        const silent = new BellRelay([], layout);
        for (let frame = 0; frame < 2100 && !silent.result; frame++) {
            silent.step();
        }
        expect(silent.result).toBe('silent');
        expect(silent.props.get('blue-marble')!.getPosition().x).toBeLessThan(1.65);
        const world = new BellRelay([{ style: 'paint', points: [
            { x: 4.65, y: 4.97 }, { x: layout.landingX + 0.12, y: layout.landingY + 0.3 }
        ] }], layout);
        for (let frame = 0; frame < 2100 && !world.result; frame++) {
            world.step();
        }
        expect(world.result).toBe('finished');
    });
}
