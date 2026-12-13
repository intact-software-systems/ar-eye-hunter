import { useMemo, useRef, useState } from 'react';
import { palette } from '../drawing/palette.ts';
import { sides } from '../layers/block-projections.ts';
import type { Studio } from '../world/studio.ts';
import { PatternLibrary } from './pattern-library.tsx';
import {
    drawingTarget,
    modelTarget,
    previewPattern,
    type PatternSelection,
    type PixelPattern
} from './pixel-pattern.ts';
import { patternPreset, TileEditor } from './tile-editor.tsx';
import './pattern-studio.css';

interface PatternProps {
    readonly studio: Studio;
    readonly layer?: string;
    readonly finish?: () => void;
}
function Editor({ studio, layer, finish, close }: PatternProps & { close: () => void; }) {
    const [source] = useState(() => ({
        world: studio.snapshot().world.id,
        drawing: studio.snapshot().world.sketch,
        item: studio.selection,
        layer,
        ink: studio.snapshot().ink
    }));
    const [facesOnly, paintFaces] = useState(false);
    const [side, look] = useState<typeof sides[number]>('Front');
    const [selection, select] = useState<PatternSelection>({ scope: 'All', point: -1 });
    const [pattern, change] = useState<PixelPattern>(() => ({
        tile: patternPreset('Checks', source.ink),
        turns: 0,
        scale: 1,
        channel: 'Both'
    }));
    const [loaded, setLoaded] = useState(0);
    const [issue, warn] = useState('');
    const target = useMemo(
        () =>
            source.item ? modelTarget(source.item, side, facesOnly) : drawingTarget(source.drawing, source.layer ?? ''),
        [source, side, facesOnly]
    );
    const preview = previewPattern(target, pattern, selection);
    const stale = () =>
        studio.snapshot().world.id !== source.world || studio.selection !== source.item || layer !== source.layer ||
        (!source.item && studio.snapshot().world.sketch !== source.drawing);
    const error = stale() ? 'Artwork changed. Reopen patterns.' : preview.error;
    const { width, height } = target;
    const unit = source.item ? facesOnly ? 'face' : 'block' : 'pixel';
    function apply() {
        if (stale() || preview.error) {
            return;
        }
        if (studio.paint(preview.result)) {
            close();
            finish?.();
        }
        else {
            warn(studio.snapshot().notice || 'Could not apply this pattern.');
        }
    }
    function point(i: number) {
        if (selection.scope === 'All') {
            return;
        }
        select({ ...selection, point: i });
        warn('');
    }
    return (
        <>
            <div className="pattern-preview">
                <strong>Pixel patterns</strong>
                {source.item && (
                    <label>
                        View<select
                            value={side}
                            onChange={(e) => {
                                look(e.target.value as typeof side);
                                select({ ...selection, point: -1 });
                                warn('');
                            }}
                        >
                            {sides.map((name) => <option key={name}>{name}</option>)}
                        </select>
                    </label>
                )}
                <label>
                    Pattern scope<select
                        value={selection.scope}
                        onChange={(e) => {
                            select({ scope: e.target.value as PatternSelection['scope'], point: -1 });
                            warn('');
                        }}
                    >
                        <option value="All">
                            {source.item ? facesOnly ? 'Visible faces' : 'Visible blocks' : 'Whole layer'}
                        </option>
                        <option value="Region">Connected colour</option>
                        <option value="One">One {unit}</option>
                    </select>
                </label>
                <svg
                    aria-label="Pattern preview"
                    tabIndex={0}
                    viewBox={'-1 -1 ' + (width + 2) + ' ' + (height + 2)}
                    onKeyDown={(e) => {
                        const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'),
                            dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
                        if (!dx && !dy) {
                            return;
                        }
                        e.preventDefault();
                        const i = selection.point;
                        if (i < 0) {
                            point(target.inks.findIndex(Boolean));
                            return;
                        }
                        const col = Math.max(0, Math.min(width - 1, i % width + dx)),
                            row = Math.max(0, Math.min(height - 1, Math.floor(i / width) + dy));
                        point(row * width + col);
                    }}
                >
                    {preview.inks.map((ink, i) =>
                        ink
                            ? (
                                <rect
                                    key={i}
                                    x={i % width}
                                    y={Math.floor(i / width)}
                                    width={1}
                                    height={1}
                                    fill={palette[ink - 1].colour}
                                    onClick={() => point(i)}
                                />
                            )
                            : null
                    )}
                    {selection.point >= 0 && (
                        <rect
                            x={selection.point % width}
                            y={Math.floor(selection.point / width)}
                            width={1}
                            height={1}
                            fill="none"
                            stroke="#fff"
                            strokeWidth={.3}
                            pointerEvents="none"
                        />
                    )}
                </svg>
                <small role="status">
                    {error || issue ||
                        (preview.changed === 1 ? '1 ' + unit + ' changes' : preview.changed + ' ' + unit + 's change')}
                </small>
            </div>
            <div className="pattern-settings">
                {source.item && (
                    <label>
                        Paint faces only<input
                            type="checkbox"
                            checked={facesOnly}
                            onChange={(event) => {
                                paintFaces(event.target.checked);
                                warn('');
                            }}
                        />
                    </label>
                )}
                <TileEditor
                    key={loaded}
                    loaded={loaded > 0}
                    pattern={pattern}
                    change={(next) => {
                        change(next);
                        warn('');
                    }}
                    initial={source.ink}
                />
            </div>
            <div className="row pattern-actions">
                <button onClick={close}>Cancel</button>
                <PatternLibrary
                    current={pattern}
                    usePattern={(next) => {
                        change(next);
                        warn('');
                        setLoaded((n) => n + 1);
                    }}
                />
                <button className="primary" disabled={!!error} onClick={apply}>Apply pattern</button>
            </div>
        </>
    );
}
export function PatternStudio(props: PatternProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [open, show] = useState(false);
    return (
        <>
            <button
                aria-haspopup="dialog"
                onClick={() => {
                    show(true);
                    dialog.current?.showModal();
                }}
            >
                Pixel patterns
            </button>
            <dialog
                ref={dialog}
                className="pattern-studio"
                aria-label="Pixel patterns"
                onClose={(e) => {
                    e.stopPropagation();
                    show(false);
                }}
            >
                {open && <Editor {...props} close={() => dialog.current?.close()} />}
            </dialog>
        </>
    );
}
