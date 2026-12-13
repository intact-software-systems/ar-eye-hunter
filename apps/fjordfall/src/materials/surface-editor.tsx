import { useMemo, useState } from 'react';
import { computeVolume } from '../drawing/extrusion.ts';
import { colourNames, colours, palette, surfaceEffects } from '../drawing/palette.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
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
    for (const key of Object.keys(item.surfaceEffects ?? {})) {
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
    function change(effect?: typeof surfaceEffects[number]) {
        const next = { ...existing };
        if (effect) {
            next[ink] = effect;
        }
        else {
            delete next[ink];
        }
        studio.update(Object.keys(next).length ? { ...plain, surfaceEffects: next } : plain);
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
