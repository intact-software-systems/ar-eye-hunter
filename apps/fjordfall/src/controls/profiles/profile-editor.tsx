import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
    computeProfile,
    profileGuide,
    profileStroke,
    roofProfile,
    type ProfileGuide
} from '../../drawing/sculpt/profile.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ProfileViews } from './profile-views.tsx';
import './profile-editor.css';

const tools = ['Draw', 'Erase', 'Fill'] as const;
type Mask = readonly number[];

export function ProfileEditor({ studio, item }: RuleFocus) {
    const [base, open] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => open(item)}>Draw another view</button>
            {base && <ProfileDialog studio={studio} item={base} close={() => open(undefined)} />}
        </>
    );
}

interface DialogProps extends RuleFocus {
    readonly close: () => void;
}

function mirror(mask: Mask, width: number) {
    return mask.map((_, i) => mask[i + width - 1 - 2 * (i % width)]);
}

function useProfile({ studio, item, close }: DialogProps) {
    const [source] = useState(studio.snapshot().draftSource);
    const [side, turn] = useState<ProfileGuide['side']>('Right');
    const guide = useMemo(() => profileGuide(item, side, source), [item, side, source]);
    const [history, remember] = useState<Mask[]>([]);
    const [tool, choose] = useState<typeof tools[number]>('Erase');
    const [notice, report] = useState('');
    const mask = history.at(-1) ?? guide.mask;
    const result = useMemo(() => computeProfile(guide, mask), [guide, mask]);

    function face(end: ProfileGuide['side']) {
        if (end !== side) {
            remember(history.map((entry) => mirror(entry, guide.width)));
            turn(end);
            report('');
        }
    }
    function stage(next: Mask) {
        report('');
        if (next.some((value, i) => value !== mask[i])) {
            remember([...history.slice(-99), next]);
        }
    }
    function undo() {
        remember(history.slice(0, -1));
        report('');
    }
    function stroke(points: number[]) {
        if (points.length) {
            stage(profileStroke(guide, mask, { tool, points }));
        }
        else {
            report('Keep your stroke inside the grid.');
        }
    }
    function apply() {
        const view = studio.snapshot();
        if (
            studio.room || view.mode !== 'Create' || view.draft !== item || view.draftSource !== source ||
            view.pending || view.busy || view.revision || view.outline || view.testing
        ) {
            report('Drawing changed. Reopen Draw another view.');
            return;
        }
        if (result.error || result.item === item) {
            return;
        }
        if (studio.reshape(result.item) || studio.snapshot().revision) {
            close();
        }
        else {
            report(studio.snapshot().notice || 'Could not apply this view.');
        }
    }
    return { guide, mask, result, notice, tool, choose, stroke, face, stage, undo, apply, canUndo: !!history.length };
}

function ProfileDialog(props: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => ref.current?.showModal(), []);
    const edit = useProfile(props);
    const { guide, mask, result, notice, face, apply } = edit;
    const [yaw, turn] = useState(0);
    const blank = !mask.some(Boolean) && guide.mask.some(Boolean);
    const issue = notice || (!blank && result.error);
    return (
        <dialog ref={ref} className="profile-editor" aria-label="Draw another view" onCancel={props.close}>
            <div className="profile-row">
                {(['Right', 'Left'] as const).map((side) => (
                    <button
                        key={side}
                        aria-pressed={guide.side === side}
                        onClick={() => {
                            face(side);
                            turn(0);
                        }}
                    >
                        {side} end
                    </button>
                ))}
                <button onClick={() => turn(yaw + Math.PI / 4)}>Turn view</button>
            </div>
            <ProfileViews
                guide={guide}
                mask={mask}
                result={result}
                stroke={edit.stroke}
                level={props.studio.graphics.level}
                yaw={yaw + (guide.side === 'Right' ? -Math.PI / 3 : Math.PI / 3)}
            />
            <ProfileTools {...edit} />
            {issue ? <small role="alert">{issue}</small> : (
                <small role="status">
                    <span className="profile-keys">Move with arrows. Space starts a line. Enter previews.</span>
                    <span>
                        {blank
                            ? 'Draw inside the faint guide. Restore brings the whole shape back.'
                            : result.item === props.item
                            ? 'Erase to trim the front or Clear to draw it. For more room, increase Depth first.'
                            : 'Preview of both views. Apply to keep this shape.'}
                    </span>
                </small>
            )}
            <div className="profile-row">
                <button onClick={props.close}>Cancel</button>
                <button className="primary" disabled={!!result.error || result.item === props.item} onClick={apply}>
                    Apply
                </button>
            </div>
        </dialog>
    );
}

function ProfileTools({ guide, mask, tool, choose, stage, undo, canUndo }: ReturnType<typeof useProfile>) {
    const roof = roofProfile(guide);
    return (
        <>
            <div className="profile-row">
                {tools.map((name) => (
                    <button key={name} aria-pressed={name === tool} onClick={() => choose(name)}>{name}</button>
                ))}
                <button disabled={!roof.some((value, i) => value !== guide.mask[i])} onClick={() => stage(roof)}>
                    Roof
                </button>
            </div>
            <div className="profile-row">
                <button
                    onClick={() => {
                        choose('Draw');
                        stage(mask.map(() => 0));
                    }}
                >
                    Clear
                </button>
                <button
                    onClick={() => {
                        choose('Erase');
                        stage(guide.mask);
                    }}
                >
                    Restore
                </button>
                <button disabled={!canUndo} onClick={undo}>Undo stroke</button>
            </div>
        </>
    );
}
