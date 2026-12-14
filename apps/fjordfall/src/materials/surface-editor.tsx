import { useMemo, useState } from 'react';
import { computeVolume } from '../drawing/extrusion.ts';
import { colourNames, colours, palette, surfaceEffects } from '../drawing/palette.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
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

function Choices({ item, studio }: RuleFocus) {
    const targets = useMemo(() => effectTargets(item), [item]);
    const [chosen, choose] = useState(0);
    const target = targets.find((t) => t.ink === chosen) ?? targets[0];
    if (!target) {
        return null;
    }
    const { ink, count, protectedBy } = target;
    const { surfaceEffects: existing, ...plain } = item;
    const { paintProperties, ...withoutFinish } = item;
    const custom = paintProperties?.[ink];
    const effect = existing?.[ink];
    const defaults = {
        gloss: 0,
        reflection: 0,
        transparency: effect === 'Water' ? 16 : !effect && palette[ink - 1].material === 'Glass' ? 39 : 0
    };
    const finish = custom ?? defaults;
    function reset() {
        const remaining = { ...paintProperties };
        delete remaining[ink];
        studio.update(Object.keys(remaining).length ? { ...withoutFinish, paintProperties: remaining } : withoutFinish);
    }
    function change(effect?: typeof surfaceEffects[number], properties?: typeof finish) {
        const next = { ...existing };
        if (effect) {
            next[ink] = effect;
        }
        else {
            delete next[ink];
        }
        const changed = Object.keys(next).length ? { ...plain, surfaceEffects: next } : plain;
        studio.update(
            properties ? { ...changed, paintProperties: { ...paintProperties, [ink]: properties } } : changed
        );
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
                    ? 'Changes all ' + count + ' matching blocks on this creation.'
                    : 'This paint is no longer in use.'}
            </small>
            <div className="row" style={{ flexWrap: 'wrap' }}>
                {surfaceEffects.map((effect) => (
                    <button
                        key={effect}
                        aria-pressed={existing?.[ink] === effect}
                        disabled={!!protectedBy || !count}
                        onClick={() => change(effect)}
                    >
                        {effect}
                    </button>
                ))}
                <button
                    aria-pressed={!existing?.[ink]}
                    disabled={!!protectedBy || !existing?.[ink]}
                    onClick={() => change()}
                >
                    No effect
                </button>
            </div>
            {!protectedBy && count > 0 &&
                (['transparency', 'gloss', 'reflection'] as const).map((field) => (
                    <MaterialSlider
                        key={ink + '-' + field}
                        name={field[0].toUpperCase() + field.slice(1)}
                        min={0}
                        max={100}
                        step={1}
                        unit="%"
                        current={finish[field]}
                        onCommit={(value) =>
                            studio.update({
                                ...item,
                                paintProperties: { ...paintProperties, [ink]: { ...finish, [field]: value } }
                            })}
                    />
                ))}
            {!protectedBy && count > 0 && (
                <FinishLibrary
                    key={ink}
                    current={{ properties: finish, effect: effect ?? 'None' }}
                    apply={(file) => change(file.effect === 'None' ? undefined : file.effect, file.properties)}
                />
            )}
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
