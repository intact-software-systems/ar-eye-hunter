import { materialFor, materials, physicsFor } from '../play/material-physics.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
export function PhysicalProperties({ item, studio }: RuleFocus) {
    const physics = physicsFor(item);
    const { physics: override, ...automatic } = item;
    const { camera, ...withoutCamera } = item;
    return (
        <>
            <label>
                Material<select
                    value={materialFor(item)}
                    onChange={(e) =>
                        studio.update({ ...automatic, material: e.target.value as keyof typeof materials })}
                >
                    {Object.keys(materials).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <details>
                <summary>Physics</summary>
                {(['weight', 'grip', 'restitution', 'gravity'] as const).map((field) => (
                    <label key={field}>
                        {field} · {physics[field]}
                        {field === 'gravity' ? ' m/s²' : field === 'weight' ? ' kg' : ''}
                        <input
                            type="range"
                            min={field === 'weight' ? 0.1 : 0}
                            max={field === 'gravity' ? 30 : field === 'weight' ? 10 : field === 'grip' ? 2 : 1}
                            step="0.01"
                            value={physics[field]}
                            onChange={(e) =>
                                studio.update({ ...item, physics: { ...physics, [field]: Number(e.target.value) } })}
                        />
                    </label>
                ))}
                <button disabled={!override} onClick={() => studio.update(automatic)}>Reset physics</button>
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
