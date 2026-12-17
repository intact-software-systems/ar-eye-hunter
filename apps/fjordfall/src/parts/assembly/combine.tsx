import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Puzzle } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../../controls/trick-stage.tsx';
import { versionHeads } from '../../library/library-version.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { portalLabel } from '../../world/studio-view.ts';
import type { Studio } from '../../world/studio.ts';
import { createClip, sampleAnimation } from '../animation.ts';
import { focusTool } from '../selection-draft.ts';
import { assemble, sides, type Assembly } from './invention.ts';
import './combine.css';

interface DrawingChoice {
    readonly label: string;
    readonly item: WorldObject;
}

async function availableDrawings(studio: Studio) {
    const { world, worlds } = studio.snapshot();
    const choices: DrawingChoice[] = [];
    for (const slot of [world, ...worlds.filter((entry) => entry.id !== world.id)]) {
        for (const item of slot.objects) {
            choices.push({ label: item.name + ' · ' + portalLabel(slot, worlds), item });
        }
    }
    try {
        const result = await studio.files.readVersions();
        if (!result.right) {
            return { choices, notice: result.left };
        }
        for (const entry of versionHeads(result.right)) {
            if (entry.kind === 'World' || entry.kind === 'Game') {
                continue;
            }
            for (const item of entry.world.objects) {
                choices.push({ label: item.name + ' · ' + entry.folder, item });
            }
        }
        const { drafts, incomplete } = await studio.files.readWorkingDrafts(result.right);
        for (const draft of drafts) {
            if (draft.world.id === world.id) {
                continue;
            }
            const item = draft.world.objects[0];
            choices.push({ label: item.name + ' · Draft in ' + draft.origin, item });
        }
        return { choices, notice: incomplete ? 'Some drafts could not be opened.' : '' };
    }
    catch {
        return { choices, notice: 'Some saved drawings could not be opened.' };
    }
}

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
            {!library ? <p>Finding your drawings…</p> : library.choices.length
                ? <AssemblyEditor studio={studio} base={base} choices={library.choices} close={close} />
                : (
                    <p>
                        Place a drawing in a world or save it in My library. Then open another drawing and choose
                        Combine.
                    </p>
                )}
            {library?.notice && <small role="alert">{library.notice}</small>}
        </dialog>
    );
}

interface AssemblyProps {
    readonly base: WorldObject;
    readonly choices: readonly DrawingChoice[];
    readonly studio: Studio;
    readonly close: () => void;
}
const sizes = [{ name: 'Full', divisor: 1 }, { name: 'Half', divisor: 2 }, { name: 'Quarter', divisor: 4 }] as const;

interface Fit extends Required<Pick<Assembly, 'side' | 'divisor' | 'offset' | 'pivot'>> {
    readonly index: number;
}

function useAssembly({ studio, base, choices, close }: AssemblyProps) {
    const [id] = useState(() => studio.nextId());
    const [fit, change] = useState<Fit>({
        index: 0,
        side: 'Top',
        divisor: 2,
        offset: [0, 0],
        pivot: 'Hinge'
    });
    const [test, pose] = useState(false);
    const [error, report] = useState('');
    const donor = choices[fit.index].item;
    const model = useMemo(() => assemble({ base, donor, id, ...fit }), [base, donor, id, fit]);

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
    return { model, donor, error, keep, fit, adjust, test, pose };
}

function AssemblyEditor(props: AssemblyProps) {
    const { studio, choices } = props;
    const [yaw, turn] = useState(0);
    const assembly = useAssembly(props);
    const { model, fit, adjust, donor, error, keep, test, pose } = assembly;
    const invalid = typeof model === 'string';
    const tool = useMemo(() => {
        if (!test || invalid) {
            return;
        }
        const part = model.parts!.at(-1)!;
        const clip = createClip(fit.pivot === 'Hinge' ? 'Flap' : 'Spin', part.axis, part.travel);
        return { ...focusTool(model.id, part), pose: sampleAnimation(clip, fit.pivot === 'Hinge' ? 1 / 3 : 1 / 8) };
    }, [model, test, fit.pivot, invalid]);
    const issue = error || (invalid ? model : '');
    return (
        <>
            <label>
                Copy from<select
                    value={fit.index}
                    onChange={(event) => adjust({ index: Number(event.target.value) })}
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
                    {fit.pivot === 'Hinge' ? 'Swing at the joint.' : 'Spin around the middle.'}{' '}
                    Smaller copies lose detail. {studio.snapshot().editing && 'Save as new to keep the original.'}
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

function AttachmentOptions({ fit, adjust }: ReturnType<typeof useAssembly>) {
    return (
        <>
            <div className="invention-options" role="group" aria-label="Attach on">
                {sides.map((side) => (
                    <button
                        key={side}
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
