import { useState } from 'react';

import type { Studio } from '../world/studio.ts';
import {
    SeasonChoice,
    TerrainChoice,
    WeatherChoice
} from './authoring/terrain-choice.tsx';
import { DayCycle } from './day-cycle.tsx';
import {
    createTerrain,
    landscapes,
    sizes,
    terrainMaterials,
    type Terrain
} from './landscapes.ts';
import {
    editTerrain,
    modes,
    touchesCreation,
    type Brush,
    type Cell
} from './voxel-world.ts';

export interface TerrainTool extends Brush {
    readonly center: Cell;
}

interface BrushProps {
    readonly studio: Studio;
    readonly tool: TerrainTool;
}

interface EnvironmentProps {
    readonly terrain: Terrain;
    readonly save: (terrain: Terrain) => void;
}

export function openTerrain(studio: Studio) {
    studio.terrainTool({ center: { x: 3, y: 0, z: 4 }, mode: 'Raise', radius: 1, material: 'Grass' });
}

export function TerrainEditor({ studio }: { readonly studio: Studio; }) {
    const { world, terrainTool: tool } = studio.snapshot();
    const terrain = world.terrain;
    const [type, setType] = useState<Terrain['landscape']>(terrain?.landscape ?? 'Fjordfall');
    const [size, setSize] = useState<Terrain['size']>(terrain?.size ?? 256);
    if (!tool) {
        return <button onClick={() => openTerrain(studio)}>Terrain</button>;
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
            <TerrainChoice label="Landscape type" choices={landscapes} value={type} change={setType} />
            <TerrainChoice label="World size" choices={sizes} value={size} change={setSize} unit=" m" />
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
                    <BrushControls studio={studio} tool={tool} />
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
                    <EnvironmentControls terrain={terrain} save={save} />
                </>
            )}
        </>
    );
}

function BrushControls({ studio, tool }: BrushProps) {
    return (
        <>
            <TerrainChoice
                label="Brush"
                choices={modes}
                value={tool.mode}
                change={(mode) => studio.terrainTool({ ...tool, mode })}
            />
            <TerrainChoice
                label="Surface"
                choices={terrainMaterials}
                value={tool.material}
                change={(material) => studio.terrainTool({ ...tool, material })}
            />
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
                            onChange={(e) => {
                                const coordinate = Math.max(-1000, Math.min(1000, Math.floor(Number(e.target.value))));
                                studio.terrainTool({ ...tool, center: { ...tool.center, [axis]: coordinate } });
                            }}
                        />
                    </label>
                ))}
            </div>
        </>
    );
}

function EnvironmentControls({ terrain, save }: EnvironmentProps) {
    return (
        <>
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
            <WeatherChoice
                night={terrain.night}
                minutes={terrain.dayCycleMinutes}
                value={terrain.weather}
                change={(weather) => save({ ...terrain, weather })}
            />
            <SeasonChoice
                value={terrain}
                change={(settings) => {
                    const { season, iceWalking, ...original } = terrain;
                    save({ ...original, ...settings });
                }}
            />
            <label>
                Fog<input
                    type="range"
                    value={terrain.fog}
                    onChange={(e) => save({ ...terrain, fog: Number(e.target.value) })}
                />
            </label>
        </>
    );
}
