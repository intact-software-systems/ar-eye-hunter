import { useState } from 'react';
import type { Studio } from '../world/studio.ts';
import { DayCycle } from './day-cycle.tsx';
import { createTerrain, landscapes, sizes, terrainMaterials, type Terrain } from './landscapes.ts';
import { editTerrain, modes, touchesCreation, type Brush, type Cell } from './voxel-world.ts';

export interface TerrainTool extends Brush {
    readonly center: Cell;
}
export function openTerrain(studio: Studio) {
    studio.terrainTool({ center: { x: 3, y: 0, z: 4 }, mode: 'Raise', radius: 1, material: 'Grass' });
}
export function TerrainEditor({ studio }: { studio: Studio; }) {
    const { world, terrainTool: tool } = studio.snapshot();
    const terrain = world.terrain;
    const [type, setType] = useState<Terrain['landscape']>(terrain?.landscape ?? 'Fjordfall');
    const [size, setSize] = useState<Terrain['size']>(terrain?.size ?? 256);
    if (!tool) {
        return (
            <button onClick={() => openTerrain(studio)}>
                Terrain
            </button>
        );
    }
    function save(terrain: Terrain) {
        studio.commit({ ...world, terrain });
    }
    return (
        <>
            <div className="row">
                <h2>Terrain</h2>
                <button onClick={() => studio.terrainTool()}>Done</button>
            </div>
            <label>
                Landscape type<select value={type} onChange={(e) => setType(e.target.value as Terrain['landscape'])}>
                    {landscapes.map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            <label>
                World size<select value={size} onChange={(e) => setSize(Number(e.target.value) as Terrain['size'])}>
                    {sizes.map((size) => <option key={size} value={size}>{size} m</option>)}
                </select>
            </label>
            <button
                onClick={() => {
                    if (!terrain || window.confirm('Replace the current terrain? You can undo this.')) {
                        save(createTerrain(type, size, 715));
                    }
                }}
            >
                {terrain ? 'Replace terrain' : 'Create terrain'}
            </button>
            {terrain && (
                <>
                    <label>
                        Brush<select
                            value={tool.mode}
                            onChange={(e) => studio.terrainTool({ ...tool, mode: e.target.value as Brush['mode'] })}
                        >
                            {modes.map((mode) => <option key={mode}>{mode}</option>)}
                        </select>
                    </label>
                    <label>
                        Surface<select
                            value={tool.material}
                            onChange={(e) =>
                                studio.terrainTool({ ...tool, material: e.target.value as Brush['material'] })}
                        >
                            {terrainMaterials.map((material) => <option key={material}>{material}</option>)}
                        </select>
                    </label>
                    <label>
                        Radius · {tool.radius} m<input
                            type="range"
                            min="0"
                            max="8"
                            value={tool.radius}
                            onChange={(e) => studio.terrainTool({ ...tool, radius: Number(e.target.value) })}
                        />
                    </label>
                    <p>Tap a spot on the map. Adjust Y to dig or place a block underground.</p>
                    <div className="row">
                        {(['x', 'y', 'z'] as const).map((axis) => (
                            <label key={axis}>
                                {axis}
                                <input
                                    aria-label={'Terrain ' + axis.toUpperCase()}
                                    type="number"
                                    value={tool.center[axis]}
                                    onChange={(e) =>
                                        studio.terrainTool({
                                            ...tool,
                                            center: {
                                                ...tool.center,
                                                [axis]: Math.max(
                                                    -1000,
                                                    Math.min(1000, Math.floor(Number(e.target.value)))
                                                )
                                            }
                                        })}
                                />
                            </label>
                        ))}
                    </div>
                    <button
                        className="primary"
                        onClick={() => {
                            if (touchesCreation(world, tool)) {
                                studio.message('Move the brush clear of creations and the spawn point.');
                                return;
                            }
                            save(editTerrain(terrain, tool.center, tool));
                        }}
                    >
                        Apply brush
                    </button>
                    <label>
                        Night<input
                            type="checkbox"
                            checked={terrain.night}
                            onChange={() => save({ ...terrain, night: !terrain.night })}
                        />
                    </label>
                    <DayCycle
                        minutes={terrain.dayCycleMinutes}
                        change={(minutes) => {
                            const { dayCycleMinutes, ...fixed } = terrain;
                            save(minutes ? { ...fixed, dayCycleMinutes: minutes } : fixed);
                        }}
                    />
                    <label>
                        Weather<select
                            value={terrain.weather}
                            onChange={(e) => save({ ...terrain, weather: e.target.value as Terrain['weather'] })}
                        >
                            {['Clear', 'Snow', 'Rain'].map((name) => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                    <label>
                        Fog<input
                            type="range"
                            value={terrain.fog}
                            onChange={(e) => save({ ...terrain, fog: Number(e.target.value) })}
                        />
                    </label>
                </>
            )}
        </>
    );
}
