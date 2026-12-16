import { expect, it } from 'vitest';

import type { PaintProperties } from '../../../../apps/fjordfall/src/drawing/palette.ts';
import { instantiate } from '../../../../apps/fjordfall/src/games/templates.ts';
import { withDrawingStyle } from '../../../../apps/fjordfall/src/materials/finish-area.ts';
import { isFinishFile } from '../../../../apps/fjordfall/src/materials/finish-file.ts';
import { physicsFor } from '../../../../apps/fjordfall/src/play/material-physics.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { createWorld, type FjordWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

const race = instantiate(createWorld('race'), 'Race');

function runRace(course: FjordWorld) {
    const play = new SoloPlay(course);
    const frames = [];
    for (let i = 0; i < 600; i++) {
        const { camera, game, speed, poses } = play.advance(1 / 60, { ...idleInput, move: 1 });
        frames.push({ camera, game, speed, poses });
    }
    return frames;
}

it('preserves the drawing, handling and race from start through finish with every cosmetic style', () => {
    const baseline = runRace(race);
    const styles: PaintProperties['style'][] = ['Painted wood', 'Plush', 'Ice', 'Clay', 'Glass', 'Metal', 'Crystal', 'Paper', 'Jelly', 'Magical'];
    for (const style of styles) {
        const objects = race.objects.map((item) => {
            const ink = item.sketch.grid.find(Boolean)!;
            const painted = withDrawingStyle(item, ink, style);
            expect(painted.paintProperties?.[ink]?.style).toBe(style);
            expect(painted.sketch).toEqual(item.sketch);
            expect(physicsFor(painted)).toEqual(physicsFor(item));
            return painted;
        });
        const course = { ...race, objects };
        expect(validateWorld(course)).toEqual([]);
        expect(runRace(course)).toEqual(baseline);
    }
});

it('keeps other edits when removing style and rejects unknown finishes', () => {
    const properties = { gloss: 7, transparency: 6, reflection: 29 };
    const draft = { ...race.objects[0], surfaceEffects: { 7: 'Lights' as const }, paintProperties: { 7: properties } };
    const plush = withDrawingStyle(draft, 7, 'Plush');
    expect(withDrawingStyle(plush, 7, undefined)).toEqual(draft);
    const preset = { format: 'fjordfall-finish-v1', name: 'Bright', effect: 'Lights', properties: plush.paintProperties?.[7] };
    expect(isFinishFile(preset)).toBe(true);
    expect(isFinishFile({ ...preset, properties: { ...properties, style: 'Unknown' } })).toBe(false);
});
