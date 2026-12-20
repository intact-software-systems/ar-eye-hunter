import {
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Puzzle
} from 'lucide-react';
import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { ModelPreview } from '../../controls/tricks/trick-stage.tsx';
import { useAvailableDrawings, type SavedDrawing } from '../../library/available-drawings.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import { Thumbnail } from '../../rules/target-picker.tsx';
import { createClip, sampleAnimation } from '../animation/animation.ts';
import { focusTool } from '../selection-draft.ts';
import { sides } from './invention.ts';
import {
    upright,
    useAssembly,
    type AssemblyProps,
    type Fit
} from './use-assembly.ts';
import { useJointDrag } from './use-joint-drag.ts';
import {
    attachmentHint,
    workshopKit,
    type KitChoice
} from './workshop-kit.ts';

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

function initialDrawing(saved: readonly SavedDrawing[] | undefined, base: AssemblyProps['base']) {
    if (!saved?.length) {
        return;
    }
    // A saved version may be the drawing on the workbench. Keep it selectable for deliberate copies.
    const other = saved.findIndex(({ item }) => !jsonEquals(item, base));
    return Math.max(0, other);
}

function InventionWorkshop({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [base] = useState(item);
    const library = useAvailableDrawings(studio);
    const [kit] = useState(() => workshopKit(studio.snapshot().world, base));
    const [picked, pick] = useState<number>();
    const room = studio.room;
    const choices = library && (room ? library.choices : [...library.choices, ...kit]);
    const index = picked ?? (room ? 0 : initialDrawing(library?.choices, base));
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
            {!choices?.length ? <p>{choices ? 'Save a drawing to offer a part.' : 'Finding your drawings…'}</p> : (
                <>
                    <label>
                        Copy from<select value={index ?? ''} onChange={(event) => pick(Number(event.target.value))}>
                            {index === undefined && <option value="" disabled>Choose a part</option>}
                            {choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
                        </select>
                    </label>
                    {index === undefined
                        ? <KitPicker kit={kit} pick={pick} showHint={!library?.notice} />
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

interface KitPickerProps {
    readonly kit: readonly KitChoice[];
    readonly pick: (index: number) => void;
    readonly showHint: boolean;
}

function KitPicker({ kit, pick, showHint }: KitPickerProps) {
    return (
        <>
            <div className="kit-parts" role="group" aria-label="Choose a part">
                {kit.map(({ item, kind }, i) => (
                    <button key={kind} onClick={() => pick(i)}>
                        <Thumbnail item={item} fit />
                        {kind}
                    </button>
                ))}
            </div>
            {showHint && <small>To copy your own drawing, save it in My library or place it in a world.</small>}
        </>
    );
}

const sizes = [{ name: 'Full', divisor: 1 }, { name: 'Half', divisor: 2 }, { name: 'Quarter', divisor: 4 }] as const;

function rotatePart([x, y, z]: Fit['orientation'], turn: 'Tilt' | 'Turn' | 'Roll'): Fit['orientation'] {
    if (turn === 'Tilt') {
        return [x, -z, y];
    }
    if (turn === 'Turn') {
        return [z, y, -x];
    }
    return [-y, x, z];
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
                    {assembly.canPair && 'Pair uses left and right edges. Front is the painted side. '}
                    {attachmentHint(assembly.kit, fit)}{' '}
                    {!studio.room && studio.snapshot().editing && 'Save as new to keep the original.'}
                </small>
            )}
            <div className="invention-options">
                {assembly.canPair && (
                    <button
                        className="pair-wings"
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
                <button className="primary" disabled={invalid} onClick={keep}>
                    {assembly.paired ? 'Attach pair' : 'Attach part'}
                </button>
            </div>
        </>
    );
}

function AttachmentOptions(assembly: ReturnType<typeof useAssembly>) {
    const { suggestion, kit, fit, adjust } = assembly;
    const [turning, rotate] = useState(false);
    return (
        <>
            <AttachmentSides {...assembly} />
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

function AttachmentSides({ kit, fit, adjust, snaps }: ReturnType<typeof useAssembly>) {
    return (
        <div className="invention-options" role="group" aria-label="Attach on">
            {sides.map((side, index) => {
                const fits = typeof snaps[index] !== 'string';
                const selected = side === fit.side;
                return (
                    <button
                        key={side}
                        aria-description={fits ? 'Fits here' : 'Does not fit at this size and pivot'}
                        disabled={kit?.kind === 'Door' && side !== 'Front'}
                        aria-pressed={selected}
                        onClick={() => adjust({ side })}
                    >
                        {side}
                        {fits && !selected && <span aria-hidden="true">Fits</span>}
                    </button>
                );
            })}
        </div>
    );
}
