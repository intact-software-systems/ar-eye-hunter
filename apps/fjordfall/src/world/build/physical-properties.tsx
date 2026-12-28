import { MaterialSlider } from '../../materials/picker/material-slider.tsx';
import {
    materialFor,
    materials,
    physicsFor
} from '../../play/physics/material-physics.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../fjord-world.ts';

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
        hint: 'Higher gravity pulls you down faster after using Springboard.'
    }
] as const;

function CargoSettings({ item, studio }: RuleFocus) {
    const { cargo, ...fixed } = item;
    return (
        <>
            <label>
                Invention cargo<select
                    value={cargo ?? ''}
                    onChange={(event) => {
                        const value = event.target.value;
                        studio.update(
                            value === 'Push' || value === 'Lift' ? { ...item, solid: true, cargo: value } : fixed
                        );
                    }}
                >
                    <option value="">Off</option>
                    <option disabled={!!item.swim} value="Push">Push on contact</option>
                    <option disabled={!!item.swim} value="Lift">Lift and carry</option>
                </select>
            </label>
            <small>
                {item.swim ? 'Remove Swim before using this drawing as cargo.' : cargo && !item.solid
                    ? 'Turn on Solid to move cargo.'
                    : cargo === 'Lift'
                    ? 'In solo play, drive up to this drawing. Tap Lift, drive to a clear spot and tap Unload.'
                    : 'In solo play, drive into this drawing or send a moving platform against it. Choosing cargo turns on Solid.'}
            </small>
        </>
    );
}

interface MovementSpeedProps {
    readonly speed: number;
    readonly max?: number;
    readonly change: (speed: number) => void;
}

export function MovementSpeed({ speed, max = 16, change }: MovementSpeedProps) {
    return (
        <label>
            Speed · {speed} m/s<input
                type="range"
                min={1}
                max={max}
                value={speed}
                aria-valuetext={speed + ' m/s'}
                onChange={(event) => change(event.target.valueAsNumber)}
            />
        </label>
    );
}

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
                <CargoSettings item={item} studio={studio} />
                <br />
                <PhysicsSliders item={item} change={(next) => studio.update(next)} />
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

interface PhysicsSlidersProps {
    readonly item: WorldObject;
    readonly change: (item: WorldObject) => void;
}

export function PhysicsSliders({ item, change }: PhysicsSlidersProps) {
    const physics = physicsFor(item);
    const { physics: override, ...preset } = item;
    return (
        <>
            <small>These settings change movement. Your colours and textures stay the same.</small>
            {controls.map((control) => (
                <MaterialSlider
                    key={control.field}
                    {...control}
                    step={0.01}
                    current={physics[control.field]}
                    onCommit={(value) => change({ ...item, physics: { ...physics, [control.field]: value } })}
                />
            ))}
            <button disabled={!override} onClick={() => change(preset)}>Reset physics</button>
        </>
    );
}
