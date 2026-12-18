import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import { MotionPreview } from '../../abilities/motion-preview.tsx';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { focusTool } from '../selection-draft.ts';
import { flapWings } from './flap-wings.ts';
import { PairPreview } from './pair-preview.tsx';
import { computePair, findPairs, type PairDraft, type PartPair } from './part-pairs.ts';
import { suggestWings, type WingPair } from './suggest-wings.ts';
import './find-pairs.css';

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
    const [draft] = useState<PairDraft>(() => ({
        item,
        ids: [studio.nextId(), studio.nextId()],
        source: studio.snapshot().draftSource
    }));
    const wings = useMemo(() => suggestWings(item, draft.source), [item, draft]);
    const pairs = useMemo(() => wings ? [wings, ...findPairs(item)] : findPairs(item), [item, wings]);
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

const moves = [
    ['left', ArrowLeft, -1, 0],
    ['up', ArrowUp, 0, -1],
    ['down', ArrowDown, 0, 1],
    ['right', ArrowRight, 1, 0]
] as const;

function describeMove(pair: PartPair, active: 'left' | 'right') {
    const { include, dx, dy } = pair[active];
    if (!include) {
        return 'Left out. Its blocks stay in place.';
    }
    const label = active === 'left' ? 'A' : 'B';
    const shift = [
        dx && Math.abs(dx) + (dx < 0 ? ' left' : ' right'),
        dy && Math.abs(dy) + (dy < 0 ? ' up' : ' down')
    ].filter(Boolean).join(', ');
    const hint = shift ? label + ' moved ' + shift + '.' : 'Move ' + label + ' with the arrows.';
    return pair.joined ? 'Joined. ' + hint : hint;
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

interface ControlsProps {
    readonly pair: PartPair;
    readonly active: 'left' | 'right';
    readonly select: (key: 'left' | 'right') => void;
    readonly edit: (next: PartPair, moving?: boolean) => void;
    readonly reset: () => void;
}
function PairControls({ pair, active, select, edit, reset }: ControlsProps) {
    const side = pair[active];
    const other = active === 'left' ? pair.right : pair.left;
    function move(dx: number, dy: number) {
        edit({ ...pair, [active]: { ...side, dx: side.dx + dx, dy: side.dy + dy } }, true);
    }
    function rename(name: string) {
        edit(pair.joined ? { ...pair, name } : { ...pair, [active]: { ...side, name } });
    }
    return (
        <div className="pair-controls">
            <div>
                {(['left', 'right'] as const).map((key) => (
                    <button
                        key={key}
                        aria-pressed={key === active}
                        aria-label={(key === 'left' ? 'A: ' : 'B: ') +
                            (pair[key].include ? pair[key].name || 'Name?' : 'Left out')}
                        onClick={() => select(key)}
                    >
                        <b>{key === 'left' ? 'A' : 'B'}:</b>
                        <span>{pair[key].include ? pair[key].name || 'Name?' : 'Left out'}</span>
                    </button>
                ))}
            </div>
            <label>
                Part name<input
                    maxLength={48}
                    disabled={!side.include}
                    value={pair.joined ? pair.name : side.name}
                    onChange={(e) => rename(e.target.value)}
                />
            </label>
            <div>
                <button
                    disabled={!other.include}
                    onClick={() =>
                        edit({
                            ...pair,
                            joined: false,
                            [active]: { ...side, include: !side.include, dx: 0, dy: 0 }
                        })}
                >
                    {side.include ? 'Leave out' : 'Include'}
                </button>
                <button
                    disabled={!side.include || !other.include}
                    onClick={() => edit({ ...pair, joined: !pair.joined })}
                >
                    {pair.joined ? 'Split' : 'Join'}
                </button>
                <button onClick={reset}>Reset</button>
            </div>
            <NudgeButtons enabled={side.include} move={move} />
        </div>
    );
}

interface NudgeProps {
    readonly enabled: boolean;
    readonly move: (dx: number, dy: number) => void;
}

function NudgeButtons({ enabled, move }: NudgeProps) {
    return (
        <div>
            {moves.map(([name, Icon, dx, dy]) => (
                <button
                    key={name}
                    aria-label={'Nudge ' + name}
                    disabled={!enabled}
                    onClick={() => move(dx, dy)}
                >
                    <Icon />
                </button>
            ))}
        </div>
    );
}
