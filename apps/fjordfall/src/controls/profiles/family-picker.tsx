import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { GRID_SIZE } from '../../drawing/extrusion.ts';
import {
    computeFamily,
    families,
    suggestFamily,
    type ShapeFamily
} from '../../drawing/forms/shape-family.ts';
import { spinProfile } from '../../drawing/forms/spin-profile.ts';
import { ProjectionCanvas } from '../../layers/projection/projection-canvas.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ModelPreview } from '../tricks/trick-stage.tsx';
import { useShapePreview, type ShapeDialogProps } from './use-shape-preview.ts';
import './family-picker.css';

export function FamilyPicker({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>Shape family</button>
            {base && <FamilyDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

function useFamilyModel(item: WorldObject) {
    const [family, choose] = useState<ShapeFamily | 'Spin a profile'>(() => suggestFamily(item.sketch));
    const [point, mark] = useState(-1);
    const [wall, size] = useState(1);
    const [open, setOpen] = useState(true);
    const axis = point < 0 ? GRID_SIZE / 2 : point % GRID_SIZE;
    const spin = family === 'Spin a profile';
    const result = useMemo(
        () =>
            family === 'Spin a profile'
                ? spinProfile(item.sketch, { axis, wall, open })
                : computeFamily(item.sketch, { family, point, wall }),
        [item, family, point, axis, wall, open]
    );
    const model = useMemo(() => {
        if (typeof result === 'string' || result === item.sketch) {
            return item;
        }
        const { surface, ...rest } = item;
        return ['Robot', 'Building', 'Vehicle'].includes(family)
            ? { ...rest, sketch: result }
            : { ...item, sketch: result, surface: 'Smooth' as const };
    }, [result, item, family]);
    const vessel = family === 'Vessel' || spin;
    const tip = spin
        ? 'Tap the drawing to move the spin line.'
        : vessel
        ? 'Turn to inspect the rim.'
        : family === 'Freeform'
        ? 'Original drawing. Pick a body style to experiment.'
        : 'Tap a colour to make that patch thinner.';
    const status = typeof result === 'string' ? result : tip;
    return { family, choose, mark, point, axis, spin, model, vessel, status, open, setOpen, wall, size };
}

function FamilyDialog(props: ShapeDialogProps) {
    const { item, studio, close } = props;
    const { apply, notice } = useShapePreview(props, 'Shape family');
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        ref.current?.showModal();
    }, []);
    const { family, choose, mark, point, axis, spin, model, vessel, status, open, setOpen, wall, size } =
        useFamilyModel(item);
    const [yaw, turn] = useState(.55);
    return (
        <dialog ref={ref} className="family-picker" aria-label="Shape family" onCancel={close}>
            <div className="profile-row">
                <select
                    aria-label="Body style"
                    value={family}
                    onChange={(event) => {
                        choose(event.target.value as typeof family);
                        mark(-1);
                    }}
                >
                    {families.map((name) => <option key={name}>{name}</option>)}
                    <option>Spin a profile</option>
                </select>
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
            </div>
            <FamilyViews
                item={item}
                studio={studio}
                model={model}
                axis={spin ? axis : undefined}
                yaw={yaw}
                mark={(point) => family !== 'Freeform' && mark(point)}
            />
            <small role="status">{notice || status}</small>
            {vessel
                ? (
                    <div className="profile-row">
                        {spin && (
                            <label>
                                <input type="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />Open
                                rim
                            </label>
                        )}
                        <label>
                            Wall{' '}
                            <input type="range" min="1" max="3" value={wall} onChange={(e) => size(+e.target.value)} />
                        </label>
                    </div>
                )
                : <button disabled={point < 0} onClick={() => mark(-1)}>Clear mark</button>}
            <div className="profile-row">
                <button onClick={close}>Cancel</button>
                <button disabled={model === item} onClick={() => apply(model)}>Use body</button>
            </div>
        </dialog>
    );
}

interface FamilyViewProps extends RuleFocus {
    readonly model: WorldObject;
    readonly axis: number | undefined;
    readonly yaw: number;
    readonly mark: (point: number) => void;
}
function FamilyViews({ item, studio, model, axis, yaw, mark }: FamilyViewProps) {
    const grid = item.sketch.grid;
    const view = useMemo(
        () => ({ width: GRID_SIZE, height: GRID_SIZE, inks: grid, blocks: grid.map((ink, i) => ink ? i : -1) }),
        [grid]
    );
    return (
        <div className="family-views">
            <div>
                {axis !== undefined && (
                    <i aria-label="Spin line" style={{ left: `calc(50% + (${axis - 31.5}) * 100cqmin / 66)` }} />
                )}
                <ProjectionCanvas
                    side="Mark"
                    view={view}
                    palette={item.sketch.palette}
                    apply={(points) => mark(points.at(-1) ?? -1)}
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
    );
}
