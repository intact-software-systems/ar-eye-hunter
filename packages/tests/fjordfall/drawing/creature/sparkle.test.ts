// @vitest-environment happy-dom
import { expect, it } from 'vitest';

import { ClayBody, type Point } from '../../../../../apps/fjordfall/creature/clay.ts';
import { Lesson } from '../../../../../apps/fjordfall/creature/lesson.ts';
import { mirror } from '../../../../../apps/fjordfall/creature/mirror.ts';
import { type Creature, type Limb } from '../../../../../apps/fjordfall/creature/sketchbook.ts';

const outline = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 0, y: 2 }];
const clay = new ClayBody(outline, 1);
const ear: Limb = {
    id: 'left',
    colour: '#abffff',
    radius: .15,
    points: [
        { x: .5, y: .5, z: -clay.surface(.5, .5)! },
        { x: .25, y: 2, z: -1 },
        { x: -1, y: 3, z: -2 }
    ]
};
const bunny: Creature = { outline, raw: outline, colour: '#ffff00', parts: [ear], fullness: 1.7 };

it('previews a matching ear on the same face of an off-centre body without changing the draft', () => {
    const before = structuredClone(bunny);
    const preview = mirror(bunny, ear, clay);
    expect(bunny).toEqual(before);
    if (typeof preview === 'string') {
        throw new Error(preview);
    }
    expect(preview.id).not.toEqual(ear.id);
    expect(preview.colour).toEqual(ear.colour);
    expect(preview.points.map((p) => [p.x, p.y])).toEqual([[2.5, .5], [2.75, 2], [4, 3]]);
    expect(preview.points[0].z).toBeCloseTo(-clay.surface(2.5, .5)!);
    expect(preview.points[2].z - preview.points[1].z).toBeCloseTo(-1);
});

it('seats a slightly overhanging root on an uneven edge, but refuses an ear floating over a gap', () => {
    const wedge = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 1 }, { x: 2.45, y: 1 }, { x: 2.45, y: 2 }, { x: 0, y: 2 }];
    const shell = new ClayBody(wedge, 1);
    const highEar = { ...ear, points: [{ x: .5, y: 1.5, z: shell.surface(.5, 1.5)! }, ear.points[1]] };
    const preview = mirror({ ...bunny, outline: wedge, parts: [highEar] }, highEar, shell);
    if (typeof preview === 'string') {
        throw new Error(preview);
    }
    const root = preview.points[0];
    expect(root.x).toBeGreaterThan(2.3);
    expect(root.z).toBeCloseTo(shell.surface(root.x, root.y)!);
    expect(typeof mirror({ ...bunny, parts: [highEar] }, highEar, clay)).toBe('string');
});

it('declines a dot, detached root, absent stroke or a reflection outside the saveable range', () => {
    for (const points of [[ear.points[0]], [{ ...ear.points[0], z: 2 }, ear.points[1]], [ear.points[0], { x: -1023, y: 0, z: 1 }]]) {
        const part = { ...ear, points };
        expect(typeof mirror({ ...bunny, parts: [part] }, part, clay)).toBe('string');
    }
    expect(typeof mirror({ ...bunny, parts: [] }, ear, clay)).toBe('string');
});

it('does not pile a second preview onto an accepted or stretched match', () => {
    const other = { ...ear, id: 'right', points: [{ x: 2.5, y: .5, z: -clay.surface(2.5, .5)! }, { x: 2, y: 2, z: -1 }] };
    expect(typeof mirror({ ...bunny, parts: [ear, other] }, ear, clay)).toBe('string');
});

it('offers skip, replay and early exit without writing guide marks to the drawing', () => {
    const paper = document.createElement('div');
    const controls = document.createElement('div');
    Object.defineProperties(paper, { clientWidth: { value: 330 }, clientHeight: { value: 330 } });
    const stage = {
        screen: ({ x, y }: Point) => ({ x: 50 + x * 70, y: 200 - y * 60 }),
        grip: () => ({ x: 55, y: 95 }),
        hit: () => ({ at: ear.points[0] })
    };
    const before = structuredClone(bunny);
    const lesson = new Lesson(paper, controls, () => {});
    function press(name: string) {
        const button = Array.from(controls.querySelectorAll('button')).find((button) => button.textContent?.trim() === name);
        if (!button) {
            throw new Error('Missing ' + name);
        }
        button.click();
    }

    lesson.open();
    lesson.update(bunny, stage);
    expect(lesson.active).toBe(true);
    press('Bunny');
    expect(paper.textContent).toMatch(/loop/i);
    press('Skip');
    expect(paper.textContent).toMatch(/ear/i);
    lesson.update(bunny, stage);
    expect(paper.textContent).toMatch(/ear/i);
    press('Next');
    expect(paper.textContent).toMatch(/select|tap/i);
    lesson.update({ ...bunny, parts: [] }, stage);
    expect(paper.textContent).toMatch(/draw an ear/i);
    const activeGrip = document.createElement('button');
    activeGrip.id = 'grip';
    paper.append(activeGrip);
    lesson.update(bunny, stage, ear);
    expect(paper.textContent).toMatch(/pull/i);
    press('Replay');
    expect(paper.textContent).toMatch(/loop/i);
    press('Next');
    press('Exit guide');
    activeGrip.remove();
    expect(lesson.active).toBe(false);
    expect(controls.hidden).toBe(true);
    expect(paper.childElementCount).toBe(0);
    expect(bunny).toEqual(before);
});

it('only guides attachment where a stroke can reach bare clay outside the grip', () => {
    const paper = document.createElement('div');
    Object.defineProperties(paper, { clientWidth: { value: 330 }, clientHeight: { value: 330 } });
    const controls = document.createElement('div');
    const grip = document.createElement('button');
    grip.id = 'grip';
    Object.defineProperties(grip, { offsetWidth: { value: 44 }, offsetHeight: { value: 44 }, offsetLeft: { value: 183 }, offsetTop: { value: 86 } });
    paper.append(grip);
    const stage = {
        screen: ({ x, y }: Point) => ({ x: 50 + x * 70, y: 200 - y * 60 }),
        grip: () => ({ x: 205, y: 108 }),
        hit: () => ({ at: ear.points[0], part: ear })
    };
    const lesson = new Lesson(paper, controls, () => {});
    lesson.open();
    lesson.update(bunny, stage);
    for (const name of ['Bunny', 'Next']) {
        const button = Array.from(controls.querySelectorAll('button')).find((button) => button.textContent?.trim() === name);
        button?.click();
    }
    expect(paper.textContent).toMatch(/turn|zoom/i);
    lesson.update(bunny, { ...stage, hit: () => undefined });
    expect(paper.textContent).toMatch(/turn|zoom/i);
    lesson.update(bunny, { ...stage, hit: ({ x, y }) => Math.hypot(x - 205, y - 108) < 20 ? { at: ear.points[0] } : undefined });
    expect(paper.textContent).toMatch(/turn|zoom/i);
    lesson.update(bunny, { ...stage, hit: ({ x }) => x < 170 ? { at: ear.points[0] } : stage.hit() });
    expect(paper.textContent).toMatch(/draw an ear/i);
    const eye = { ...ear, id: 'eye', points: [ear.points[0]] };
    lesson.update({ ...bunny, parts: [ear, eye] }, stage, eye);
    Array.from(controls.querySelectorAll('button')).find((button) => button.textContent === 'Next')?.click();
    expect(paper.textContent).toMatch(/select|tap/i);
    grip.hidden = true;
    lesson.update(bunny, stage, ear);
    expect(paper.textContent).toMatch(/select|tap/i);
    grip.hidden = false;
    lesson.update(bunny, stage, ear);
    expect(paper.textContent).toMatch(/pull the tip/i);
});

it('reserves the widened base when fitting a mirror ear', () => {
    const wide = { ...ear, widths: Array.from({ length: 9 }, () => .54) };
    const nearby = { ...ear, id: 'near', points: [{ x: 2, y: .5, z: -clay.surface(2, .5)! }] };
    expect(mirror({ ...bunny, parts: [wide, nearby] }, wide, clay)).toBe('That spot is already taken');
});
