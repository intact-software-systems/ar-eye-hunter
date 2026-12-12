import { Box, Brush, Circle, Eraser, Minus, PaintBucket, Pencil, Square } from 'lucide-react';
import { useCallback, useState } from 'react';

import type { Studio } from '../world/studio.ts';
import { DrawingBoard } from './drawing-board.tsx';
import { createSketch, type Sketch } from './extrusion.ts';
import { colours, finishes } from './palette.ts';
import { tools, type Stroke } from './stroke.ts';
import { createTrout } from './create-trout.ts';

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
        </div>
    );
}
export function DrawingTools({ studio }: { studio: Studio; }) {
    const [tool, changeTool] = useState<Stroke['tool']>('Pencil');
    const { ink } = studio.snapshot();
    const sketch = studio.sketch;
    const commit = useCallback((next: Sketch) => studio.paint(next), [studio]);
    const empty = !sketch.grid.some(Boolean);
    return (
        <main className="drawing">
            <nav className="tools">
                {tools.map((value) => {
                    const Icon = icons[value];
                    return (
                        <button key={value} aria-pressed={tool === value} onClick={() => changeTool(value)}>
                            <Icon />
                            {value}
                        </button>
                    );
                })}
            </nav>
            <div className="board">
                <DrawingBoard ink={ink} tool={tool} sketch={sketch} commit={commit} />
                {empty && (
                    <div className="guide">
                        <strong>Draw your first shape</strong>
                        <span>Paint the grid or try a starter.</span>
                        <button onClick={() => studio.paint(createTrout())}>Try the trout</button>
                    </div>
                )}
            </div>
            <div className="drawing-actions">
                <span>{studio.selection?.name ?? 'New sketch'} · 64 × 64</span>
                {!studio.selection && !empty && <button onClick={() => studio.paint(createSketch())}>Clear</button>}
                <button
                    className="primary"
                    onClick={() => studio.selection ? studio.mode('Build') : studio.beginPlacement('new')}
                >
                    <Box />Make 3D
                </button>
            </div>
            <Swatches studio={studio} />
        </main>
    );
}
