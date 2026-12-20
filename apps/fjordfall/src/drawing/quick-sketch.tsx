import {
    useMemo,
    useState,
    type ReactNode
} from 'react';

import { ProjectionCanvas } from '../layers/projection/projection-canvas.tsx';
import { computeStroke } from './board/stroke.ts';
import { GRID_SIZE, type Sketch } from './extrusion.ts';
import { colourNames, colours } from './palette.ts';
import './quick-sketch.css';

interface SketchProps {
    readonly label: ReactNode;
    readonly sketch: Sketch;
    readonly change: (drawing: Sketch) => void;
    readonly next: () => void;
}

export function QuickSketch({ sketch, change, next, label }: SketchProps) {
    const [ink, select] = useState(2);
    const [undo, remember] = useState<Sketch[]>([]);
    const view = useMemo(() => ({
        width: GRID_SIZE,
        height: GRID_SIZE,
        blocks: sketch.grid.map((value, i) => value ? i : -1),
        inks: sketch.grid
    }), [sketch]);
    function draw(points: number[]) {
        const grid = computeStroke(sketch.grid, { points, ink, tool: ink ? 'Brush' : 'Eraser', size: 1 });
        remember([...undo.slice(-31), sketch]);
        change({ ...sketch, grid });
    }
    function stepBack() {
        change(undo[undo.length - 1]);
        remember(undo.slice(0, -1));
    }
    return (
        <div className="quick-sketch">
            <div className="quick-paper">
                <ProjectionCanvas side="New drawing" view={view} palette={sketch.palette} apply={draw} />
            </div>
            <small>Draw here or use arrows and Enter.</small>
            <div className="row">
                {[1, 2, 4, 5, 6, 8, 14].map((value) => (
                    <button
                        key={value}
                        aria-label={colourNames[value - 1]}
                        aria-pressed={ink === value}
                        onClick={() => select(value)}
                    >
                        <i style={{ background: colours[value - 1] }} />
                    </button>
                ))}
            </div>
            <div className="row">
                <button aria-pressed={!ink} onClick={() => select(0)}>Erase</button>
                <button disabled={!undo.length} onClick={stepBack}>Undo</button>
                <button className="primary" disabled={!sketch.grid.some(Boolean)} onClick={next}>{label}</button>
            </div>
        </div>
    );
}
