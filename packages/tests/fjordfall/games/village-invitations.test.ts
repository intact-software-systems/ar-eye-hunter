import { expect, it } from 'vitest';
import { littleFjordVillage, villagePlank } from '../../../../apps/fjordfall/src/games/little-fjord-village.ts';
import { addTrail, findWonder, workshopWheel } from '../../../../apps/fjordfall/src/games/village-invitations.ts';
import { Participant } from '../../../../apps/fjordfall/src/play/participant.ts';
import { SimulationState } from '../../../../apps/fjordfall/src/play/session/simulation-state.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';

it('requires height as well as reach at the glint and the sunken garden', () => {
    const base = littleFjordVillage('quest');
    const world = addTrail(base);
    expect(validateWorld(world)).toEqual([]);
    expect(addTrail(world)).toBe(world);
    const session = new SimulationState(world);
    const body = session.byId.get('cliff-star')!;
    const garden = session.byId.get('tide-garden')!;
    expect(garden.elevation).toBeLessThan(0);
    expect(findWonder(body, body.box, 0)).toBe(false);
    expect(findWonder(garden, garden.box, 2)).toBe(false);
    const person = new Participant('solo', { point: body.box, floor: body.floor });
    person.altitude = body.elevation - body.floor;
    expect(session.village!.advance(person, 1)).toContain('glint');
    expect(session.village!.advance(person, 2)).toBeUndefined();
    person.pedestrian = { ...garden.box };
    person.altitude = garden.elevation - person.floor;
    expect(session.village!.advance(person, 3)).toContain('garden');
});

it('fits a motor to the unfinished wheel and can reset just that trial', () => {
    const world = littleFjordVillage('day');
    const trial = workshopWheel(world, 'Set out');
    expect(validateWorld(trial)).toEqual([]);
    expect(trial.objects.at(-1)?.parts?.[0].clip).toBeUndefined();
    const plank = villagePlank(world);
    const fitted = workshopWheel({ ...trial, objects: [...trial.objects, plank] }, 'Fit motor');
    expect(validateWorld(fitted)).toEqual([]);
    expect(fitted.objects.find((item) => item.id === 'practice-wheel')?.parts?.[0].clip).toBeDefined();
    const wheel = fitted.objects.at(-2)!;
    const paddle = wheel.parts![0];
    const custom = { ...paddle, id: 'custom' };
    const edited = { ...fitted, objects: [{ ...wheel, parts: [custom, paddle] }] };
    expect(workshopWheel(edited, 'Reset').objects[0].parts?.[0]).toBe(custom);
    const faster = { ...fitted, objects: [{ ...wheel, parts: [{ ...paddle, clip: { ...paddle.clip!, speed: 2 } }] }] };
    expect(workshopWheel(faster, 'Reset')).toBe(faster);
    const reset = workshopWheel(fitted, 'Reset');
    expect(reset).toEqual({ ...trial, objects: [...trial.objects, plank] });
});
