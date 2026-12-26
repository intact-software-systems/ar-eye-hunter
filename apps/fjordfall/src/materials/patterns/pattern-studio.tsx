import {
    useMemo,
    useRef,
    useState
} from 'react';

import { palette } from '../../drawing/palette.ts';
import { sides } from '../../layers/projection/block-projections.ts';
import { ViewOptions } from '../../layers/projection/view-options.tsx';
import { inkBounds } from '../../layers/selection/drawing-selection.ts';
import type { Studio } from '../../world/studio.ts';
import { PatternLibrary } from './pattern-library.tsx';
import { drawingTarget, modelTarget } from './pattern-target.ts';
import {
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
interface EditorProps extends PatternProps {
    readonly close: () => void;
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

interface PatternSource {
    readonly item: Studio['selection'];
    readonly drawing: Studio['sketch'];
    readonly layer: string | undefined;
}

function usePatternPreview(
    source: PatternSource,
    pattern: PixelPattern
) {
    const [facesOnly, paintFaces] = useState(false);
    const [side, look] = useState<typeof sides[number]>('Front');
    const [selection, select] = useState<PatternSelection>({ scope: 'All', point: -1 });
    const [issue, warn] = useState('');
    const target = useMemo(
        () =>
            source.item ? modelTarget(source.item, side, facesOnly) : drawingTarget(source.drawing, source.layer ?? ''),
        [source, side, facesOnly]
    );
    const preview = previewPattern(target, pattern, selection);
    const unit = source.item ? facesOnly ? 'face' : 'block' : 'pixel';
    return {
        source,
        target,
        preview,
        issue,
        unit,
        side,
        look,
        selection,
        select,
        warn,
        facesOnly,
        paintFaces
    };
}

function Editor({ studio, layer, finish, close }: EditorProps) {
    const [source] = useState(() => {
        const { world, ink } = studio.snapshot();
        return { world: world.id, drawing: world.sketch, item: studio.selection, layer, ink };
    });
    const [pattern, change] = useState<PixelPattern>(() => ({
        tile: patternPreset('Checks', source.ink),
        turns: 0,
        scale: 1,
        channel: 'Both'
    }));
    const [loaded, setLoaded] = useState(0);
    const editor = usePatternPreview(source, pattern);
    const { preview, facesOnly, paintFaces, warn } = editor;
    const stale = () =>
        studio.snapshot().world.id !== source.world || studio.selection !== source.item || layer !== source.layer ||
        (!source.item && studio.snapshot().world.sketch !== source.drawing);
    const error = stale() ? 'Artwork changed. Reopen patterns.' : preview.error;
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
    return (
        <>
            <PatternPreview {...editor} error={error} />
            <PatternSettings
                model={!!source.item}
                facesOnly={facesOnly}
                paintFaces={paintFaces}
                warn={warn}
                loaded={loaded}
                pattern={pattern}
                change={change}
                ink={source.ink}
            />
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

function PatternPreview(editor: ReturnType<typeof usePatternPreview> & { readonly error: string; }) {
    const { source, side, look, select, selection, warn, unit, facesOnly, error, issue, preview } = editor;
    function selectPoint(point: number) {
        if (selection.scope !== 'All') {
            select({ ...selection, point });
            warn('');
        }
    }
    return (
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
                        <ViewOptions views={sides} forward={source.item.forward} />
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
            <PatternCanvas target={editor.target} preview={preview} selection={selection} point={selectPoint} />
            <small role="status">
                {error || issue ||
                    (preview.changed === 1 ? '1 ' + unit + ' changes' : preview.changed + ' ' + unit + 's change')}
            </small>
        </div>
    );
}

function PatternCanvas({ target, preview, selection, point }: {
    readonly target: ReturnType<typeof modelTarget>;
    readonly preview: ReturnType<typeof previewPattern>;
    readonly selection: PatternSelection;
    readonly point: (index: number) => void;
}) {
    const { width, height } = target;
    const bounds = target.blocks ? { left: 0, top: 0, width, height } : inkBounds(target.inks);
    return (
        <svg
            aria-label="Pattern preview"
            tabIndex={0}
            viewBox={[bounds.left - 1, bounds.top - 1, bounds.width + 2, bounds.height + 2].join(' ')}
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
                const col = Math.max(bounds.left, Math.min(bounds.left + bounds.width - 1, i % width + dx)),
                    row = Math.max(bounds.top, Math.min(bounds.top + bounds.height - 1, Math.floor(i / width) + dy));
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
    );
}

interface PatternSettingsProps {
    readonly model: boolean;
    readonly facesOnly: boolean;
    readonly paintFaces: (enabled: boolean) => void;
    readonly warn: (message: string) => void;
    readonly loaded: number;
    readonly pattern: PixelPattern;
    readonly change: (pattern: PixelPattern) => void;
    readonly ink: number;
}
function PatternSettings({ model, facesOnly, paintFaces, warn, loaded, pattern, change, ink }: PatternSettingsProps) {
    return (
        <div className="pattern-settings">
            {model && (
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
                initial={ink}
            />
        </div>
    );
}
