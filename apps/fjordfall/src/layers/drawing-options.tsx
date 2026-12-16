import { useRef, useState } from 'react';
import { symmetries } from '../drawing/board/stroke.ts';
import { PatternStudio } from '../materials/pattern-studio.tsx';
import type { Studio } from '../world/studio.ts';
import { RepairPreview } from './repair-preview.tsx';
import { SelectionEditor } from './selection-editor.tsx';

export interface DrawingOptions {
    readonly pressure: boolean;
    readonly width: number;
    readonly symmetry: typeof symmetries[number];
    readonly grid: boolean;
    readonly live: boolean;
}
interface OptionsProps {
    readonly studio: Studio;
    readonly layer: string;
    readonly options: DrawingOptions;
    readonly change: (value: DrawingOptions) => void;
    readonly starters: () => void;
    readonly fit: () => void;
}
export function DrawingOptionsMenu({ starters, studio, layer, options, change, fit }: OptionsProps) {
    const [editing, edit] = useState<'options' | 'selection' | 'repair'>('options');
    const panel = useRef<HTMLDialogElement>(null);
    return (
        <>
            <button
                aria-label="Drawing options"
                aria-haspopup="dialog"
                className="drawing-options"
                data-custom={options.pressure || options.width !== 0 || options.symmetry !== 'Off'}
                onClick={() => {
                    edit('options');
                    panel.current?.showModal();
                }}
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
                    ? <RepairPreview studio={studio} layer={layer} close={() => panel.current?.close()} />
                    : editing === 'selection'
                    ? <SelectionEditor studio={studio} layer={layer} close={() => panel.current?.close()} />
                    : (
                        <>
                            <div className="row">
                                <strong>Drawing options</strong>
                                {!studio.selection && (
                                    <button
                                        onClick={() => {
                                            panel.current?.close();
                                            starters();
                                        }}
                                    >
                                        Starters
                                    </button>
                                )}
                            </div>
                            <label>
                                Live 3D preview<input
                                    type="checkbox"
                                    checked={options.live}
                                    onChange={(e) => change({ ...options, live: e.target.checked })}
                                />
                            </label>
                            <div className="layer-pair">
                                <button onClick={() => edit('selection')}>Select area</button>
                                <button onClick={() => edit('repair')}>Repair outline</button>
                                {!studio.selection && (
                                    <PatternStudio
                                        studio={studio}
                                        layer={layer}
                                        finish={() => panel.current?.close()}
                                    />
                                )}
                            </div>
                            <label>
                                Stroke width<select
                                    value={options.width}
                                    onChange={(e) => change({ ...options, width: Number(e.target.value) })}
                                >
                                    <option value={0}>Tool default</option>
                                    {[1, 3, 5, 7, 9].map((size) => <option key={size} value={size}>{size} px</option>)}
                                </select>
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
                                        : `Press harder to widen Brush or Eraser strokes from 1 to ${
                                            options.width || 9
                                        } pixels.`}
                                </small>
                            )}
                            <label>
                                Drawing symmetry<select
                                    value={options.symmetry}
                                    onChange={(e) =>
                                        change({ ...options, symmetry: e.target.value as DrawingOptions['symmetry'] })}
                                >
                                    {symmetries.map((value) => <option key={value}>{value}</option>)}
                                </select>
                            </label>
                            <label>
                                Show drawing grid<input
                                    type="checkbox"
                                    checked={options.grid}
                                    onChange={(e) => change({ ...options, grid: e.target.checked })}
                                />
                            </label>
                            <button
                                onClick={() => {
                                    fit();
                                    panel.current?.close();
                                }}
                            >
                                Fit drawing
                            </button>
                            <button className="primary" onClick={() => panel.current?.close()}>Done</button>
                        </>
                    )}
            </dialog>
        </>
    );
}
