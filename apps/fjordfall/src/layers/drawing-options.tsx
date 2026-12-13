import { useRef } from 'react';
import { symmetries } from '../drawing/stroke.ts';

export interface DrawingOptions {
    readonly width: number;
    readonly symmetry: typeof symmetries[number];
    readonly grid: boolean;
}
interface OptionsProps {
    readonly options: DrawingOptions;
    readonly change: (value: DrawingOptions) => void;
    readonly fit: () => void;
}
export function DrawingOptionsMenu({ options, change, fit }: OptionsProps) {
    const panel = useRef<HTMLDialogElement>(null);
    return (
        <>
            <button
                aria-label="Drawing options"
                aria-haspopup="dialog"
                className="drawing-options"
                data-custom={options.width !== 0 || options.symmetry !== 'Off'}
                onClick={() => panel.current?.showModal()}
            >
                Options
            </button>
            <dialog aria-label="Drawing options" ref={panel} className="drawing-settings">
                <strong>Drawing options</strong>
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
                    Drawing symmetry<select
                        value={options.symmetry}
                        onChange={(e) => change({ ...options, symmetry: e.target.value as DrawingOptions['symmetry'] })}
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
            </dialog>
        </>
    );
}
