import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Puzzle } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../../controls/trick-stage.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { createClip, sampleAnimation } from '../animation.ts';
import { focusTool } from '../selection-draft.ts';
import { availableDrawings, type DrawingChoice } from './available-drawings.ts';
import { assemble, sides, type Assembly } from './invention.ts';
import { fitKitPart, type KitChoice } from './workshop-kit.ts';
import './combine.css';

export function Combine({ studio, item }: RuleFocus) {
    const [open, show] = useState(false);
    return (
        <>
            <button onClick={() => show(true)}>
                <Puzzle />Combine
            </button>
            {open && <InventionWorkshop studio={studio} item={item} close={() => show(false)} />}
        </>
    );
}

function InventionWorkshop({ studio, item, close }: RuleFocus & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [base] = useState(item);
    const [library, load] = useState<Awaited<ReturnType<typeof availableDrawings>>>();
    useLayoutEffect(() => dialog.current?.showModal(), []);
    useEffect(() => {
        let current = true;
        void availableDrawings(studio).then((result) => {
            if (current) {
                load(result);
            }
        });
        return () => {
            current = false;
        };
    }, [studio]);
    return (
        <dialog ref={dialog} className="invention" aria-label="Combine drawings" onCancel={close}>
            <div className="row">
                <strong>Combine drawings</strong>
                <button onClick={close}>Cancel</button>
            </div>
            {!library
                ? <p>Finding your drawings…</p>
                : <AssemblyEditor studio={studio} base={base} choices={library.choices} close={close} />}
            {library?.notice && <small role="alert">{library.notice}</small>}
        </dialog>
    );
}

interface AssemblyProps {
    readonly base: WorldObject;
    readonly choices: readonly (DrawingChoice | KitChoice)[];
    readonly studio: Studio;
    readonly close: () => void;
}
const sizes = [{ name: 'Full', divisor: 1 }, { name: 'Half', divisor: 2 }, { name: 'Quarter', divisor: 4 }] as const;

interface Fit extends Required<Pick<Assembly, 'side' | 'divisor' | 'offset' | 'pivot'>> {
    readonly index: number;
}

function startFit(choice: DrawingChoice | KitChoice, index: number): Fit {
    return {
        index,
        side: 'kind' in choice ? choice.side : 'Top',
        divisor: 'kind' in choice ? choice.divisor : 2,
        offset: [0, 0],
        pivot: 'Hinge'
    };
}

function useAssembly({ studio, base, choices, close }: AssemblyProps) {
    const [id] = useState(() => studio.nextId());
    const [fit, change] = useState(() => startFit(choices[0], 0));
    const [test, pose] = useState(false);
    const [error, report] = useState('');
    const choice = choices[fit.index];
    const kit = 'kind' in choice ? choice : undefined;
    const donor = choice.item;
    const model = useMemo(() => {
        const result = assemble({ base, donor, id, ...fit });
        return kit && typeof result !== 'string' ? fitKitPart(result, kit) : result;
    }, [base, donor, id, fit, kit]);

    function adjust(next: Partial<typeof fit>) {
        pose(false);
        report('');
        change({ ...fit, offset: [0, 0], ...next });
    }
    function keep() {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== base || view.pending || view.revision ||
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
    return { kit, model, donor, error, keep, fit, adjust, test, pose };
}

function attachmentHint({ kit, fit }: ReturnType<typeof useAssembly>) {
    switch (kit?.kind) {
        case 'Door':
            return 'Interact swings the door without cutting a hole.';
        case 'Lamp':
            return 'Interact switches the lamp on or off.';
        case 'Seat':
            return 'A decorative seat. Move it into place with the arrows.';
        case 'Sail':
            return 'A decorative sail. Try turning the view.';
        case 'Roof':
            return fit.divisor === 1 ? 'Move the roof with the arrows.' : 'Try Full for a wider roof.';
        default:
            return (fit.pivot === 'Hinge' ? 'Swing at the joint.' : 'Spin around the middle.') +
                ' Smaller copies lose detail.';
    }
}

function usePivotPreview({ model, test, fit }: ReturnType<typeof useAssembly>) {
    return useMemo(() => {
        if (!test || typeof model === 'string') {
            return;
        }
        const part = model.parts!.at(-1)!;
        const clip = part.clip ?? createClip(fit.pivot === 'Hinge' ? 'Flap' : 'Spin', part.axis, part.travel);
        return {
            ...focusTool(model.id, part),
            pose: sampleAnimation(clip, part.clip ? 1 : fit.pivot === 'Hinge' ? 1 / 3 : 1 / 8)
        };
    }, [model, test, fit.pivot]);
}

function AssemblyEditor(props: AssemblyProps) {
    const { studio, choices } = props;
    const [yaw, turn] = useState(0);
    const assembly = useAssembly(props);
    const { model, fit, adjust, donor, error, keep, test, pose } = assembly;
    const invalid = typeof model === 'string';
    const tool = usePivotPreview(assembly);
    const issue = error || (invalid ? model : '');
    return (
        <>
            <label>
                Copy from<select
                    value={fit.index}
                    onChange={(event) => {
                        const index = Number(event.target.value);
                        adjust(startFit(choices[index], index));
                    }}
                >
                    {choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
                </select>
            </label>
            <div className="invention-model">
                <ModelPreview
                    drawing={invalid ? donor : model}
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
                    {attachmentHint(assembly)} {studio.snapshot().editing && 'Save as new to keep the original.'}
                </small>
            )}
            <div className="invention-options">
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
                <button disabled={invalid} aria-pressed={test} onClick={() => pose(!test)}>
                    Test pivot
                </button>
                <button className="primary" disabled={invalid} onClick={keep}>Attach part</button>
            </div>
        </>
    );
}

function AttachmentOptions({ kit, fit, adjust }: ReturnType<typeof useAssembly>) {
    return (
        <>
            <div className="invention-options" role="group" aria-label="Attach on">
                {sides.map((side) => (
                    <button
                        key={side}
                        disabled={kit?.kind === 'Door' && side !== 'Front'}
                        aria-pressed={side === fit.side}
                        onClick={() => adjust({ side })}
                    >
                        {side}
                    </button>
                ))}
            </div>
            <div className="invention-options" role="group" aria-label="Copy size">
                {sizes.map(({ name, divisor }) => (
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
                {(['Hinge', 'Centre'] as const).map((pivot) => (
                    <button
                        key={pivot}
                        disabled={kit?.kind === 'Door' && pivot !== 'Hinge'}
                        aria-pressed={fit.pivot === pivot}
                        onClick={() => adjust({ pivot, offset: fit.offset })}
                    >
                        {pivot}
                    </button>
                ))}
                <button onClick={() => adjust({})}>Reset</button>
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
