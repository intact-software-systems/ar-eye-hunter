import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { LandmarkGallery } from '../library/gallery/landmark-gallery.tsx';
import type { Studio } from '../world/studio.ts';
import { PostLine } from './authoring/post-line.tsx';
import { RoomBuilder } from './authoring/room-builder.tsx';
import {
    SeasonChoice,
    TerrainChoice,
    WeatherChoice
} from './authoring/terrain-choice.tsx';
import { TerrainDetails, validSeed } from './authoring/terrain-details.tsx';
import {
    editTerrain,
    modes,
    touchesCreation,
    type Brush
} from './edit-terrain.ts';
import { LandscapePreview } from './landscape-preview.tsx';
import {
    createTerrain,
    landscapes,
    sizes,
    terrainMaterials,
    type Terrain
} from './landscapes.ts';
import type { Cell } from './voxel-world.ts';
import './terrain-editor.css';

export interface TerrainTool extends Brush {
    readonly center: Cell;
}

interface BrushProps extends EnvironmentProps {
    readonly studio: Studio;
    readonly tool: TerrainTool;
}

interface EnvironmentProps {
    readonly terrain: Terrain;
    readonly save: (terrain: Terrain) => void;
}

interface TerrainProposal {
    readonly original: Terrain;
    readonly replacement: Terrain;
}

interface TerrainSettingsProps {
    readonly studio: Studio;
    readonly terrain: Terrain | undefined;
    readonly save: (terrain: Terrain) => void;
}

interface TerrainPreviewProps {
    readonly studio: Studio;
    readonly proposal: TerrainProposal;
    readonly cancel: () => void;
}

export function openTerrain(studio: Studio) {
    studio.terrainTool({ center: { x: 3, y: 0, z: 4 }, mode: 'Raise', radius: 1, material: 'Grass' });
}

export function TerrainEditor({ studio, done }: { readonly studio: Studio; readonly done: () => void; }) {
    const { world, terrainTool: tool } = studio.snapshot();
    const terrain = world.terrain;
    const editor = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const panel = editor.current;
        panel?.querySelector('select')?.focus({ preventScroll: true });
        panel?.scrollIntoView({ block: 'start' });
    }, [!!terrain]);
    if (!tool) {
        return null;
    }

    function save(terrain: Terrain) {
        return studio.commit({ ...world, terrain });
    }
    return (
        <div className="terrain-editor" ref={editor}>
            {terrain && !studio.room && (
                <>
                    <RoomBuilder studio={studio} />
                    <PostLine studio={studio} />
                </>
            )}
            {terrain && <BrushControls studio={studio} tool={tool} terrain={terrain} save={save} />}
            <div className="row landscape-actions">
                <LandmarkGallery studio={studio} />
                <button onClick={done}>Done</button>
            </div>
            {terrain && (
                <section aria-label="Sky">
                    <h2>Weather & light</h2>
                    <EnvironmentControls terrain={terrain} save={save} />
                </section>
            )}
            <TerrainSettings studio={studio} terrain={terrain} save={save} />
        </div>
    );
}

function TerrainSettings({ studio, terrain, save }: TerrainSettingsProps) {
    const [type, setType] = useState<Terrain['landscape']>(terrain?.landscape ?? 'Fjordfall');
    const [size, setSize] = useState<Terrain['size']>(terrain?.size ?? 256);
    const [seed, changeSeed] = useState(String(terrain?.seed ?? 715));
    const [open, toggle] = useState(false);
    const [proposal, preview] = useState<TerrainProposal>();
    const trigger = useRef<HTMLButtonElement>(null);
    function dismiss() {
        preview(undefined);
        trigger.current?.focus();
    }
    function generate() {
        if (!terrain) {
            save(createTerrain(type, size, Number(seed)));
            return;
        }
        const { generation, ...settings } = terrain;
        preview({
            original: terrain,
            replacement: { ...settings, landscape: type, size, seed: Number(seed), edits: {} }
        });
    }
    return (
        <section aria-label="Terrain">
            <h2>Terrain</h2>
            <TerrainChoice label="Landscape type" choices={landscapes} value={type} change={setType} />
            <TerrainChoice label="World size" choices={sizes} value={size} change={setSize} unit=" m" />
            <TerrainDetails
                open={open}
                toggle={toggle}
                seed={seed}
                changeSeed={changeSeed}
                cycle={terrain
                    ? {
                        minutes: terrain.dayCycleMinutes,
                        change: (minutes) => {
                            const { dayCycleMinutes, ...fixed } = terrain;
                            save(minutes ? { ...fixed, dayCycleMinutes: minutes } : fixed);
                        }
                    }
                    : undefined}
            />
            <button
                ref={trigger}
                className={terrain ? undefined : 'primary'}
                disabled={!validSeed(seed)}
                onClick={generate}
            >
                {terrain ? 'Preview terrain' : 'Create terrain'}
            </button>
            {proposal && <TerrainPreview proposal={proposal} cancel={dismiss} studio={studio} />}
        </section>
    );
}

function TerrainPreview({ studio, proposal, cancel }: TerrainPreviewProps) {
    const { original, replacement } = proposal;
    const [issue, setIssue] = useState('');
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    function close() {
        dialog.current?.close();
        cancel();
    }
    function replace() {
        const current = studio.snapshot();
        if (!jsonEquals(current.world.terrain, original)) {
            setIssue('Terrain changed. Cancel and preview again to see the latest changes.');
            return;
        }
        if (studio.commit({ ...current.world, terrain: replacement })) {
            close();
            return;
        }
        const result = studio.snapshot();
        setIssue(
            result !== current && result.notice ? result.notice : 'Cannot replace terrain right now. Try again later.'
        );
    }
    return (
        <dialog className="terrain-preview" ref={dialog} aria-label="Terrain preview" onCancel={close}>
            <h2>{replacement.landscape} · {replacement.size} m</h2>
            <LandscapePreview terrain={replacement} />
            {issue
                ? <p role="alert">{issue}</p>
                : <p>Replace the map and all terrain edits? Creations stay in place. You can undo this.</p>}
            <div className="row">
                <button onClick={close}>Cancel</button>
                <button className="primary" onClick={replace}>Replace terrain</button>
            </div>
        </dialog>
    );
}

function BrushControls({ studio, tool, terrain, save }: BrushProps) {
    function apply() {
        if (touchesCreation(studio.snapshot().world, tool)) {
            studio.message('Move the brush clear of creations and the spawn point.');
            return;
        }
        save(editTerrain(terrain, tool.center, tool));
    }
    return (
        <section aria-label="Ground tools">
            <div className="brush-actions">
                <TerrainChoice
                    label="Brush"
                    choices={modes}
                    value={tool.mode}
                    change={(mode) => studio.terrainTool({ ...tool, mode })}
                />
                <button className="primary" onClick={apply}>Apply brush</button>
            </div>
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
            <small>
                Tap a spot on the map, then apply the brush. Paint a continuous Road under both ends of a walk to guide
                friends around bends.
            </small>
            <BrushCoordinates tool={tool} studio={studio} />
        </section>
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
            <WeatherChoice
                terrain={terrain}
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

function BrushCoordinates({ tool, studio }: Pick<BrushProps, 'tool' | 'studio'>) {
    return (
        <>
            <details
                onToggle={({ currentTarget }) => {
                    if (currentTarget.open) {
                        currentTarget.scrollIntoView({ block: 'nearest' });
                    }
                }}
            >
                <summary>Coordinates</summary>
                <small>Adjust Y to dig or place a block underground.</small>
                <div className="row">
                    {(['x', 'y', 'z'] as const).map((axis) => (
                        <label key={axis}>
                            {axis}
                            <input
                                aria-label={'Terrain ' + axis.toUpperCase()}
                                type="number"
                                value={tool.center[axis]}
                                onChange={(e) => {
                                    const coordinate = Math.max(
                                        -1000,
                                        Math.min(1000, Math.floor(Number(e.target.value)))
                                    );
                                    studio.terrainTool({ ...tool, center: { ...tool.center, [axis]: coordinate } });
                                }}
                            />
                        </label>
                    ))}
                </div>
            </details>
        </>
    );
}
