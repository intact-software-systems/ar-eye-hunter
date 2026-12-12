import { expect, it } from 'vitest';
import { EmergencyPancake } from '../../../../apps/dropworks/src/challenges/emergency-pancake.ts';
import { GravityDepartment } from '../../../../apps/dropworks/src/challenges/gravity-department.ts';
import { SmallMoons } from '../../../../apps/dropworks/src/challenges/small-moons.ts';

const boards = [
    { World: EmergencyPancake, win: 'served', path: [[6.4, 3.95], [2.1, 6.08], [1.8, 1.1], [13.65, 1.1], [13.65, 2.55], [10.4, 3.1]] },
    { World: GravityDepartment, win: 'approved', path: [[5.95, 3.85], [2.2, 5.7], [2.2, 8], [13.8, 8], [13.8, 5.7], [10.05, 3.85]] },
    { World: SmallMoons, win: 'discovered', path: [[2.2, 6.24], [5.65, 4.83]] }
];
for (const { World, win, path } of boards) {
    it(World.name + ' can be solved with a continuous line', () => {
        const round = new World([{ style: 'paint', points: path.map(([x, y]) => ({ x, y })) }]);
        for (let tick = 0; tick < 2400 && !round.result; tick++) {
            round.step();
        }
        expect(round.result).toBe(win);
    });
}

it('unassisted props cannot finish any of the comic boards', () => {
    for (const { World, win } of boards) {
        const round = new World([]);
        for (let tick = 0; tick < 2400 && !round.result; tick++) {
            round.step();
        }
        expect(round.result).toBeTruthy();
        expect(round.result).not.toBe(win);
    }
});
