import { Puzzle } from 'lucide-react';
import {
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { ModelPreview } from '../controls/trick-stage.tsx';
import { versionHeads } from '../library/library-version.ts';
import type { RuleFocus } from '../rules/rule-editor.tsx';
import type { WorldObject } from '../world/fjord-world.ts';
import { portalLabel } from '../world/studio-view.ts';
import type { Studio } from '../world/studio.ts';
import { assemble, sides } from './invention.ts';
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

function useAssembly({ studio, base, choices, close }: AssemblyProps) {
    const [id] = useState(() => studio.nextId());
    const [index, select] = useState(0);
    const [side, attach] = useState<typeof sides[number]>('Top');
    const [size, resize] = useState<typeof sizes[number]>(sizes[1]);

    const [error, report] = useState('');
    const donor = choices[index].item;
    const model = useMemo(() => assemble({ base, donor, side, divisor: size.divisor, id }), [
        base,
        donor,
        side,
        size,
        id
    ]);
    function keep() {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== base || view.pending || view.revision ||
            view.busy || typeof model === 'string'
        ) {
            report('Drawing changed. Reopen Combine.');
            return;
        }
        if (studio.reshape(model)) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not attach this part.');
        }
    }
    return { model, index, select, donor, error, report, keep, side, attach, size, resize };
}

function AssemblyEditor(props: AssemblyProps) {
    const { studio, choices } = props;
    const [yaw, turn] = useState(0);
    const assembly = useAssembly(props);
    const { model, index, select, donor, error, report, keep } = assembly;
    return (
        <>
            <label>
                Copy from<select
                    value={index}
                    onChange={(event) => {
                        select(Number(event.target.value));
                        report('');
                    }}
                >
                    {choices.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
                </select>
            </label>
            <div className="invention-model">
                <ModelPreview
                    drawing={typeof model === 'string' ? donor : model}
                    level={studio.graphics.level}
                    label="Invention preview"
                    paused
                    yaw={yaw}
                />
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
            </div>
            <AttachmentOptions {...assembly} />
            {typeof model === 'string' || error
                ? <small role="alert">{error || String(model)}</small>
                : (
                    <small>
                        Copy visible blocks as one part. Smaller copies simplify details. The base keeps its abilities.
                        {' '}
                        {studio.snapshot().editing && 'Choose Save as new to keep the original.'}
                    </small>
                )}
            <button className="primary" disabled={typeof model === 'string'} onClick={keep}>Attach part</button>
        </>
    );
}

function AttachmentOptions({ side, attach, size, resize, report }: ReturnType<typeof useAssembly>) {
    return (
        <>
            <div className="invention-options" role="group" aria-label="Attach on">
                {sides.map((value) => (
                    <button
                        key={value}
                        aria-pressed={value === side}
                        onClick={() => {
                            attach(value);
                            report('');
                        }}
                    >
                        {value}
                    </button>
                ))}
            </div>
            <div className="invention-options" role="group" aria-label="Copy size">
                {sizes.map((value) => (
                    <button
                        key={value.name}
                        aria-pressed={value === size}
                        onClick={() => {
                            resize(value);
                            report('');
                        }}
                    >
                        {value.name}
                    </button>
                ))}
            </div>
        </>
    );
}
