import {
    allowsShape,
    mirrorAxes,
    shapes,
    type Brush
} from '../../drawing/sculpt/block-stroke.ts';
import type { Studio } from '../studio.ts';

const sculptHints: Partial<Record<Brush['shape'], string>> = {
    Raise: 'Drag to build up the surface in its own colours.',
    Lower: 'Drag to shave blocks off the surface.',
    Carve: 'Drag to cut a groove. Use a bigger brush for rounded sides.',
    Smooth: 'Drag over bumps and dips to soften them.',
    Flatten: 'Start at the level you want, then drag across uneven blocks.',
    Pull: 'Tap a flat face to bring the whole connected area out.',
    Push: 'Tap a flat face to press the whole connected area in.'
};
export function BrushTools({ studio }: { studio: Studio; }) {
    const { dragBrush, tool, brush: workshop } = studio.snapshot();
    const brush = dragBrush ?? workshop;
    const choices: readonly Brush['shape'][] = dragBrush
        ? ['Brush', 'Line', 'Rectangle']
        : shapes.filter((shape) => allowsShape(tool, shape));
    function choose(value: Brush) {
        if (dragBrush) {
            studio.dragBrush(value);
        }
        else {
            studio.brush(value);
        }
    }
    return (
        <>
            {dragBrush && <small>Tap or drag on a face to edit. Drag the background to orbit.</small>}
            <label>
                Stroke shape<select
                    value={brush.shape}
                    onChange={(event) => choose({ ...brush, shape: choices[event.target.selectedIndex] })}
                >
                    {choices.map((shape) => <option key={shape}>{shape}</option>)}
                </select>
            </label>
            <BrushSize brush={brush} choose={choose} />
            <label>
                Mirror across<select
                    value={brush.mirror}
                    onChange={(event) => choose({ ...brush, mirror: mirrorAxes[event.target.selectedIndex] })}
                >
                    {mirrorAxes.map((axis) => <option key={axis}>{axis}</option>)}
                </select>
            </label>
            {!dragBrush && (
                <small>{sculptHints[brush.shape] ?? 'Drag on a face to edit. Drag the background to orbit.'}</small>
            )}
        </>
    );
}

function BrushSize({ brush, choose }: { brush: Brush; choose(value: Brush): void; }) {
    return (
        <>
            {!['Fill', 'Push', 'Pull'].includes(brush.shape) && (
                <label>
                    Brush size<select
                        value={brush.size}
                        onChange={(event) => choose({ ...brush, size: Number(event.target.value) })}
                    >
                        {[1, 3, 5, 7].map((size) => <option key={size} value={size}>{size} × {size}</option>)}
                    </select>
                </label>
            )}
            {!['Line', 'Brush', 'Rectangle', 'Fill'].includes(brush.shape) && (
                <label>
                    Sculpt strength<select
                        value={brush.strength}
                        onChange={(event) => choose({ ...brush, strength: Number(event.target.value) })}
                    >
                        {[1, 2, 3, 4].map((value) => (
                            <option key={value} value={value}>{value} {value === 1 ? 'block' : 'blocks'}</option>
                        ))}
                    </select>
                </label>
            )}
        </>
    );
}
