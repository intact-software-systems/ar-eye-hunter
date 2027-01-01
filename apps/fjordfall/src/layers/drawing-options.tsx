import { useRef, useState } from 'react';

import { symmetries, type Stroke } from '../drawing/board/stroke.ts';
import { PatternStudio } from '../materials/patterns/pattern-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { RepairPreview } from './repair-preview.tsx';
import { SelectionEditor } from './selection/selection-editor.tsx';

export interface DrawingOptions {
    readonly pressure: boolean;
    readonly width: number;
    readonly symmetry: typeof symmetries[number];
    readonly grid: boolean;
    readonly snap: boolean;
    readonly lightPaper: boolean;
    readonly live: boolean;
    readonly steady: boolean;
    readonly taper: boolean;
    readonly curve: boolean;
    readonly join: boolean;
    readonly tolerance: 0 | 1 | 2;
}

interface DrawingSettings {
    readonly options: DrawingOptions;
    readonly change: (value: DrawingOptions) => void;
}

interface OptionsProps extends DrawingSettings {
    readonly studio: Studio;
    readonly layer: string;
    readonly starters: () => void;
    readonly fit: () => void;
}

interface AssistProps extends DrawingSettings {
    readonly tool: Stroke['tool'];
}

export function DrawingOptionsMenu(props: OptionsProps) {
    const { studio, options, layer } = props;
    const [editing, edit] = useState<'options' | 'selection' | 'repair'>('options');
    const panel = useRef<HTMLDialogElement>(null);
    const tool = studio.snapshot().drawTool;
    const custom = options.pressure || options.width !== 0 || options.symmetry !== 'Off' ||
        (tool === 'Brush' && (options.steady || options.taper || options.join)) ||
        (tool === 'Line' && (options.curve || options.join)) || (tool === 'Fill' && options.tolerance > 0);
    function close() {
        panel.current?.close();
    }
    return (
        <>
            <button
                aria-label="Drawing options"
                aria-haspopup="dialog"
                className="drawing-options"
                data-custom={custom}
                onClick={() => panel.current?.showModal()}
            >
                Options
            </button>
            <dialog
                onClose={() => edit('options')}
                aria-label="Drawing options"
                ref={panel}
                className="drawing-settings"
            >
                {editing === 'repair'
                    ? <RepairPreview studio={studio} layer={layer} close={close} />
                    : editing === 'selection'
                    ? <SelectionEditor studio={studio} layer={layer} close={close} />
                    : (
                        <>
                            <DrawingSettingsPanel {...props} edit={edit} close={close} />
                            <button className="primary" onClick={close}>Done</button>
                        </>
                    )}
            </dialog>
        </>
    );
}

interface SettingsPanelProps extends OptionsProps {
    readonly edit: (panel: 'selection' | 'repair') => void;
    readonly close: () => void;
}

function DrawingSettingsPanel({ studio, layer, options, change, fit, starters, edit, close }: SettingsPanelProps) {
    const tool = studio.snapshot().drawTool;
    return (
        <div className="drawing-scroll">
            <div className="row">
                <strong>Drawing options</strong>
                {!studio.selection && (
                    <button
                        onClick={() => {
                            close();
                            starters();
                        }}
                    >
                        Ideas
                    </button>
                )}
            </div>
            <fieldset>
                <legend>{tool}</legend>
                <DrawingAssists tool={tool} options={options} change={change} />
                <StrokeOptions options={options} change={change} />
            </fieldset>
            <BoardOptions options={options} change={change} />
            <div className="layer-pair">
                <button onClick={() => edit('selection')}>Select area</button>
                <button onClick={() => edit('repair')}>Repair outline</button>
                {!studio.selection && (
                    <PatternStudio
                        studio={studio}
                        layer={layer}
                        finish={close}
                    />
                )}
                <button
                    onClick={() => {
                        fit();
                        close();
                    }}
                >
                    Fit drawing
                </button>
            </div>
        </div>
    );
}

function FillOptions({ options, change }: DrawingSettings) {
    return (
        <>
            <label>
                Fill gap tolerance
                <select
                    value={options.tolerance}
                    onChange={(event) => {
                        const tolerance = Number(event.target.value);
                        if (tolerance === 0 || tolerance === 1 || tolerance === 2) {
                            change({ ...options, tolerance });
                        }
                    }}
                >
                    <option value={0}>Exact</option>
                    <option value={1}>1 pixel</option>
                    <option value={2}>2 pixels</option>
                </select>
            </label>
            <small>
                Choose 1 or 2 pixels to close small gaps when you tap inside a shape. Exact fills all connected space.
            </small>
        </>
    );
}

function DrawingAssists({ tool, options, change }: AssistProps) {
    if (tool === 'Fill') {
        return <FillOptions options={options} change={change} />;
    }
    if (tool !== 'Brush' && tool !== 'Line') {
        return <small>Choose Brush, Line or Fill for help with shaky strokes, curves or gaps.</small>;
    }
    return (
        <>
            {tool === 'Brush'
                ? (
                    <>
                        <label>
                            Steady<input
                                type="checkbox"
                                checked={options.steady}
                                onChange={(event) => change({ ...options, steady: event.target.checked })}
                            />
                        </label>
                        <label>
                            Taper<input
                                type="checkbox"
                                checked={options.taper}
                                onChange={(event) => change({ ...options, taper: event.target.checked })}
                            />
                        </label>
                        <small>
                            Steady smooths wobbles.{' '}
                            {options.width === 1 ? 'Choose a wider brush for Taper.' : 'Taper makes the ends thinner.'}
                        </small>
                    </>
                )
                : (
                    <>
                        <label>
                            Curve<input
                                type="checkbox"
                                checked={options.curve}
                                onChange={(event) => change({ ...options, curve: event.target.checked })}
                            />
                        </label>
                        <small>Drag in an arc to bend the line.</small>
                    </>
                )}
            <label>
                Join ends<input
                    type="checkbox"
                    checked={options.join}
                    onChange={(event) => change({ ...options, join: event.target.checked })}
                />
            </label>
            <small>Connect Brush and Line ends to nearby matching ink.</small>
        </>
    );
}

export function StrokeWidth({ options, change, compact }: DrawingSettings & { readonly compact: boolean; }) {
    return (
        <select
            aria-label={compact ? 'Brush width' : 'Stroke width'}
            className={compact ? 'brush-width' : undefined}
            value={options.width}
            onChange={(event) => change({ ...options, width: Number(event.target.value) })}
        >
            <option value={0}>{compact ? 'Size' : 'Tool default'}</option>
            {[1, 3, 5, 7, 9].map((size) => <option key={size} value={size}>{size}{compact ? 'px' : ' px'}</option>)}
        </select>
    );
}

function StrokeOptions({ options, change }: DrawingSettings) {
    return (
        <>
            <label>
                Stroke width<StrokeWidth compact={false} options={options} change={change} />
            </label>
            <small>Sets the brush, eraser and shape outlines. Pencil always draws one pixel.</small>
            <label>
                Pen pressure<input
                    type="checkbox"
                    checked={options.pressure}
                    onChange={(event) => change({ ...options, pressure: event.target.checked })}
                />
            </label>
            {options.pressure && (
                <small>
                    {options.width === 1
                        ? 'Choose a wider stroke to vary pen pressure.'
                        : 'Press harder to widen Brush or Eraser strokes from 1 to ' + (options.width || 9) +
                            ' pixels.'}
                </small>
            )}
            <label>
                Drawing symmetry<select
                    value={options.symmetry}
                    onChange={(event) => {
                        const symmetry = symmetries.find((value) => value === event.target.value);
                        if (symmetry) {
                            change({ ...options, symmetry });
                        }
                    }}
                >
                    {symmetries.map((value) => <option key={value}>{value}</option>)}
                </select>
            </label>
        </>
    );
}

function BoardOptions({ options, change }: DrawingSettings) {
    return (
        <>
            <label>
                Live 3D preview<input
                    type="checkbox"
                    checked={options.live}
                    onChange={(e) => change({ ...options, live: e.target.checked })}
                />
            </label>
            <label>
                Light paper<input
                    type="checkbox"
                    checked={options.lightPaper}
                    onChange={(event) => change({ ...options, lightPaper: event.target.checked })}
                />
            </label>
            <label>
                Show drawing grid<input
                    type="checkbox"
                    checked={options.grid}
                    onChange={(e) => change({ ...options, grid: e.target.checked })}
                />
            </label>
        </>
    );
}
