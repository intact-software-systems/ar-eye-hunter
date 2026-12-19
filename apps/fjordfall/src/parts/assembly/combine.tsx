import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Puzzle } from 'lucide-react';
import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../../controls/trick-stage.tsx';
import { computeVolume } from '../../drawing/extrusion.ts';
import { useAvailableDrawings, type DrawingChoice } from '../../library/available-drawings.ts';
import { drawingGift } from '../../library/drawing-gift.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { createClip, sampleAnimation } from '../animation.ts';
import { focusTool } from '../selection-draft.ts';
import { assemble, sides, type Assembly } from './invention.ts';
import { useJointDrag } from './joint-drag.ts';
import { attachmentHint, orientKitPart, workshopKit, type KitChoice } from './workshop-kit.ts';
import './combine.css';

export function Combine({ studio, item }: RuleFocus) {
    const [open, show] = useState(false);
    return (
        <>
            <button onClick={() => show(true)}>
                <Puzzle />
                {studio.room ? 'Offer a copy' : 'Combine'}
            </button>
            {open && <InventionWorkshop studio={studio} item={item} close={() => show(false)} />}
        </>
    );
}

function InventionWorkshop({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [base] = useState(item);
    const library = useAvailableDrawings(studio);
    const [kit] = useState(() => workshopKit(studio.snapshot().world, base));
    const [picked, pick] = useState<number>();
    const room = studio.room;
    const choices = library && (room ? library.choices : [...library.choices, ...kit]);
    const index = picked ?? (library?.choices.length ? 0 : undefined);
    useLayoutEffect(() => dialog.current?.showModal(), []);
    return (
        <dialog ref={dialog} className="invention" aria-label="Combine drawings" onCancel={close}>
            <div className="row">
                <strong>{room ? 'Offer a copy' : 'Combine drawings'}</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {room && (
                <small>
                    Attach sends a preview of the visible blocks to the room. Apply changes asks the host to keep the
                    part. Names and rules stay private.
                </small>
            )}
            {!choices ? <p>Finding your drawings…</p> : !choices.length ? <p>Save a drawing to offer a part.</p> : (
                <>
                    <label>
                        Copy from<select value={index ?? ''} onChange={(event) => pick(Number(event.target.value))}>
                            {index === undefined && <option value="" disabled>Choose a part</option>}
                            {choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
                        </select>
                    </label>
                    {index === undefined
                        ? (
                            <div className="kit-parts" role="group" aria-label="Choose a part">
                                {kit.map(({ item, kind }, i) => (
                                    <button key={kind} onClick={() => pick(i)}>
                                        <Thumbnail item={item} fit />
                                        {kind}
                                    </button>
                                ))}
                            </div>
                        )
                        : (
                            <AssemblyEditor
                                key={index}
                                studio={studio}
                                base={base}
                                choice={choices[index]}
                                close={close}
                            />
                        )}
                </>
            )}
            {library?.notice && <small role="alert">{library.notice}</small>}
        </dialog>
    );
}

interface AssemblyProps {
    readonly base: WorldObject;
    readonly choice: DrawingChoice | KitChoice;
    readonly studio: Studio;
    readonly close: () => void;
}
const sizes = [{ name: 'Full', divisor: 1 }, { name: 'Half', divisor: 2 }, { name: 'Quarter', divisor: 4 }] as const;

type Fit = Required<Pick<Assembly, 'side' | 'divisor' | 'offset' | 'pivot' | 'orientation'>>;

const upright: Fit['orientation'] = [1, 2, 3];
function rotatePart([x, y, z]: Fit['orientation'], turn: 'Tilt' | 'Turn' | 'Roll'): Fit['orientation'] {
    if (turn === 'Tilt') {
        return [x, -z, y];
    }
    if (turn === 'Turn') {
        return [z, y, -x];
    }
    return [-y, x, z];
}

function startFit(choice: DrawingChoice | KitChoice): Fit {
    return {
        side: 'kind' in choice ? choice.side : 'Top',
        divisor: 'kind' in choice ? choice.divisor : 2,
        offset: [0, 0],
        orientation: upright,
        pivot: 'kind' in choice && (choice.kind === 'Wing' || choice.kind === 'Door') ? 'Hinge' : 'Fixed'
    };
}

function useAssembly({ studio, base, choice, close }: AssemblyProps) {
    const [id] = useState(() => studio.nextId());
    const [partner] = useState(() => studio.nextId());
    const [paired, pair] = useState(false);
    const [fit, change] = useState(() => startFit(choice));
    const [test, pose] = useState(false);
    const [error, report] = useState('');
    const kit = 'kind' in choice ? choice : undefined;
    // Evaluate the same snap candidates the buttons select. Nudging the active
    // joint must not rescan the other faces on every pointer movement.
    const { divisor, pivot, orientation } = fit;
    const room = studio.room;
    const source = useMemo(() => room ? drawingGift(choice.item).objects[0] : choice.item, [room, choice]);
    const snaps = useMemo(() =>
        sides.map((side) => {
            if (kit?.kind === 'Door' && side !== 'Front') {
                return 'Doors fit the front.';
            }
            const donor = kit ? orientKitPart(kit, side) : source;
            return assemble({ base, donor, id, side, divisor, pivot, orientation, kit: kit?.kind });
        }), [base, source, divisor, id, kit, pivot, orientation]);
    const donor = useMemo(() => kit ? orientKitPart(kit, fit.side) : source, [source, kit, fit.side]);
    const single = useMemo(() =>
        fit.offset.some(Boolean)
            ? assemble({ base, donor, id, ...fit, kit: kit?.kind })
            : snaps[sides.indexOf(fit.side)], [base, donor, id, fit, kit, snaps]);

    const canPair = kit?.kind === 'Wing' && (fit.side === 'Left' || fit.side === 'Right');
    const model = useMemo(() => {
        if (!canPair || !paired || typeof single === 'string') {
            return single;
        }
        const side = fit.side === 'Left' ? 'Right' : 'Left';
        const wing = orientKitPart(kit, side);
        // Attach the partner first to keep the active joint under the pointer.
        // Conjugate the rotation by reflection across the width axis.
        const [x, y, z] = fit.orientation;
        const reflect = (axis: number) => Math.abs(axis) === 1 ? -axis : axis;
        const other = assemble({
            base,
            donor: wing,
            id: partner,
            ...fit,
            side,
            kit: 'Wing',
            orientation: [-reflect(x), reflect(y), reflect(z)]
        });
        if (typeof other === 'string') {
            return 'Other wing · ' + other;
        }
        return assemble({ base: other, donor, id, ...fit, kit: 'Wing' });
    }, [canPair, paired, single, kit, fit, base, donor, id, partner]);

    const suggestion = useMemo(() => {
        if (kit?.kind === 'Lamp') {
            return;
        }
        const volume = computeVolume(donor.sketch);
        const width = volume.maxX - volume.minX + 1;
        const height = volume.maxRow - volume.minRow + 1;
        const rounded = Math.min(width, height) >= .8 * Math.max(width, height);
        const preferred: Fit['pivot'] = !kit && rounded ? 'Centre' : 'Hinge';
        if (fit.pivot === preferred && typeof model !== 'string') {
            return preferred;
        }
        const alternative = assemble({ base, donor, id, ...fit, pivot: preferred, kit: kit?.kind });
        if (typeof alternative !== 'string') {
            return preferred;
        }
        if (preferred === 'Centre' && typeof assemble({ base, donor, id, ...fit, pivot: 'Hinge' }) !== 'string') {
            return 'Hinge';
        }
    }, [base, donor, id, fit, kit, model]);
    function adjust(next: Partial<typeof fit>) {
        if (next.side && next.side !== 'Left' && next.side !== 'Right') {
            pair(false);
        }
        pose(false);
        report('');
        change({ ...fit, offset: [0, 0], ...next });
    }
    function keep() {
        const view = studio.snapshot();
        if (
            room !== studio.room || (room && (room.offline || !view.editing || !room.leases.token(view.editing.id))) ||
            view.mode !== 'Create' || view.draft !== base || view.pending || view.revision ||
            view.busy || view.outline || view.testing || view.partTool?.gesture || typeof model === 'string'
        ) {
            report('Drawing changed. Reopen Combine.');
            return;
        }
        if (studio.reshape(model)) {
            studio.partTool(focusTool(base.id, model.parts?.at(-1)));
            close();
        }
        else if (studio.snapshot().revision) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not attach this part.');
        }
    }
    return { canPair, paired, pair, suggestion, snaps, kit, model, donor, error, keep, fit, adjust, test, pose };
}

function usePivotPreview({ model, test }: ReturnType<typeof useAssembly>) {
    return useMemo(() => {
        if (!test || typeof model === 'string') {
            return;
        }
        const part = model.parts!.at(-1)!;
        const clip = part.clip ?? createClip('Spin', part.axis, part.travel);
        return {
            ...focusTool(model.id, part),
            pose: sampleAnimation(clip, part.clip ? 1 : 1 / 8)
        };
    }, [model, test]);
}

function AssemblyEditor(props: AssemblyProps) {
    const { studio } = props;
    const [yaw, turn] = useState(0);
    const assembly = useAssembly(props);
    const { model, fit, adjust, donor, error, keep, test, pose } = assembly;
    const invalid = typeof model === 'string';
    const tool = usePivotPreview(assembly);
    const { joint, ...drag } = useJointDrag({ fit, adjust, part: invalid ? undefined : model.parts?.at(-1)?.id });
    const issue = error || (invalid ? model : '');
    return (
        <>
            <div className="invention-model" {...drag}>
                <ModelPreview
                    drawing={invalid ? donor : model}
                    joint={joint}
                    level={studio.graphics.level}
                    label="Invention preview"
                    tool={tool}
                    light="Day"
                    paused
                    yaw={yaw}
                />
            </div>
            <AttachmentOptions {...assembly} />
            <NudgeCopy {...assembly} />
            {issue ? <small role="alert">{issue}</small> : (
                <small role="status">
                    {attachmentHint(assembly.kit, fit)}{' '}
                    {!studio.room && studio.snapshot().editing && 'Save as new to keep the original.'}
                </small>
            )}
            <div className="invention-options">
                {assembly.canPair && (
                    <button
                        aria-pressed={assembly.paired}
                        onClick={() => {
                            pose(false);
                            assembly.pair(!assembly.paired);
                        }}
                    >
                        Pair wings
                    </button>
                )}
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
                <button disabled={invalid || fit.pivot === 'Fixed'} aria-pressed={test} onClick={() => pose(!test)}>
                    Test pivot
                </button>
                <button className="primary" disabled={invalid} onClick={keep}>Attach part</button>
            </div>
        </>
    );
}

function AttachmentOptions({ suggestion, kit, fit, adjust, snaps }: ReturnType<typeof useAssembly>) {
    const [turning, rotate] = useState(false);
    return (
        <>
            <div className="invention-options" role="group" aria-label="Attach on">
                {sides.map((side, index) => (
                    <button
                        key={side}
                        aria-description={typeof snaps[index] === 'string'
                            ? 'Does not fit at this size and pivot'
                            : 'Fits here'}
                        disabled={kit?.kind === 'Door' && side !== 'Front'}
                        aria-pressed={side === fit.side}
                        onClick={() => adjust({ side })}
                    >
                        {side}
                        {typeof snaps[index] !== 'string' && <span aria-hidden="true">✓</span>}
                    </button>
                ))}
            </div>
            <div className="invention-options" role="group" aria-label={turning ? 'Part rotation' : 'Copy size'}>
                {kit && (
                    <button aria-pressed={turning} onClick={() => rotate(!turning)}>
                        {turning ? 'Size' : 'Rotate part'}
                    </button>
                )}
                {turning
                    ? (['Turn', 'Tilt', 'Roll'] as const).map((turn) => (
                        <button
                            key={turn}
                            onClick={() =>
                                adjust({ orientation: rotatePart(fit.orientation, turn), offset: fit.offset })}
                        >
                            {turn} 90°
                        </button>
                    ))
                    : sizes.map(({ name, divisor }) => (
                        <button
                            key={name}
                            aria-pressed={divisor === fit.divisor}
                            onClick={() => adjust({ divisor })}
                        >
                            {name}
                        </button>
                    ))}
            </div>
            <div className="invention-options" role="group" aria-label="Pivot">
                {(['Fixed', 'Hinge', 'Centre'] as const).map((pivot) => (
                    <button
                        key={pivot}
                        aria-label={pivot}
                        aria-description={suggestion === pivot ? 'Suggested pivot' : undefined}
                        disabled={kit?.kind === 'Door' && pivot !== 'Hinge' ||
                            kit?.kind === 'Lamp' && pivot !== 'Fixed'}
                        aria-pressed={fit.pivot === pivot}
                        onClick={() => adjust({ pivot, offset: fit.offset })}
                    >
                        {pivot}
                    </button>
                ))}
                <button onClick={() => adjust({ orientation: upright })}>Reset</button>
            </div>
        </>
    );
}

const directions = {
    Front: ['Left', 'Right', 'Up', 'Down'],
    Left: ['Back', 'Forward', 'Up', 'Down'],
    Right: ['Back', 'Forward', 'Up', 'Down'],
    Top: ['Left', 'Right', 'Back', 'Forward'],
    Bottom: ['Left', 'Right', 'Back', 'Forward']
} as const;

function NudgeCopy({ fit, adjust }: ReturnType<typeof useAssembly>) {
    const [x, y] = fit.offset;
    const [left, right, up, down] = directions[fit.side];
    const moves = [
        [left, ArrowLeft, x - 1, y],
        [right, ArrowRight, x + 1, y],
        [up, ArrowUp, x, y - 1],
        [down, ArrowDown, x, y + 1]
    ] as const;
    return (
        <div className="invention-options nudge-copy" role="group" aria-label="Move copy">
            {moves.map(([direction, Icon, a, b]) => (
                <button
                    key={direction}
                    aria-label={'Nudge ' + direction.toLowerCase()}
                    onClick={() => adjust({ offset: [a, b] })}
                >
                    <Icon />
                    {direction}
                </button>
            ))}
        </div>
    );
}
