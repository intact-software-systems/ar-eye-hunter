import { useState } from 'react';
import { materialFor, materials, physicsFor } from '../play/material-physics.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
const effects = {
    Paint: 'Paint gives vehicles a steady grip and no rebound.',
    Wood: 'Wood lets a vehicle float on water.',
    Metal: 'Metal makes a vehicle heavy and slow to speed up.',
    Rubber: 'Rubber makes vehicles bounce back after a crash.',
    Ice: 'Ice makes a vehicle slide when you brake.',
    Stone: 'Stone makes vehicles heavy with a strong grip.',
    Glass: 'Glass vehicles can shatter in a fast crash.'
};
const controls = [
    {
        field: 'weight',
        name: 'Weight',
        min: 0.1,
        max: 10,
        unit: ' kg',
        hint: 'Heavier vehicles accelerate slowly. Heavier fish settle deeper when you steer them.'
    },
    { field: 'grip', name: 'Grip', min: 0, max: 2, unit: '', hint: 'More grip helps vehicles start and stop faster.' },
    {
        field: 'restitution',
        name: 'Collision bounce',
        min: 0,
        max: 1,
        unit: '',
        hint: 'How fast a vehicle bounces back after a crash.'
    },
    {
        field: 'gravity',
        name: 'Gravity',
        min: 0,
        max: 30,
        unit: ' m/s²',
        hint: 'Higher gravity pulls you down faster after using Bounce.'
    }
] as const;
export function PhysicalProperties({ item, studio }: RuleFocus) {
    const { physics: override, ...preset } = item;
    const { material, ...automatic } = preset;
    const { camera, ...withoutCamera } = item;
    return (
        <>
            <label>
                Physical material<select
                    aria-label="Physical material"
                    value={material ?? 'Automatic'}
                    onChange={(e) =>
                        studio.update(
                            e.target.value === 'Automatic'
                                ? automatic
                                : { ...preset, material: e.target.value as keyof typeof materials }
                        )}
                >
                    <option value="Automatic">Automatic · {materialFor(automatic)}</option>
                    {Object.keys(materials).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <small>
                {override ? 'Custom physics. Choosing a material resets the sliders.' : effects[materialFor(item)]}
            </small>
            <details>
                <summary>Physics</summary>
                <small>These settings change movement. Your colours and textures stay the same.</small>
                {controls.map((control) => (
                    <PhysicsSlider key={control.field} control={control} item={item} studio={studio} />
                ))}
                <button disabled={!override} onClick={() => studio.update(preset)}>Reset physics</button>
            </details>
            <button aria-pressed={studio.snapshot().tool === 'Camera'} onClick={() => studio.tool('Camera')}>
                Place camera block
            </button>
            {studio.snapshot().tool === 'Camera' && <small>Tap a block to mount the camera.</small>}
            {camera && (
                <>
                    {(['yaw', 'pitch'] as const).map((axis) => (
                        <label key={axis}>
                            {axis} · {camera[axis]}°<input
                                type="range"
                                min={axis === 'yaw' ? -180 : -85}
                                max={axis === 'yaw' ? 180 : 85}
                                value={camera[axis]}
                                onChange={(e) =>
                                    studio.update({ ...item, camera: { ...camera, [axis]: Number(e.target.value) } })}
                            />
                        </label>
                    ))}
                    <button onClick={() => studio.tryObject(item, 'Camera')}>Preview camera</button>
                    <button onClick={() => studio.update(withoutCamera)}>Remove camera</button>
                </>
            )}
        </>
    );
}

function PhysicsSlider({ item, studio, control }: RuleFocus & { control: typeof controls[number]; }) {
    const { field, name, min, max, unit, hint } = control;
    const physics = physicsFor(item);
    const [drag, setDrag] = useState<number>();
    function commit(value: number) {
        if (value !== physics[field]) {
            studio.update({ ...item, physics: { ...physics, [field]: value } });
        }
    }
    return (
        <div>
            <label style={{ display: 'grid', gridTemplateColumns: '1fr' }}>
                {name} · {drag ?? physics[field]}
                {unit}
                <input
                    type="range"
                    style={{ width: '100%', margin: 0 }}
                    aria-label={name}
                    min={min}
                    max={max}
                    step="0.01"
                    value={drag ?? physics[field]}
                    onPointerDown={(event) => {
                        event.currentTarget.setPointerCapture(event.pointerId);
                        setDrag(physics[field]);
                    }}
                    onChange={(event) => {
                        const value = event.target.valueAsNumber;
                        if (drag === undefined) {
                            commit(value);
                        }
                        else {
                            setDrag(value);
                        }
                    }}
                    onPointerUp={(event) => {
                        setDrag(undefined);
                        commit(event.currentTarget.valueAsNumber);
                    }}
                    onLostPointerCapture={() => setDrag(undefined)}
                />
            </label>
            <small>{hint}</small>
        </div>
    );
}
