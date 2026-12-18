import { Reshape } from '../../controls/reshape.tsx';
import {
    allowsShape,
    mirrorAxes,
    shapes,
    type Brush
} from '../../drawing/sculpt/block-stroke.ts';
import type { Studio } from '../studio.ts';

const sculptHints: Partial<Record<Brush['shape'], string>> = {
    Wrap: 'Drag around the shape. Only the faces you touch change. For keys, use Edit six views → Face.',
    Raise: 'Drag to pull out a nose or a ridge.',
    Lower: 'Drag to push a dent into the surface.',
    Puff: 'Try size 5 and strength 3 for a rounded bump.',
    Pinch: 'Tap a tip to pull a point. Drag to make a sharp ridge.',
    Carve: 'Drag to cut a groove. Use a bigger brush for rounded sides.',
    Smooth: 'Smooth keeps a layer on thin parts.',
    Flatten: 'Start at the level you want, then drag across uneven blocks.',
    Pull: 'Tap a flat face to bring the whole connected area out.',
    Push: 'Tap a flat face to press the whole connected area in.'
};

const localTools = [
    { shape: 'Raise', name: 'Pull' },
    { shape: 'Lower', name: 'Push' },
    { shape: 'Puff', name: 'Puff' },
    { shape: 'Smooth', name: 'Smooth' },
    { shape: 'Pinch', name: 'Pinch' }
] as const;

export function localSculptName(shape: Brush['shape']) {
    return localTools.find((option) => option.shape === shape)?.name;
}

function offerTipPreset(brush: Brush) {
    return brush.size === 1 && brush.strength === 1;
}

export function chooseSculpt(studio: Studio, shape: Brush['shape']) {
    const { brush } = studio.snapshot();
    studio.tool(allowsShape('Add', shape) ? 'Add' : 'Remove');
    const preset = (shape === 'Puff' || shape === 'Pinch') && offerTipPreset(brush)
        ? { size: 5, strength: 3 }
        : undefined;
    studio.brush({ ...brush, shape, ...preset });
}

interface BrushSettings {
    readonly brush: Brush;
    readonly choose: (brush: Brush) => void;
}

export function BrushTools({ studio }: { readonly studio: Studio; }) {
    const { dragBrush, tool, brush: workshop, mode } = studio.snapshot();
    const brush = dragBrush ?? workshop;
    const sculpt = !dragBrush && (tool === 'Add' || tool === 'Remove');
    const local = sculpt && localSculptName(brush.shape);
    const wrap = brush.shape === 'Wrap';
    const paint = mode === 'Create' && tool === 'Paint';
    const showSize = !wrap && !['Fill', 'Push', 'Pull'].includes(brush.shape);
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
            {sculpt && <SculptTools studio={studio} />}
            {paint && (
                <div className="paint-settings">
                    {showSize && <BrushSize brush={brush} choose={choose} />}
                    {!studio.room && (
                        <button
                            aria-pressed={wrap}
                            onClick={() => choose({ ...brush, shape: wrap ? 'Brush' : 'Wrap' })}
                        >
                            Wrap
                        </button>
                    )}
                </div>
            )}
            {!local && !wrap && <StrokeShape brush={brush} choose={choose} studio={studio} />}
            {!wrap && <BrushSettingsFields showSize={!paint && showSize} brush={brush} choose={choose} />}
            {local && (
                <small>
                    {brush.shape === 'Smooth' && 'Smooth keeps a layer on thin parts. '}Drag the background to turn. On
                    the model, arrows aim and Enter applies.
                </small>
            )}
            {!dragBrush && (
                <small>{sculptHints[brush.shape] ?? 'Drag on a face to edit. Drag the background to orbit.'}</small>
            )}
        </>
    );
}

interface StrokeShapeProps extends BrushSettings {
    readonly studio: Studio;
}

function StrokeShape({ studio, brush, choose }: StrokeShapeProps) {
    const { dragBrush, tool } = studio.snapshot();
    const choices: readonly Brush['shape'][] = dragBrush
        ? ['Brush', 'Line', 'Rectangle']
        : shapes.filter((shape) => shape !== 'Wrap' && !localSculptName(shape) && allowsShape(tool, shape));
    return (
        <label>
            Stroke shape<select
                value={brush.shape}
                onChange={(event) => choose({ ...brush, shape: choices[event.target.selectedIndex] })}
            >
                {choices.map((shape) => (
                    <option key={shape} value={shape}>
                        {shape === 'Pull' || shape === 'Push' ? shape + ' whole face' : shape}
                    </option>
                ))}
            </select>
        </label>
    );
}

function SculptTools({ studio }: { readonly studio: Studio; }) {
    const { brush, tool, mode } = studio.snapshot();
    const item = studio.selection;
    const local = localSculptName(brush.shape);
    const offerPreset = offerTipPreset(brush);
    function precise(operation: 'Add' | 'Remove') {
        studio.tool(operation);
        if (local) {
            studio.brush({ ...brush, shape: 'Brush' });
        }
    }
    return (
        <div className="sculpt-tools">
            {localTools.map(({ shape, name }) => (
                <button
                    key={shape}
                    aria-label={name}
                    aria-pressed={brush.shape === shape}
                    aria-description={(shape === 'Puff' || shape === 'Pinch') && offerPreset
                        ? 'Sets brush size to 5 and strength to 3.'
                        : undefined}
                    onClick={() => chooseSculpt(studio, shape)}
                >
                    {name}
                    {(shape === 'Puff' || shape === 'Pinch') && offerPreset && <small>5×5 · 3</small>}
                </button>
            ))}
            {(['Add', 'Remove'] as const).map((name) => (
                <button
                    key={name}
                    aria-pressed={!local && tool === name}
                    onClick={() => precise(name)}
                >
                    {name}
                </button>
            ))}
            {!studio.room && mode === 'Create' && item && (
                <>
                    <Reshape studio={studio} item={item} start="Stretch" />
                    <Reshape studio={studio} item={item} start="Bend" />
                </>
            )}
        </div>
    );
}

function BrushSize({ brush, choose }: BrushSettings) {
    return (
        <label>
            Brush size<select
                value={brush.size}
                onChange={(event) => choose({ ...brush, size: Number(event.target.value) })}
            >
                {[1, 3, 5, 7].map((size) => <option key={size} value={size}>{size} × {size}</option>)}
            </select>
        </label>
    );
}

interface BrushFields extends BrushSettings {
    readonly showSize: boolean;
}

function BrushSettingsFields({ brush, choose, showSize }: BrushFields) {
    const local = localSculptName(brush.shape);
    const size = showSize && <BrushSize brush={brush} choose={choose} />;
    const strength = (
        <label>
            {local ? 'Strength' : 'Sculpt strength'}
            <select
                aria-label="Sculpt strength"
                value={brush.strength}
                onChange={(event) => choose({ ...brush, strength: Number(event.target.value) })}
            >
                {[1, 2, 3, 4].map((value) => (
                    <option key={value} value={value}>{value}{!local && (value === 1 ? ' block' : ' blocks')}</option>
                ))}
            </select>
        </label>
    );
    return (
        <>
            {local
                ? <div className="sculpt-settings">{size}{strength}</div>
                : size}
            <label>
                Mirror across
                <select
                    aria-label="Mirror across"
                    value={brush.mirror}
                    onChange={(event) => choose({ ...brush, mirror: mirrorAxes[event.target.selectedIndex] })}
                >
                    {mirrorAxes.map((axis) => <option key={axis} value={axis}>{axis}</option>)}
                </select>
            </label>
            {!local && !['Line', 'Brush', 'Rectangle', 'Fill'].includes(brush.shape) && strength}
        </>
    );
}
