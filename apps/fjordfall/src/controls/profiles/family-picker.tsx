import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { GRID_SIZE } from '../../drawing/extrusion.ts';
import { computeFamily, families, suggestFamily, type ShapeFamily } from '../../drawing/shape-family.ts';
import { ProjectionCanvas } from '../../layers/projection-canvas.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { canTryRoundBody } from '../../world/studio/outline-preview.ts';
import { ModelPreview } from '../trick-stage.tsx';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';
import './family-picker.css';

export function FamilyPicker({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    const source = studio.snapshot().draftSource;
    if (!source || !canTryRoundBody(item, source)) {
        return null;
    }
    return (
        <>
            <button onClick={() => open(item)}>Shape family</button>
            {base && <FamilyDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

function FamilyDialog(props: ShapeDialogProps) {
    const { item, studio, close } = props;
    const { apply, notice } = useShapePreview(props, 'Shape family');
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        ref.current?.showModal();
    }, []);
    const [family, choose] = useState<ShapeFamily>(() => suggestFamily(item.sketch));
    const [yaw, turn] = useState(.55);
    const [point, mark] = useState(-1);
    const [wall, size] = useState(1);
    const grid = item.sketch.grid;
    const view = useMemo(
        () => ({ width: GRID_SIZE, height: GRID_SIZE, inks: grid, blocks: grid.map((ink, i) => ink ? i : -1) }),
        [grid]
    );
    const result = useMemo(() => computeFamily(item.sketch, { family, point, wall }), [item, family, point, wall]);
    const model = useMemo(() => {
        if (typeof result === 'string' || result === item.sketch) {
            return item;
        }
        const { surface, ...rest } = item;
        return ['Robot', 'Building', 'Vehicle'].includes(family)
            ? { ...rest, sketch: result }
            : { ...item, sketch: result, surface: 'Smooth' as const };
    }, [result, item, family]);
    const vessel = family === 'Vessel';
    return (
        <dialog ref={ref} className="family-picker" aria-label="Shape family" onCancel={close}>
            <div className="profile-row">
                <select
                    aria-label="Body style"
                    value={family}
                    onChange={(event) => {
                        choose(event.target.value as ShapeFamily);
                        mark(-1);
                    }}
                >
                    {families.map((name) => <option key={name}>{name}</option>)}
                </select>
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
            </div>
            <div className="family-views">
                <div>
                    <ProjectionCanvas
                        side="Mark"
                        view={view}
                        palette={item.sketch.palette}
                        apply={(points) => family !== 'Freeform' && mark(points.at(-1) ?? -1)}
                    />
                </div>
                <div>
                    <ModelPreview
                        drawing={model}
                        label="Family preview"
                        level={studio.graphics.level}
                        light="Day"
                        paused
                        yaw={yaw}
                    />
                </div>
            </div>
            <small role="status">
                {notice || (typeof result === 'string'
                    ? result
                    : family === 'Freeform'
                    ? 'Original drawing. Pick a body style to experiment.'
                    : vessel
                    ? 'Turn to inspect the rim.'
                    : 'Tap a colour to make that patch thinner.')}
            </small>
            {vessel
                ? (
                    <label>
                        Wall <input type="range" min="1" max="3" value={wall} onChange={(e) => size(+e.target.value)} />
                    </label>
                )
                : <button disabled={point < 0} onClick={() => mark(-1)}>Clear mark</button>}
            <div className="profile-row">
                <button onClick={close}>Cancel</button>
                <button disabled={model === item} onClick={() => apply(model)}>Use body</button>
            </div>
        </dialog>
    );
}
