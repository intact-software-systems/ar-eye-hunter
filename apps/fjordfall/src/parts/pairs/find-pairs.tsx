import {
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';

import { MotionPreview } from '../../abilities/motion-preview.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { focusTool } from '../selection-draft.ts';
import { flapWings } from './flap-wings.ts';
import { PairPreview } from './pair-preview.tsx';
import {
    computePair,
    findPairs,
    type PairDraft,
    type PartPair
} from './part-pairs.ts';
import { suggestWings, type WingPair } from './suggest-wings.ts';

import './find-pairs.css';
import { describeMove, PairControls } from './pair-controls.tsx';

export function FindPairs({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button disabled={!!studio.snapshot().partTool?.gesture} onClick={() => open(item)}>Find pairs</button>
            {base && <PairDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

interface DialogProps extends RuleFocus {
    readonly close: () => void;
}

function PairDialog({ studio, item, close }: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const [flight, preview] = useState<WorldObject | string>();
    const [index, choose] = useState(0);
    const { draft, wings, pairs } = usePairs({ studio, item });
    function apply(result: WorldObject) {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.pending || view.busy ||
            view.revision || view.outline || view.testing || view.partTool?.gesture || view.draftSource !== draft.source
        ) {
            return 'Drawing changed. Reopen Find pairs.';
        }
        if (studio.reshape(result)) {
            studio.partTool(focusTool(item.id, result.parts?.[item.parts?.length ?? 0]));
        }
        else if (!studio.snapshot().revision) {
            return studio.snapshot().notice || 'Could not add parts.';
        }
        close();
        return '';
    }
    function dismiss() {
        const dialog = ref.current;
        const brush = !pairs.length &&
            dialog?.closest('.workshop-tools')?.querySelector<HTMLButtonElement>('.column-brush');
        dialog?.close();
        close();
        if (brush) {
            brush.focus();
        }
    }
    return (
        <dialog ref={ref} className="pair-dialog" aria-label="Find pairs" onCancel={dismiss}>
            <div className="pair-header">
                <strong>Find pairs</strong>
                {flight === undefined && pairs.length > 1 && (
                    <button onClick={() => choose((index + 1) % pairs.length)}>Next pair</button>
                )}
                <button onClick={dismiss}>Cancel</button>
            </div>
            {pairs.length
                ? (
                    <PairEditor
                        key={index}
                        draft={draft}
                        initial={pairs[index]}
                        apply={apply}
                        studio={studio}
                        flight={flight}
                        preview={preview}
                        wings={pairs[index] === wings ? wings : undefined}
                    />
                )
                : <p>No matching parts found. Use Brush to select a column from front to back.</p>}
        </dialog>
    );
}

interface FlightProps {
    readonly studio: RuleFocus['studio'];
    readonly back: () => void;
    readonly result: WorldObject | string;
    readonly apply: (result: WorldObject) => string;
}

function FlightPreview({ studio, back, result, apply }: FlightProps) {
    const [issue, report] = useState('');
    return (
        <>
            {typeof result === 'string'
                ? <p role="alert">{result}</p>
                : (
                    <>
                        <MotionPreview studio={studio} item={result} choice="Fly" label="Wing preview" />
                        <small>
                            {issue || 'Your wings flap even on the ground. Change each joint in Animate → Pick pivot.'}
                        </small>
                    </>
                )}
            <div className="pair-footer">
                <button onClick={back}>Back</button>
                {typeof result !== 'string' && (
                    <button className="primary" onClick={() => report(apply(result))}>Keep flight</button>
                )}
            </div>
        </>
    );
}

interface EditorProps {
    readonly flight?: WorldObject | string;
    readonly preview: (flight?: WorldObject | string) => void;
    readonly wings?: WingPair;
    readonly studio: RuleFocus['studio'];
    readonly draft: PairDraft;
    readonly initial: PartPair;
    readonly apply: (result: WorldObject) => string;
}

function PairEditor({ draft, initial, apply, studio, wings, flight, preview }: EditorProps) {
    const [{ pair, result }, set] = useState(() => ({ pair: initial, result: computePair(draft, initial) }));
    const [active, select] = useState<'left' | 'right'>('left');
    const [message, report] = useState('');

    if (flight !== undefined) {
        return <FlightPreview studio={studio} result={flight} back={() => preview(undefined)} apply={apply} />;
    }
    const issue = typeof result === 'string' ? result : message;
    const fly = !issue && typeof result !== 'string' && wings && !pair.joined &&
            [pair.left, pair.right].every((side) => side.include && !side.dx && !side.dy)
        ? () => preview(flapWings(studio.snapshot().world, result, { ids: draft.ids, roots: wings.roots }))
        : undefined;
    function edit(next: PartPair, moving = false) {
        const candidate = computePair(draft, next);
        if (moving && typeof candidate === 'string') {
            report(candidate);
            return;
        }
        report('');
        set({ pair: next, result: candidate });
    }
    return (
        <>
            <PairPreview
                item={typeof result === 'string' ? draft.item : result}
                pair={typeof result === 'string' ? initial : pair}
            />
            <PairControls
                pair={pair}
                edit={edit}
                active={active}
                select={(key) => {
                    select(key);
                    report('');
                }}
                reset={() => edit(initial)}
            />
            <div className="pair-footer">
                {fly && <button className="primary" onClick={fly}>Try flapping</button>}
                {issue && <small role="alert">{issue}</small>}
                {!issue && !fly && <small role="status">{describeMove(pair, active)}</small>}
                <button
                    className={fly ? undefined : 'primary'}
                    disabled={typeof result === 'string'}
                    onClick={() => typeof result !== 'string' && report(apply(result))}
                >
                    Apply
                </button>
            </div>
        </>
    );
}

function usePairs({ studio, item }: RuleFocus) {
    const [draft] = useState<PairDraft>(() => ({
        item,
        ids: [studio.nextId(), studio.nextId()],
        source: studio.snapshot().draftSource
    }));
    const wings = useMemo(() => suggestWings(item, draft.source), [item, draft]);
    const pairs = useMemo(() => wings ? [wings, ...findPairs(item)] : findPairs(item), [item, wings]);
    return { draft, wings, pairs };
}
