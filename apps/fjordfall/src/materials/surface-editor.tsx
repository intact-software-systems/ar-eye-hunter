import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import {
    colourNames,
    colours,
    palette,
    type PaintProperties,
    type SurfaceFinish
} from '../drawing/palette.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import { FacePreview, type FaceSelection } from '../layers/projection/projection-canvas.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { computeInkCoverage } from './compute-ink-coverage.ts';
import {
    applyFinish,
    computeFinish,
    type FinishChange
} from './finishes/apply-finish.ts';
import {
    computeFinishArea,
    finishScopes,
    type FinishScope
} from './finishes/finish-area.ts';
import {
    AreaControls,
    FinishControls,
    type FinishRefusal
} from './finishes/finish-controls.tsx';
import { resolvePaintFinish } from './finishes/paint-finish.ts';

export function effectTargets(item: WorldObject, source?: Drawing) {
    const { counts, protectedInks } = computeInkCoverage(item, source);
    for (const key of Object.keys({ ...item.surfaceEffects, ...item.paintProperties })) {
        if (!counts.has(Number(key))) {
            counts.set(Number(key), 0);
        }
    }
    return Array.from(counts, ([ink, count]) => ({ ink, count, protectedBy: protectedInks.get(ink) ?? '' })).sort((
        a,
        b
    ) => b.count - a.count);
}

interface FaceFinishProps extends RuleFocus, FaceSelection {
    readonly dismiss: () => void;
}
export function FaceFinish(props: FaceFinishProps) {
    const { item, view, point, side, dismiss } = props;
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        dialog.current?.showModal();
    }, []);
    return (
        <dialog
            className="face-finish"
            ref={dialog}
            aria-label="Face finish"
            onClose={(event) => {
                event.stopPropagation();
                dismiss();
            }}
        >
            <strong>Face finish · {side}</strong>
            <FacePreview side={side} view={view} point={point} palette={item.sketch.palette} />

            <FinishSelection {...props} />
            <button
                className="primary"
                onClick={() => {
                    dialog.current?.close();
                    dismiss();
                }}
            >
                Back to views
            </button>
        </dialog>
    );
}

function FinishSelection({ studio, item, view, point }: FaceFinishProps) {
    const [scope, choose] = useState<FinishScope>('One face');
    const [issue, report] = useState<FinishRefusal>();
    const { draftSource } = studio.snapshot();
    const [source] = useState(draftSource);
    const [expected, accept] = useState(item);
    const area = useMemo(() => computeFinishArea({ item: expected, source, scope, view, point }), [
        expected,
        source,
        scope,
        view,
        point
    ]);
    const stale = item !== expected || draftSource !== source;
    function save(change: FinishChange | 'reset') {
        if (studio.selection !== expected || studio.snapshot().draftSource !== source || area.issue) {
            report({ message: 'The draft changed. Pick a face again.' });
            return;
        }
        const next = applyFinish(area, change);
        if (next === expected.sketch) {
            report(undefined);
            return;
        }
        if (!studio.paint(next)) {
            report({ message: (studio.snapshot().notice || 'Cannot apply this finish.') + ' Try a smaller area.' });
            return;
        }
        accept(studio.selection);
        report(undefined);
    }
    return (
        <>
            <div className="finish-scopes" role="group" aria-label="Finish area">
                {finishScopes.map((option) => (
                    <button
                        key={option}
                        aria-pressed={scope === option}
                        onClick={() => {
                            choose(option);
                            report(undefined);
                        }}
                    >
                        {option}
                    </button>
                ))}
            </div>
            {stale ? <small role="alert">The draft changed. Pick a face again.</small> : area.issue
                ? <small role="alert">{area.issue}</small>
                : <AreaControls area={area} ink={view.inks[point]} save={save} issue={issue} />}
        </>
    );
}
export function withPaintFinish(
    item: WorldObject,
    ink: number,
    { effect, properties }: { effect: SurfaceFinish['effect']; properties: PaintProperties | undefined; }
): WorldObject {
    const { surfaceEffects, ...plain } = item;
    const next = { ...surfaceEffects };
    if (effect === 'None') {
        delete next[ink];
    }
    else {
        next[ink] = effect;
    }
    const changed = Object.keys(next).length ? { ...plain, surfaceEffects: next } : plain;
    return properties ? { ...changed, paintProperties: { ...item.paintProperties, [ink]: properties } } : changed;
}

function Choices({ item, studio }: RuleFocus) {
    const { draft, draftSource } = studio.snapshot();
    const source = draft === item ? draftSource : undefined;
    const targets = useMemo(() => effectTargets(item, source), [item, source]);
    const [chosen, choose] = useState(0);
    const target = targets.find((t) => t.ink === chosen) ?? targets[0];
    if (!target) {
        return null;
    }
    const { ink, count, protectedBy } = target;
    const { paintProperties, ...withoutFinish } = item;
    const current = resolvePaintFinish(item, ink);
    const custom = paintProperties?.[ink];
    const effect = item.surfaceEffects?.[ink];
    function reset() {
        const remaining = { ...paintProperties };
        delete remaining[ink];
        studio.update(Object.keys(remaining).length ? { ...withoutFinish, paintProperties: remaining } : withoutFinish);
    }

    return (
        <>
            <label>
                Paint to animate<select
                    aria-label="Paint to animate"
                    value={ink}
                    onChange={(e) => choose(Number(e.target.value))}
                >
                    {targets.map((t) => (
                        <option key={t.ink} value={t.ink}>
                            {colourNames[(t.ink - 1) % colours.length]} · {palette[t.ink - 1].material}
                        </option>
                    ))}
                </select>
            </label>
            <small>
                {protectedBy
                    ? 'Unlock or show ' + protectedBy + ' to change this paint.'
                    : count
                    ? count + (count === 1 ? ' block uses this paint.' : ' blocks use this paint.') +
                        (item.sketch.faceFinishes ? ' Custom faces keep their finish.' : '')
                    : 'This paint is no longer in use.'}
            </small>

            <FinishControls
                key={ink}
                current={current}
                disabled={!!protectedBy || !count}
                clearEffect={!protectedBy && !!effect}
                change={(change) => {
                    const { effect, properties } = computeFinish(current, change);
                    studio.update(
                        withPaintFinish(item, ink, { effect, properties: 'effect' in change ? undefined : properties })
                    );
                }}
            />
            {custom && !protectedBy && <button onClick={reset}>Reset finish</button>}
        </>
    );
}
export function SurfaceEditor({ item, studio }: RuleFocus) {
    const [open, show] = useState(false);
    return (
        <details onToggle={(e) => show(e.currentTarget.open)}>
            <summary>Surface effects</summary>
            {open && <Choices key={item.id} item={item} studio={studio} />}
        </details>
    );
}
