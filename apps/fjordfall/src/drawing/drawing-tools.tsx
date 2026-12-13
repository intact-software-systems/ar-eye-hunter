import { Box, Brush, Circle, Eraser, Minus, PaintBucket, Pencil, Square } from 'lucide-react';

import type { Studio } from '../world/studio.ts';
import { createTrout } from './create-trout.ts';
import { DrawingBoard } from './drawing-board.tsx';
import { createSketch } from './extrusion.ts';
import { colours, finishes } from './palette.ts';
import { tools } from './stroke.ts';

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
    const tool = studio.snapshot().drawTool;
    const sketch = studio.sketch;
    const empty = !sketch.grid.some(Boolean);
    return (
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
                <DrawingBoard studio={studio} tool={tool} />
                {empty && (
                    <div className="guide">
                        <strong>Draw your first shape</strong>
                        <span>Paint here or open Help for a quick tour.</span>
                        <button onClick={() => studio.paint(createTrout())}>Try the trout</button>
                    </div>
                )}
            </div>
            <div className="drawing-actions">
                <span>{studio.selection?.name ?? 'New sketch'} · 64 × 64</span>
                {!studio.selection && !empty && <button onClick={() => studio.paint(createSketch())}>Clear</button>}
                <button
                    className="primary"
                    onClick={() => studio.create()}
                >
                    <Box />Make 3D
                </button>
            </div>
            <Swatches studio={studio} />
        </main>
    );
}
