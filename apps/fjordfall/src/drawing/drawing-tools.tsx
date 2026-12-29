import {
    Box,
    Brush,
    Check,
    ChevronLeft,
    ChevronRight,
    Circle,
    Eraser,
    Lightbulb,
    Minus,
    PaintBucket,
    PanelLeftClose,
    PanelLeftOpen,
    Pencil,
    Square,
    WandSparkles
} from 'lucide-react';
import {
    useContext,
    useLayoutEffect,
    useRef,
    useState,
    type ReactNode,
    type RefObject
} from 'react';

import { PinnedTools } from '../controls/settings/pinned-tools.tsx';
import type { DrawingLayer } from '../layers/drawing-layers.ts';
import {
    DrawingOptionsMenu,
    StrokeWidth,
    type DrawingOptions
} from '../layers/drawing-options.tsx';
import { LayerPanel } from '../layers/layer-panel.tsx';
import { LiveDrawing, type DrawingFeed } from '../layers/live-drawing.tsx';
import { StarterPicker } from '../layers/starter-picker.tsx';
import { MaterialPicker } from '../materials/picker/material-picker.tsx';
import type { Studio } from '../world/studio.ts';
import { DrawingBoard } from './board/drawing-board.tsx';
import { tools } from './board/stroke.ts';
import { DrawingIdeas } from './drawing-ideas.tsx';
import { createSketch, type Sketch } from './extrusion.ts';
import { ChallengeGoalContext } from './guide/challenge-hints.tsx';
import { colours, finishes } from './palette.ts';
import { WakeDrawing } from './wake/wake-drawing.tsx';
import './paper.css';

interface DrawingControls {
    readonly studio: Studio;
    readonly options: DrawingOptions;
    readonly change: (options: DrawingOptions) => void;
    readonly fit: () => void;
}

interface DrawingStart {
    readonly world: string;
    readonly guide?: Sketch;
}

interface SurfaceProps extends DrawingControls {
    readonly feed: RefObject<DrawingFeed>;
    readonly started: boolean;
    readonly guide: Sketch | undefined;
    readonly setStart: (start: DrawingStart | undefined) => void;
    readonly empty: boolean;
    readonly frame: number;
    readonly layer: string;
    readonly starters: () => void;
}

interface ActionsProps extends DrawingControls {
    readonly ideas: () => void;
    readonly wake: () => void;
    readonly hideGuide: (() => void) | undefined;
    readonly select: (id: string) => void;
    readonly empty: boolean;
    readonly active: DrawingLayer | undefined;
    readonly starters: () => void;
}

const icons = { Pencil, Brush, Line: Minus, Rectangle: Square, Ellipse: Circle, Fill: PaintBucket, Eraser };
const defaultDrawingOptions: DrawingOptions = {
    width: 0,
    symmetry: 'Off',
    grid: true,
    lightPaper: false,
    live: false,
    pressure: false,
    steady: false,
    taper: false,
    curve: false,
    join: false,
    tolerance: 0
};
const toggleMirror = {
    Off: 'Left and right',
    'Left and right': 'Off',
    'Top and bottom': 'Both',
    Both: 'Top and bottom'
} as const;

interface SwatchesProps {
    readonly studio: Studio;
    readonly children?: ReactNode;
}

export function Swatches({ studio, children }: SwatchesProps) {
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
            {children}
            <ColourStrip studio={studio} material={material} colour={colour} />
            <MaterialPicker studio={studio} />
        </div>
    );
}

interface ColourStripProps {
    readonly studio: Studio;
    readonly material: number;
    readonly colour: number;
}

function ColourStrip({ studio, material, colour }: ColourStripProps) {
    const { strip, previous, next, updateArrows, pageColours } = useColourScroll(colour);
    return (
        <div className="colour-strip">
            <button aria-label="Previous colours" disabled={!previous} onClick={() => pageColours(-1)}>
                <ChevronLeft />
            </button>
            <div className="colours" ref={strip} onScroll={updateArrows}>
                {colours.map((value, index) => (
                    <button
                        key={value}
                        aria-label={'Colour ' + value}
                        aria-pressed={colour === index}
                        style={{ backgroundColor: value }}
                        onClick={() => studio.ink(material * colours.length + index + 1)}
                    >
                        {colour === index && <Check />}
                    </button>
                ))}
            </div>
            <button aria-label="Next colours" disabled={!next} onClick={() => pageColours(1)}>
                <ChevronRight />
            </button>
        </div>
    );
}

function useColourScroll(colour: number) {
    const strip = useRef<HTMLDivElement>(null);
    const [previous, setHasPrevious] = useState(false);
    const [next, setHasNext] = useState(false);

    function updateArrows() {
        const row = strip.current;
        if (row) {
            setHasPrevious(row.scrollLeft > 0);
            setHasNext(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
        }
    }

    useLayoutEffect(() => {
        const row = strip.current;
        if (!row) {
            return;
        }
        const revealSelection = () => {
            if (!row.clientWidth) {
                return;
            }
            const selected = row.children[colour].getBoundingClientRect();
            const bounds = row.getBoundingClientRect();
            row.scrollLeft += Math.min(0, selected.left - bounds.left) + Math.max(0, selected.right - bounds.right);
            updateArrows();
        };
        revealSelection();
        const observer = new ResizeObserver(revealSelection);
        observer.observe(row);
        return () => observer.disconnect();
    }, [colour]);

    function pageColours(direction: -1 | 1) {
        const row = strip.current;
        if (row) {
            const width = row.children[0].getBoundingClientRect().width;
            row.scrollLeft += direction * Math.floor(row.clientWidth / width) * width;
            updateArrows();
        }
    }
    return { strip, previous, next, updateArrows, pageColours };
}

function useDrawingTable(studio: Studio) {
    const [start, setStart] = useState<DrawingStart>();
    const [options, change] = useState<DrawingOptions>(defaultDrawingOptions);
    const [picker, showPicker] = useState<'starters' | 'ideas' | 'wake'>();

    const [frame, fit] = useState(0);
    const [selected, select] = useState('');
    const { world } = studio.snapshot();
    const layers = studio.selection ? undefined : world.sketch.layers;
    const guide = start?.world === world.id && !studio.selection ? start.guide : undefined;
    const active = layers?.find((layer) => layer.id === selected) ?? layers?.at(-1);
    const empty = !layers && !studio.sketch.grid.some(Boolean);

    function traceStarter(guide: Sketch) {
        setStart({ world: studio.snapshot().world.id, guide });
        showPicker(undefined);
    }

    function finish(id?: string) {
        showPicker(undefined);
        if (id) {
            select(id);
            setStart(undefined);
            fit(frame + 1);
        }
    }

    const settings = {
        studio,
        options,
        change,
        fit: () => fit(frame + 1),
        starters: () => showPicker('starters'),
        empty
    };
    return { settings, active, select, guide, start, setStart, picker, showPicker, frame, traceStarter, finish };
}

export function DrawingTools({ studio }: { readonly studio: Studio; }) {
    const { settings, active, select, guide, start, setStart, picker, showPicker, frame, traceStarter, finish } =
        useDrawingTable(studio);
    const { options, change } = settings;
    const { world, drawTool } = studio.snapshot();
    const feed = useRef<DrawingFeed>({ latest: studio.sketch });
    return (
        <>
            <DrawingPins {...settings} />
            <main className="drawing">
                <DrawingToolbar studio={studio} />
                <DrawingSurface
                    {...settings}
                    frame={frame}
                    feed={feed}
                    layer={active?.id ?? ''}
                    started={start?.world === world.id}
                    guide={guide}
                    setStart={setStart}
                />
                <DrawingActions
                    {...settings}
                    ideas={() => showPicker('ideas')}
                    wake={() => showPicker('wake')}
                    active={active}
                    select={select}
                    hideGuide={guide ? () => setStart(undefined) : undefined}
                />
                <Swatches studio={studio}>
                    {drawTool !== 'Pencil' && drawTool !== 'Fill' && (
                        <StrokeWidth compact options={options} change={change} />
                    )}
                    <button
                        className="paper-toggle"
                        aria-label="Paper contrast"
                        title={options.lightPaper ? 'Switch to dark paper' : 'Switch to light paper'}
                        aria-pressed={options.lightPaper}
                        onClick={() => {
                            if (!feed.current.busy?.()) {
                                change({ ...options, lightPaper: !options.lightPaper });
                            }
                        }}
                    >
                        Paper
                    </button>
                </Swatches>
                {picker === 'starters' && <StarterPicker studio={studio} trace={traceStarter} finish={finish} />}
                {picker === 'ideas' && <DrawingIdeas layer={active?.id ?? ''} studio={studio} finish={finish} />}
                {picker === 'wake' && <WakeDrawing studio={studio} close={() => showPicker(undefined)} />}
            </main>
        </>
    );
}

function DrawingPins({ studio, options, change, fit }: DrawingControls) {
    const active = {
        'Live 3D': options.live,
        Grid: options.grid,
        Mirror: ['Left and right', 'Both'].includes(options.symmetry),
        [studio.snapshot().drawTool]: true
    };
    return (
        <PinnedTools
            mode="Draw"
            disabled={() => !!studio.room?.signals.marking}
            active={(pin) => active[pin] === true}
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

function DrawingSurface(
    { studio, options, change, feed, frame, layer, starters, empty, started, guide, setStart }: SurfaceProps
) {
    const { drawTool, world } = studio.snapshot();
    const paper = useRef<HTMLDivElement>(null);
    function focusPaper() {
        setStart({ world: world.id });
        paper.current?.querySelector('canvas')?.focus();
    }

    return (
        <div className="board">
            <div className="ink-area" ref={paper}>
                {empty && !studio.room && !studio.selection && (!started || guide) && (
                    <span className="paper-invitation">
                        {guide ? 'Trace over me' : (
                            <>
                                <strong className="short-invitation">Drag to draw. It moves as one.</strong>
                                <strong>Drag here to draw</strong>
                                <span>It all moves together.</span>
                                <span>Place it, then draw again.</span>
                            </>
                        )}
                    </span>
                )}
                {!studio.room && <span className="paper-keys" id="paper-keys">Arrows to move · Space to draw</span>}
                <DrawingBoard
                    feed={feed}
                    key={world.id + ':' + frame}
                    options={options}
                    layer={layer}
                    studio={studio}
                    tool={drawTool}
                    guide={guide}
                />
                {empty && !started && (
                    <div className="guide">
                        <button title="Hide ideas and focus the paper" onClick={focusPaper}>
                            <Pencil />Draw mine
                        </button>
                        {!studio.selection && (
                            <button className="more-starters" aria-haspopup="dialog" onClick={starters}>
                                <Lightbulb />Ideas
                            </button>
                        )}
                    </div>
                )}
            </div>
            {options.live && <LiveDrawing feed={feed} hide={() => change({ ...options, live: false })} />}
        </div>
    );
}

function DrawingActions(
    { studio, options, change, fit, active, starters, select, empty, hideGuide, ideas, wake }: ActionsProps
) {
    const goal = useContext(ChallengeGoalContext);
    const sketch = studio.snapshot().world.sketch;
    const soloDrawing = !studio.selection && !studio.room;
    const marked = sketch.grid.some(Boolean);
    const next = soloDrawing && marked;

    return (
        <div className="drawing-actions">
            <span>{studio.selection?.name ?? active?.name ?? 'New sketch'} · 64 × 64</span>
            {hideGuide && <button className="hide-guide" onClick={hideGuide}>Hide guide</button>}
            {!studio.selection && !empty && !sketch.layers && (
                <button onClick={() => studio.paint(createSketch())}>Clear</button>
            )}
            <DrawingOptionsMenu
                starters={starters}
                studio={studio}
                layer={active?.id ?? ''}
                options={options}
                change={change}
                fit={fit}
            />
            {!studio.selection && <LayerPanel studio={studio} active={active?.id ?? ''} select={select} />}
            {soloDrawing && (
                <>
                    {marked && !hideGuide && (
                        <button
                            className="try-ideas"
                            aria-label="Make it magical"
                            title="Make it magical"
                            onClick={ideas}
                        >
                            <WandSparkles />
                            <span>Make it magical</span>
                        </button>
                    )}
                    <button
                        className="wake"
                        disabled={!marked}
                        aria-haspopup="dialog"
                        title="Preview a pose or animation"
                        onClick={wake}
                    >
                        Pose
                    </button>
                </>
            )}
            <button
                aria-current={goal === 'Make 3D' ? 'step' : undefined}
                aria-label="Make 3D"
                aria-description={next ? 'Next step after drawing' : undefined}
                className="primary"
                onClick={() => studio.create()}
            >
                {next ? <small>Next</small> : <Box />}
                <span>Make 3D</span>
            </button>
        </div>
    );
}

function DrawingToolbar({ studio }: { readonly studio: Studio; }) {
    const tool = studio.snapshot().drawTool;
    const [folded, fold] = useState(true);
    return (
        <nav className="tools" data-folded={folded}>
            {tools.map((value) => {
                const Icon = icons[value];
                return (
                    <button
                        data-tool={value}
                        data-shape={['Rectangle', 'Ellipse', 'Line'].includes(value)}
                        key={value}
                        aria-pressed={tool === value}
                        onClick={() => studio.drawTool(value)}
                    >
                        <Icon />
                        {value}
                    </button>
                );
            })}
            <button
                className="fold-tools"
                aria-expanded={!folded}
                aria-label={folded ? 'More tools' : 'Hide drawing tools'}
                onClick={() => fold(!folded)}
            >
                {folded ? <PanelLeftOpen /> : <PanelLeftClose />}
                {folded ? 'More tools' : 'Hide'}
            </button>
        </nav>
    );
}
