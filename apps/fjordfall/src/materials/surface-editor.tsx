import { useLayoutEffect, useMemo, useRef, useState } from 'react';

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
import { withFaceFinishes } from './face-paint.ts';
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
    readonly change: (effect: SurfaceFinish['effect'], properties?: PaintProperties) => void;
}
function FinishControls({ current, disabled, clearEffect, change }: FinishControlsProps) {
    const { properties, effect } = current;
    return (
        <>
            <div className="row" style={{ flexWrap: 'wrap' }}>
                {surfaceEffects.map((option) => (
                    <button
                        key={option}
                        aria-pressed={effect === option}
                        disabled={disabled}
                        onClick={() => change(option)}
                    >
                        {option}
                    </button>
                ))}
                <button aria-pressed={effect === 'None'} disabled={!clearEffect} onClick={() => change('None')}>
                    No effect
                </button>
            </div>
            {!disabled && (['transparency', 'gloss', 'reflection'] as const).map((field) => (
                <MaterialSlider
                    key={field}
                    name={field[0].toUpperCase() + field.slice(1)}
                    min={0}
                    max={100}
                    step={1}
                    unit="%"
                    current={properties[field]}
                    onCommit={(value) => change(effect, { ...properties, [field]: value })}
                />
            ))}
            {!disabled && <FinishLibrary current={current} apply={(file) => change(file.effect, file.properties)} />}
        </>
    );
}
function resolvePaintFinish(item: WorldObject, ink: number): SurfaceFinish {
    const effect = item.surfaceEffects?.[ink] ?? 'None';
    const glass = effect === 'None' && palette[ink - 1].material === 'Glass';
    const properties = item.paintProperties?.[ink] ?? {
        gloss: 0,
        reflection: 0,
        transparency: effect === 'Water' ? 16 : glass ? 39 : 0
    };
    return { effect, properties };
}

interface FaceFinishProps extends RuleFocus, FaceSelection {
    readonly dismiss: () => void;
}
export function FaceFinish({ item, studio, view, point, side, dismiss }: FaceFinishProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        dialog.current?.showModal();
    }, []);
    const [issue, report] = useState('');
    const address = view.blocks[point] * 6 + view.face;
    const ink = view.inks[point];
    const local = item.sketch.faceFinishes?.[address];
    const current = local ?? resolvePaintFinish(item, ink);
    function save(finish?: SurfaceFinish) {
        if (studio.selection !== item) {
            return;
        }
        const finishes = { ...item.sketch.faceFinishes };
        if (finish) {
            finishes[address] = finish;
        }
        else {
            delete finishes[address];
        }
        const changed = studio.paint(withFaceFinishes(item.sketch, finishes));
        report(changed ? '' : studio.snapshot().notice || 'Cannot finish this face.');
    }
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
            <span role="status">
                {colourNames[(ink - 1) % colours.length]} · {local ? 'Custom finish' : 'Follows paint'}
            </span>
            <FinishControls
                current={current}
                disabled={false}
                clearEffect={true}
                change={(effect, properties = current.properties) => save({ effect, properties })}
            />
            {issue && <small role="alert">{issue}</small>}
            <button disabled={!local} onClick={() => save()}>Use paint finish</button>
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
function withPaintFinish(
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
                current={resolvePaintFinish(item, ink)}
                disabled={!!protectedBy || !count}
                clearEffect={!protectedBy && !!effect}
                change={(effect, properties) => studio.update(withPaintFinish(item, ink, { effect, properties }))}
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
