import { Check } from 'lucide-react';
import { useState } from 'react';

import { AREA, computeVolume, resolveFaceInk } from '../drawing/extrusion.ts';
import { visibleSurface } from '../drawing/sculpt/block-stroke.ts';
import { inkBounds } from '../layers/selection/drawing-selection.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { SELF } from './object-rule.ts';
import { isAnimationAction, type RuleAction } from './rule-actions.ts';
import type { RuleFocus } from './rule-editor.tsx';
import { targetLabel } from './rule-sentence.ts';

interface TargetPickerProps extends RuleFocus {
    readonly action: RuleAction;
    readonly change: (action: RuleAction) => void;
}

export function TargetPicker({ studio, item, action, change }: TargetPickerProps) {
    const [search, setSearch] = useState('');
    const { world: { objects }, target } = studio.snapshot();
    const active = target?.action === action;
    const selected = target?.candidate === SELF ? item : objects.find((object) => object.id === target?.candidate);
    return (
        <div className="target">
            <button aria-expanded={active} onClick={() => studio.pickTarget(active ? undefined : action)}>
                {action.target ? 'Which object · ' + targetLabel(action.target, item, objects) : 'Choose target'}
            </button>
            {active && (
                <>
                    <p>Tap a creation on the map or choose below.</p>
                    <button
                        className="primary"
                        disabled={!selected}
                        onClick={() =>
                            change(
                                isAnimationAction(action) && action.target !== target.candidate
                                    ? { ...action, target: target.candidate, name: '' }
                                    : { ...action, target: target.candidate }
                            )}
                    >
                        Confirm · {targetLabel(target.candidate, item, objects)}
                    </button>
                    <div className="targets">
                        <input
                            autoFocus
                            aria-label="Find target"
                            placeholder="Find object"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                        />
                        {objects.filter((object) => object.name.toLowerCase().includes(search.toLowerCase())).map(
                            (object) => {
                                const id = object.id === item.id ? SELF : object.id;
                                return (
                                    <button
                                        key={id}
                                        aria-pressed={object === selected}
                                        onClick={() => studio.pickTarget(action, id)}
                                    >
                                        <Thumbnail item={object} />
                                        {targetLabel(id, item, objects)}
                                        {object === selected && <Check />}
                                    </button>
                                );
                            }
                        )}
                    </div>
                </>
            )}
        </div>
    );
}

interface ThumbnailProps {
    readonly item: WorldObject;
    readonly fit?: boolean;
}

export function Thumbnail({ item, fit }: ThumbnailProps) {
    const { palette } = item.sketch;
    const grid = new Uint8Array(AREA);
    const visible = visibleSurface(computeVolume(item.sketch), item.parts ?? []);
    // Later blocks cover earlier ones when viewed from the drawing's +Z side.
    for (let i = 0; i < visible.cells.length; i++) {
        if (visible.cells[i]) {
            grid[i % AREA] = resolveFaceInk(visible, i, 5);
        }
    }
    const paths = new Map<number, string>();
    grid.forEach((ink, index) => {
        if (ink) {
            paths.set(ink, (paths.get(ink) ?? '') + 'M' + index % 64 + ' ' + Math.floor(index / 64) + 'h1v1h-1z');
        }
    });
    let viewBox = '0 0 64 64';
    if (fit) {
        const { left, top, width, height } = inkBounds(Array.from(grid));
        viewBox = [left - 1, top - 1, width + 2, height + 2].join(' ');
    }
    return (
        <svg width="32" height="32" viewBox={viewBox} aria-hidden>
            {Array.from(paths, ([ink, d]) => <path key={ink} d={d} fill={palette[ink - 1].colour} />)}
        </svg>
    );
}
