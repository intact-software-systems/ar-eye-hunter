import { Box, Brush, Circle, Eraser, Minus, PaintBucket, Pencil, Square } from 'lucide-react';
import { useRef, useState } from 'react';
import { PinnedTools } from '../controls/settings/pinned-tools.tsx';
import { LiveDrawing, type DrawingFeed } from '../layers/live-drawing.tsx';
import { StarterPicker } from '../layers/starter-picker.tsx';
import { MaterialPicker } from '../materials/material-picker.tsx';

import { DrawingOptionsMenu, type DrawingOptions } from '../layers/drawing-options.tsx';
import { LayerPanel } from '../layers/layer-panel.tsx';
import type { Studio } from '../world/studio.ts';
import { DrawingBoard } from './board/drawing-board.tsx';
import { tools } from './board/stroke.ts';
import { createTrout } from './create-trout.ts';
import { createSketch } from './extrusion.ts';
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
const troutGuide = createTrout();
const toggleMirror = {
    Off: 'Left and right',
    'Left and right': 'Off',
    'Top and bottom': 'Both',
    Both: 'Top and bottom'
} as const;
export function DrawingTools({ studio }: { studio: Studio; }) {
    const tool = studio.snapshot().drawTool;
    const sketch = studio.sketch;
    const feed = useRef<DrawingFeed>({ latest: sketch });
    const [start, setStart] = useState<{ world: string; trace: boolean; }>();
    const world = studio.snapshot().world.id;
    const tracing = start?.world === world && start.trace && !studio.selection;
    const [options, change] = useState<DrawingOptions>({
        width: 0,
        symmetry: 'Off',
        grid: true,
        live: false,
        pressure: false
    });
    const [starters, showStarters] = useState(false);
    const [frame, fit] = useState(0);
    const [selected, select] = useState('');
    const layers = studio.selection ? undefined : studio.snapshot().world.sketch.layers;
    const active = layers?.find((l) => l.id === selected) ?? layers?.at(-1);
    const empty = !layers && !sketch.grid.some(Boolean);
    return (
        <>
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
                            fit(frame + 1);
                            break;
                        case 'Mirror':
                            change({ ...options, symmetry: toggleMirror[options.symmetry] });
                            break;
                        default:
                            studio.drawTool(pin);
                    }
                }}
            />
            <main className="drawing">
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
                <div className="board">
                    <div className="ink-area">
                        <DrawingBoard
                            feed={feed}
                            key={world + ':' + frame}
                            options={options}
                            layer={active?.id ?? ''}
                            studio={studio}
                            tool={tool}
                            guide={tracing ? troutGuide : undefined}
                        />
                        {tracing && (
                            <button className="hide-guide" onClick={() => setStart(undefined)}>Hide guide</button>
                        )}
                        {empty && start?.world !== world && (
                            <div className="guide">
                                <strong>Draw your first shape</strong>
                                <span>Start with a fish or draw anything you like.</span>
                                <div className="fish-start">
                                    <button onClick={() => setStart({ world, trace: false })}>Draw mine</button>
                                    <button onClick={() => setStart({ world, trace: true })}>Trace one</button>
                                    <button onClick={() => studio.paint(createTrout())}>Try the trout</button>
                                </div>
                                {!studio.selection && (
                                    <button
                                        className="more-starters"
                                        onClick={() => showStarters(true)}
                                    >
                                        More starters
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                    {options.live && <LiveDrawing feed={feed} hide={() => change({ ...options, live: false })} />}
                </div>
                <div className="drawing-actions">
                    <span>{studio.selection?.name ?? active?.name ?? 'New sketch'} · 64 × 64</span>
                    <DrawingOptionsMenu
                        starters={() => showStarters(true)}
                        studio={studio}
                        layer={active?.id ?? ''}
                        options={options}
                        change={change}
                        fit={() => fit(frame + 1)}
                    />
                    {!studio.selection && <LayerPanel studio={studio} active={active?.id ?? ''} select={select} />}
                    {!studio.selection && !empty && !layers && (
                        <button onClick={() => studio.paint(createSketch())}>Clear</button>
                    )}
                    <button
                        className="primary"
                        onClick={() => studio.create()}
                    >
                        <Box />Make 3D
                    </button>
                </div>
                <Swatches studio={studio} />
                {starters && (
                    <StarterPicker
                        studio={studio}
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
