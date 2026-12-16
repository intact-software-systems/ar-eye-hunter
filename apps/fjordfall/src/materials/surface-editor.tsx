import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { computeVolume } from '../drawing/extrusion.ts';
import {
    colourNames,
    colours,
    palette,
    surfaceEffects,
    type PaintProperties,
    type SurfaceFinish
} from '../drawing/palette.ts';
import { FacePreview, type FaceSelection } from '../layers/projection-canvas.tsx';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import {
    applyFinish,
    computeFinish,
    computeFinishArea,
    finishFields,
    finishScopes,
    resolvePaintFinish,
    type FinishChange,
    type FinishScope,
    type MixedFinish
} from './finish-area.ts';
import { MaterialSlider } from './material-slider.tsx';
import { FinishLibrary } from './pattern-library.tsx';
export function effectTargets(item: WorldObject) {
    const { cells } = computeVolume(item.sketch);
    const counts = new Map<number, number>();
    for (const ink of cells) {
        if (ink) {
            counts.set(ink, (counts.get(ink) ?? 0) + 1);
        }
    }
    const faces = new Map<number, Set<number>>();
    for (const [key, ink] of Object.entries(item.sketch.faceInks ?? {})) {
        const block = Math.floor(Number(key) / 6);
        if (ink === cells[block]) {
            continue;
        }
        const extra = faces.get(block) ?? new Set<number>();
        if (!extra.has(ink)) {
            counts.set(ink, (counts.get(ink) ?? 0) + 1);
        }
        extra.add(ink);
        faces.set(block, extra);
    }
    const protectedInks = new Map<number, string>();
    for (const part of item.parts ?? []) {
        if (part.locked || part.hidden) {
            for (const block of part.blocks) {
                protectedInks.set(cells[block], part.name);
                for (const ink of faces.get(block) ?? []) {
                    protectedInks.set(ink, part.name);
                }
            }
        }
    }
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

interface FinishControlsProps {
    readonly current: SurfaceFinish;
    readonly disabled: boolean;
    readonly clearEffect: boolean;
    readonly mixed?: MixedFinish;
    readonly change: (change: FinishChange) => void;
}
function FinishControls({ current, disabled, clearEffect, mixed, change }: FinishControlsProps) {
    const { properties, effect } = current;
    return (
        <>
            {mixed?.effect && <small>Mixed effects · Sample {effect}</small>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
                {surfaceEffects.map((option) => (
                    <button
                        key={option}
                        aria-pressed={!mixed?.effect && effect === option}
                        disabled={disabled}
                        onClick={() => change({ effect: option })}
                    >
                        {option}
                    </button>
                ))}
                <button
                    aria-pressed={!mixed?.effect && effect === 'None'}
                    disabled={!clearEffect}
                    onClick={() => change({ effect: 'None' })}
                >
                    No effect
                </button>
            </div>
            {!disabled && finishFields.map((field) => (
                <MaterialSlider
                    key={field}
                    name={field[0].toUpperCase() + field.slice(1)}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    current={properties[field]}
                    mixed={!!mixed?.[field]}
                    onCommit={(value) => change({ field, value })}
                />
            ))}
            {!disabled && <FinishLibrary current={current} apply={(file) => change({ preset: file })} />}
        </>
    );
}

interface FaceFinishProps extends RuleFocus, FaceSelection {
    readonly dismiss: () => void;
}
interface FinishRefusal {
    readonly message: string;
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
interface AreaControlsProps {
    readonly area: ReturnType<typeof computeFinishArea>;
    readonly ink: number;
    readonly save: (change: FinishChange | 'reset') => void;
    readonly issue: FinishRefusal | undefined;
}
function AreaControls({ area, ink, save, issue }: AreaControlsProps) {
    const alert = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        if (issue) {
            alert.current?.focus({ preventScroll: true });
            alert.current?.scrollIntoView({ block: 'center' });
        }
    }, [issue]);
    const { addresses, name, custom, sample, mixed } = area;
    const count = addresses.length;
    const origin = custom === 0
        ? 'Follows paint'
        : custom === count
        ? 'Custom finish'
        : 'Mixed · ' + custom + ' custom';
    return (
        <>
            <span role="status">
                {name} · {count} {count === 1 ? 'face' : 'faces'}
                <br />Sample · {colourNames[(ink - 1) % colours.length]} · {origin}
            </span>
            {issue && <small role="alert" tabIndex={-1} ref={alert}>{issue.message}</small>}
            <FinishControls current={sample} mixed={mixed} disabled={false} clearEffect={true} change={save} />
            <button disabled={!custom} onClick={() => save('reset')}>Use paint finish</button>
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
    const targets = useMemo(() => effectTargets(item), [item]);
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
