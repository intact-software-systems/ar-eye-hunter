import { Box, Brush, Circle, Eraser, Minus, PaintBucket, Pencil, Square } from 'lucide-react';
import { useContext, useRef, useState } from 'react';

import { PinnedTools } from '../controls/settings/pinned-tools.tsx';
import type { DrawingLayer } from '../layers/drawing-layers.ts';
import { DrawingOptionsMenu, type DrawingOptions } from '../layers/drawing-options.tsx';
import { LayerPanel } from '../layers/layer-panel.tsx';
import { LiveDrawing, type DrawingFeed } from '../layers/live-drawing.tsx';
import { StarterPicker } from '../layers/starter-picker.tsx';
import { MaterialPicker } from '../materials/material-picker.tsx';
import type { Studio } from '../world/studio.ts';
import { DrawingBoard } from './board/drawing-board.tsx';
import { tools } from './board/stroke.ts';
import { createTrout } from './create-trout.ts';
import { createSketch, type Sketch } from './extrusion.ts';
import { ChallengeGoalContext } from './guide/challenge-hints.tsx';
import { colours, finishes } from './palette.ts';

const icons = { Pencil, Brush, Line: Minus, Rectangle: Square, Ellipse: Circle, Fill: PaintBucket, Eraser };
export function Swatches({ studio }: { studio: Studio; }) {
    const { ink } = studio.snapshot();
    const material = Math.floor((ink - 1) / colours.length);
    const colour = (ink - 1) % colours.length;
    return (
        <div className="swatches">
            <select
                aria-label="Material"
                value={material}
                onChange={(event) => studio.ink(1 + colour + Number(event.target.value) * colours.length)}
            >
                {finishes.map((value, index) => <option key={value} value={index}>{value}</option>)}
            </select>
            <div className="colours">
                {colours.map((value, index) => (
                    <button
                        key={value}
                        aria-label={'Colour ' + value}
                        aria-pressed={colour === index}
                        style={{ backgroundColor: value }}
                        onClick={() => studio.ink(material * colours.length + index + 1)}
                    />
                ))}
            </div>
            <MaterialPicker studio={studio} />
        </div>
    );
}
const defaultDrawingOptions: DrawingOptions = {
    width: 0,
    symmetry: 'Off',
    grid: true,
    live: false,
    pressure: false,
    steady: false,
    taper: false,
    curve: false,
    join: false,
    tolerance: 0
};
const troutGuide = createTrout();
const toggleMirror = {
    Off: 'Left and right',
    'Left and right': 'Off',
    'Top and bottom': 'Both',
    Both: 'Top and bottom'
} as const;
export function DrawingTools({ studio }: { studio: Studio; }) {
    const [start, setStart] = useState<DrawingStart>();
    const [options, change] = useState<DrawingOptions>(defaultDrawingOptions);
    const [starters, showStarters] = useState(false);

    const [frame, fit] = useState(0);
    const [selected, select] = useState('');
    const { world } = studio.snapshot();
    const layers = studio.selection ? undefined : world.sketch.layers;
    const guide = start?.world === world.id && !studio.selection ? start.guide : undefined;
    const active = layers?.find((l) => l.id === selected) ?? layers?.at(-1);
    const empty = !layers && !studio.sketch.grid.some(Boolean);
    const settings = { studio, options, change, fit: () => fit(frame + 1), starters: () => showStarters(true), empty };
    return (
        <>
            <DrawingPins {...settings} />
            <main className="drawing">
                <DrawingToolbar studio={studio} />
                <DrawingSurface
                    {...settings}
                    frame={frame}
                    layer={active?.id ?? ''}
                    started={start?.world === world.id}
                    guide={guide}
                    setStart={setStart}
                />
                <DrawingActions
                    {...settings}
                    active={active}
                    select={select}
                    hideGuide={guide ? () => setStart(undefined) : undefined}
                />
                <Swatches studio={studio} />
                {starters && (
                    <StarterPicker
                        studio={studio}
                        trace={(guide) => {
                            setStart({ world: studio.snapshot().world.id, guide });
                            showStarters(false);
                        }}
                        finish={(id) => {
                            showStarters(false);
                            if (id) {
                                select(id);
                                setStart(undefined);
                                fit(frame + 1);
                            }
                        }}
                    />
                )}
            </main>
        </>
    );
}

interface DrawingControls {
    readonly studio: Studio;
    readonly options: DrawingOptions;
    readonly change: (options: DrawingOptions) => void;
    readonly fit: () => void;
}
function DrawingPins({ studio, options, change, fit }: DrawingControls) {
    const tool = studio.snapshot().drawTool;
    return (
        <PinnedTools
            mode="Draw"
            disabled={() => !!studio.room?.signals.marking}
            active={(pin) => {
                if (pin === 'Live 3D') {
                    return options.live;
                }
                if (pin === 'Grid') {
                    return options.grid;
                }
                if (pin === 'Mirror') {
                    return options.symmetry === 'Left and right' || options.symmetry === 'Both';
                }
                return pin === tool;
            }}
            choose={(pin) => {
                switch (pin) {
                    case 'Live 3D':
                        change({ ...options, live: !options.live });
                        break;
                    case 'Grid':
                        change({ ...options, grid: !options.grid });
                        break;
                    case 'Fit':
                        fit();
                        break;
                    case 'Mirror':
                        change({ ...options, symmetry: toggleMirror[options.symmetry] });
                        break;
                    default:
                        studio.drawTool(pin);
                }
            }}
        />
    );
}
interface DrawingStart {
    readonly world: string;
    readonly guide?: Sketch;
}
interface SurfaceProps extends DrawingControls {
    readonly started: boolean;
    readonly guide: Sketch | undefined;
    readonly setStart: (start: DrawingStart | undefined) => void;
    readonly empty: boolean;
    readonly frame: number;
    readonly layer: string;
    readonly starters: () => void;
}
function DrawingSurface(
    { studio, options, change, frame, layer, starters, empty, started, guide, setStart }: SurfaceProps
) {
    const tool = studio.snapshot().drawTool;
    const sketch = studio.sketch;
    const feed = useRef<DrawingFeed>({ latest: sketch });

    const world = studio.snapshot().world.id;

    return (
        <div className="board">
            <div className="ink-area">
                <DrawingBoard
                    feed={feed}
                    key={world + ':' + frame}
                    options={options}
                    layer={layer}
                    studio={studio}
                    tool={tool}
                    guide={guide}
                />
                {empty && !started && (
                    <div className="guide">
                        <strong>Draw your first shape</strong>
                        <span>Start with a fish or draw anything you like.</span>
                        <div className="fish-start">
                            <button onClick={() => setStart({ world })}>Draw mine</button>
                            <button onClick={() => setStart({ world, guide: troutGuide })}>Trace one</button>
                            <button onClick={() => studio.paint(createTrout())}>Try the trout</button>
                        </div>
                        {!studio.selection && (
                            <button
                                className="more-starters"
                                onClick={starters}
                            >
                                More starters
                            </button>
                        )}
                    </div>
                )}
            </div>
            {options.live && <LiveDrawing feed={feed} hide={() => change({ ...options, live: false })} />}
        </div>
    );
}
interface ActionsProps extends DrawingControls {
    readonly hideGuide: (() => void) | undefined;
    readonly select: (id: string) => void;
    readonly empty: boolean;
    readonly active: DrawingLayer | undefined;
    readonly starters: () => void;
}
function DrawingActions({ studio, options, change, fit, active, starters, select, empty, hideGuide }: ActionsProps) {
    const goal = useContext(ChallengeGoalContext);
    const sketch = studio.snapshot().world.sketch;

    return (
        <div className="drawing-actions">
            <span>{studio.selection?.name ?? active?.name ?? 'New sketch'} · 64 × 64</span>
            {hideGuide && <button className="hide-guide" onClick={hideGuide}>Hide guide</button>}
            <DrawingOptionsMenu
                starters={starters}
                studio={studio}
                layer={active?.id ?? ''}
                options={options}
                change={change}
                fit={fit}
            />
            {!studio.selection && <LayerPanel studio={studio} active={active?.id ?? ''} select={select} />}
            {!studio.selection && !empty && !sketch.layers && (
                <button onClick={() => studio.paint(createSketch())}>Clear</button>
            )}
            <button
                aria-current={goal === 'Make 3D' ? 'step' : undefined}
                className="primary"
                onClick={() => studio.create()}
            >
                <Box />Make 3D
            </button>
        </div>
    );
}
function DrawingToolbar({ studio }: { studio: Studio; }) {
    const tool = studio.snapshot().drawTool;
    return (
        <nav className="tools">
            {tools.map((value) => {
                const Icon = icons[value];
                return (
                    <button key={value} aria-pressed={tool === value} onClick={() => studio.drawTool(value)}>
                        <Icon />
                        {value}
                    </button>
                );
            })}
        </nav>
    );
}
