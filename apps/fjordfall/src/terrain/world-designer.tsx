import { useMemo, useState } from 'react';

import { PresetLibrary } from '../library/preset-library.tsx';
import { MaterialSlider } from '../materials/picker/material-slider.tsx';
import type { Quality } from '../scene/graphics-quality.ts';
import { LandscapeSurvey, previewPhases } from './authoring/landscape-survey.tsx';
import {
    SeasonChoice,
    TerrainChoice,
    WeatherChoice
} from './authoring/terrain-choice.tsx';
import { TerrainDetails, validSeed } from './authoring/terrain-details.tsx';
import { WeatherPreview } from './authoring/weather-preview.tsx';
import { LandscapePreview } from './landscape-preview.tsx';
import {
    climates,
    createTerrain,
    landscapes,
    sizes,
    type Generation,
    type Terrain
} from './landscapes.ts';
import { MapPainter } from './map/map-painter.tsx';
import { designTerrain } from './starter-terrain.ts';
import {
    isTemplateFile,
    readTemplateFile,
    type TemplateFile
} from './template-file.ts';
import './world-designer.css';

interface DesignerProps {
    readonly active: boolean;
    readonly locked: boolean;
    readonly quality: Quality;
    readonly create: (terrain: Terrain) => void;
}

interface Design {
    readonly landscape: Terrain['landscape'];
    readonly size: Terrain['size'];
    readonly seed: string;
    readonly overrides: Partial<Generation>;
    readonly weather: Terrain['weather'];
    readonly seasonal: Pick<Terrain, 'season' | 'iceWalking'>;
    readonly night: boolean;
    readonly minutes: Terrain['dayCycleMinutes'];
    readonly light: string;
    readonly mark: number | undefined;
    readonly atStart: boolean;
}

interface DesignControls {
    readonly design: Design;
    readonly change: (design: Design) => void;
}

interface TemplateProps extends DesignControls {
    readonly terrain: Terrain;
    readonly generation: Generation;
    readonly valid: boolean;
    readonly draw: () => void;
}

const initial: Design = {
    landscape: 'Fjordfall',
    size: 256,
    seed: '7',
    overrides: {},
    weather: 'Clear',
    seasonal: {},
    night: false,
    minutes: undefined,
    light: 'Start',
    mark: undefined,
    atStart: true
};

export function WorldDesigner({ active, locked, quality, create }: DesignerProps) {
    const { design, change, applyTemplate, undoTemplate } = useDesign();
    const [open, toggle] = useState(false);
    const [drawing, draw] = useState(false);
    const { ground, generation, terrain, valid } = useDesignTerrain(design, active);

    if (drawing) {
        return (
            <MapPainter
                active={active}
                terrain={ground}
                generation={generation}
                cancel={() => draw(false)}
                apply={(map, mark) => {
                    change({ ...design, mark, atStart: mark === undefined, overrides: { ...design.overrides, map } });
                    draw(false);
                }}
            />
        );
    }
    if (!active) {
        return null;
    }
    return (
        <>
            <div className="world-designer">
                <LandscapeSurvey
                    light={design.light}
                    mark={design.mark}
                    atStart={design.atStart}
                    showStart={(atStart) => change({ ...design, atStart })}
                    quality={quality}
                    terrain={terrain}
                />
                <GenerationControls
                    design={design}
                    change={change}
                    open={open}
                    toggle={toggle}
                    terrain={terrain}
                    generation={generation}
                />
            </div>
            {undoTemplate && <button onClick={undoTemplate}>Undo template</button>}
            <div className="row map-actions">
                <Templates
                    terrain={terrain}
                    design={design}
                    generation={generation}
                    valid={valid}
                    draw={() => draw(true)}
                    change={applyTemplate}
                />
                <button className="primary" disabled={!valid || locked} onClick={() => create(terrain)}>
                    Create world
                </button>
            </div>
        </>
    );
}

function useDesign() {
    const [design, change] = useState(initial);
    const [previous, remember] = useState<Design>();
    function applyTemplate(next: Design) {
        remember({ ...design, light: 'Start' });
        change(next);
    }
    const undoTemplate = previous && (() => {
        change(previous);
        remember(undefined);
    });
    return { design, change, applyTemplate, undoTemplate };
}

function useDesignTerrain(design: Design, active: boolean) {
    const { landscape, size, seed, overrides, weather, seasonal, night, minutes } = design;
    const valid = validSeed(seed);
    const value = valid ? Number(seed) : 0;
    const generation = useMemo<Generation>(() => ({
        mountains: 50,
        water: 50,
        islands: 50,
        climate: landscape === 'Snowlands' ? 'Polar' : 'Mild',
        vegetation: landscape === 'Blank world' ? 0 : 30,
        ...overrides
    }), [landscape, overrides]);
    const ground = useMemo(() => {
        const terrain = createTerrain(landscape, size, value);
        return active ? designTerrain({ ...terrain, generation, fog: 12 }) : terrain;
    }, [active, landscape, size, value, generation]);
    const terrain = useMemo(() => ({
        ...ground,
        ...seasonal,
        weather,
        night,
        ...(minutes ? { dayCycleMinutes: minutes } : {})
    }), [ground, seasonal, weather, night, minutes]);

    return { ground, generation, terrain, valid };
}

interface GenerationControlsProps extends DesignControls {
    readonly generation: Generation;
    readonly terrain: Terrain;
    readonly open: boolean;
    readonly toggle: (open: boolean) => void;
}

function GenerationControls({ design, change, open, toggle, terrain, generation }: GenerationControlsProps) {
    return (
        <div className="generation">
            <section aria-label="Terrain">
                <LandscapeControls design={design} change={change} />
            </section>
            <section aria-label="Sky">
                <SkyControls terrain={terrain} design={design} change={change} />
            </section>
            <section aria-label="Generation details">
                <TerrainDetails
                    open={open}
                    toggle={toggle}
                    seed={design.seed}
                    changeSeed={(seed) => change({ ...design, seed })}
                    cycle={{
                        minutes: design.minutes,
                        change: (minutes) => change({ ...design, minutes, light: 'Start' })
                    }}
                />
            </section>
            <section aria-label="Relief">
                <ReliefControls design={design} change={change} generation={generation} />
            </section>
        </div>
    );
}

function LandscapeControls({ design, change }: DesignControls) {
    const { landscape, size } = design;
    return (
        <>
            <TerrainChoice
                label="Landscape type"
                choices={landscapes}
                value={landscape}
                change={(landscape) => change({ ...design, landscape })}
            />
            <TerrainChoice
                label="World size"
                choices={sizes}
                value={size}
                unit=" m"
                change={(size) => change({ ...design, size })}
            />
        </>
    );
}

function SkyControls({ terrain, design, change }: DesignControls & { readonly terrain: Terrain; }) {
    return (
        <>
            <TerrainChoice
                label="Time of day"
                choices={['Day', 'Night']}
                value={design.night ? 'Night' : 'Day'}
                change={(time) => change({ ...design, night: time === 'Night', light: 'Start' })}
            />
            {design.minutes && (
                <TerrainChoice
                    label="Preview light"
                    choices={['Start', ...Object.keys(previewPhases)]}
                    value={design.light}
                    change={(light) => change({ ...design, light })}
                />
            )}
            <div className="sky-choice" onChange={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}>
                <div className="sky-sample" role="img" aria-label={terrain.weather + ' sample'}>
                    <div aria-hidden="true">
                        <WeatherPreview weather={terrain.weather} seconds={0} night />
                    </div>
                </div>
                <WeatherChoice
                    terrain={terrain}
                    change={(weather) => change({ ...design, weather })}
                />
            </div>
            <SeasonChoice value={design.seasonal} change={(seasonal) => change({ ...design, seasonal })} />
        </>
    );
}

function ReliefControls({ design, change, generation }: DesignControls & { readonly generation: Generation; }) {
    const { landscape, overrides } = design;
    function slider(key: Exclude<keyof Generation, 'climate' | 'map'>, name: string) {
        return (
            <MaterialSlider
                name={name}
                min={0}
                max={100}
                step={1}
                unit="%"
                current={generation[key]}
                onCommit={(n) => change({ ...design, overrides: { ...overrides, [key]: n } })}
            />
        );
    }
    return (
        <>
            <TerrainChoice
                label="Climate"
                choices={climates}
                value={generation.climate}
                change={(climate) => change({ ...design, overrides: { ...overrides, climate } })}
            />
            <div className="relief-controls">
                {landscape !== 'Blank world' && (
                    <>
                        {slider('mountains', 'Mountains')}
                        {slider('water', landscape === 'Sky Islands' ? 'Island gaps' : 'Water')}
                        {slider(
                            'islands',
                            landscape === 'Sky Islands' || landscape === 'Archipelago' ? 'Islands' : 'Ridges'
                        )}
                    </>
                )}
                {slider('vegetation', 'Vegetation')}
            </div>
        </>
    );
}

function Templates({ terrain, design, change, generation, valid, draw }: TemplateProps) {
    const { landscape, size, seed, minutes, night, weather } = design;
    return (
        <>
            <button onClick={draw}>Draw map</button>
            <PresetLibrary<TemplateFile>
                collection="templates"
                currentPreview={<LandscapePreview terrain={terrain} />}
                validate={isTemplateFile}
                readFile={readTemplateFile}
                create={(name) => ({
                    name,
                    format: 'fjordfall-template-v1',
                    landscape,
                    size,
                    seed: valid ? Number(seed) : -1,
                    generation,
                    ...design.seasonal,
                    ...(minutes ? { dayCycleMinutes: minutes } : {}),
                    night,
                    weather
                })}
                describe={(file) => (
                    <small>
                        {file.landscape} · {file.size} m · Seed {file.seed} · {file.weather} ·{' '}
                        {file.night ? 'Night' : 'Day'}
                        {file.season && ' · ' + file.season}
                        {file.iceWalking && ' · Skating'}
                        {file.dayCycleMinutes ? ' · ' + file.dayCycleMinutes + ' min cycle' : ''}
                        {file.generation.map ? ' · Painted map' : ''}
                    </small>
                )}
                apply={(file) =>
                    change({
                        ...initial,
                        landscape: file.landscape,
                        size: file.size,
                        seed: String(file.seed),
                        overrides: file.generation,
                        seasonal: {
                            ...(file.season && { season: file.season }),
                            ...(file.iceWalking && { iceWalking: true })
                        },
                        weather: file.weather,
                        night: file.night,
                        minutes: file.dayCycleMinutes
                    })}
            />
        </>
    );
}
