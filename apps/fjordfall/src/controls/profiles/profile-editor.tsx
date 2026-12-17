import { useLayoutEffect, useMemo, useRef, useState } from 'react';

import {
    computeProfile,
    mirrorStencil,
    profileGuide,
    profileStencil,
    profileStroke,
    roofProfile,
    type ProfileGuide,
    type ProfileStencil
} from '../../drawing/sculpt/profile.ts';
import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ProfileViews } from './profile-views.tsx';
import './profile-editor.css';

const tools = ['Draw', 'Erase', 'Fill', 'Width'] as const;

interface Stencil {
    readonly history: readonly ProfileStencil[];
    readonly tool: typeof tools[number];
}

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

function useStencil(guide: ProfileGuide, clearNotice: () => void) {
    const [front, changeFront] = useState<Stencil>({ history: [], tool: 'Erase' });
    const [top, changeTop] = useState<Stencil>({ history: [], tool: 'Width' });
    const above = guide.side === 'Top';
    const { tool, history } = above ? top : front;
    function change(next: Stencil) {
        clearNotice();
        if (above) {
            changeTop(next);
        }
        else {
            changeFront(next);
        }
    }
    const other = above ? front : top;
    // Store end strokes from the right, mirroring only at the canvas boundary.
    const current = useMemo(() => {
        const saved = history.at(-1);
        if (!saved) {
            return profileStencil(guide.mask);
        }
        return guide.side === 'Left' ? mirrorStencil(saved, guide.width) : saved;
    }, [guide, history]);
    function stage(next: ProfileStencil, nextTool = tool) {
        if (next.mask.some((value, i) => value !== current.mask[i] || next.untrimmed[i] !== current.untrimmed[i])) {
            const stored = guide.side === 'Left' ? mirrorStencil(next, guide.width) : next;
            change({ history: [...history.slice(-99), stored], tool: nextTool });
        }
        else if (nextTool !== tool) {
            choose(nextTool);
        }
    }
    function choose(next: Stencil['tool']) {
        change({ history, tool: next });
    }
    function undo() {
        change({ history: history.slice(0, -1), tool });
    }
    return { current, tool, stage, choose, undo, canUndo: !!history.length, otherStarted: !!other.history.length };
}

function useProfile({ studio, item, close }: DialogProps) {
    const [source] = useState(studio.snapshot().draftSource);
    const [side, turn] = useState<ProfileGuide['side']>('Right');
    const guide = useMemo(() => profileGuide(item, side, source), [item, side, source]);
    const [notice, report] = useState('');
    const stencil = useStencil(guide, () => report(''));
    const { current, stage, tool } = stencil;
    const { mask } = current;
    const result = useMemo(() => computeProfile(guide, mask), [guide, mask]);
    function face(end: ProfileGuide['side']) {
        turn(end);
        report('');
    }
    function stroke(points: number[]) {
        if (points.length) {
            stage(profileStroke(guide, current, { tool, points }));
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
    return { ...stencil, mask, guide, result, notice, stroke, face, apply };
}

const angles = { Right: -Math.PI / 3, Left: Math.PI / 3, Top: Math.PI / 8 };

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
                {(['Right', 'Left', 'Top'] as const).map((side) => (
                    <button
                        key={side}
                        aria-pressed={guide.side === side}
                        onClick={() => {
                            face(side);
                            turn(0);
                        }}
                    >
                        {side === 'Top' ? side : side + ' end'}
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
                yaw={yaw + angles[guide.side]}
                widthBrush={edit.tool === 'Width'}
            />
            <ProfileTools {...edit} />
            {issue ? <small role="alert">{issue}</small> : <ProfileHint edit={edit} blank={blank} />}
            <div className="profile-row">
                <button onClick={props.close}>Cancel</button>
                <button className="primary" disabled={!!result.error || result.item === props.item} onClick={apply}>
                    Apply
                </button>
            </div>
        </dialog>
    );
}

function ProfileHint({ edit, blank }: { edit: ReturnType<typeof useProfile>; blank: boolean; }) {
    const { guide, tool, otherStarted, result } = edit;
    const top = guide.side === 'Top';
    const active = top ? 'Top' : 'Front';
    let hint = 'Erase to trim or Clear to draw. Increase Depth first for more room.';
    if (blank) {
        hint = 'Draw inside the faint guide. Restore brings the whole shape back.';
    }
    else if (tool === 'Width') {
        hint = top
            ? 'Drag along one edge. Move closer to the line to narrow both sides.'
            : 'Drag down one edge. Move closer to the line to narrow both sides.';
    }
    else if (result.item !== guide.item) {
        hint = 'Apply to keep this shape.';
    }
    if (otherStarted) {
        return <small role="status">Apply keeps only {active}. Reopen to add the other view.</small>;
    }
    return (
        <small role="status">
            <span className="profile-keys">Move with arrows. Space starts a line. Enter previews.</span>
            <span>{hint}</span>
        </small>
    );
}

function ProfileTools({ guide, mask, tool, choose, stage, undo, canUndo }: ReturnType<typeof useProfile>) {
    const roof = guide.side === 'Top' ? undefined : roofProfile(guide);
    return (
        <>
            <div className="profile-row">
                {tools.map((name) => (
                    <button
                        key={name}
                        aria-pressed={name === tool}
                        onClick={() => choose(name)}
                    >
                        {name}
                    </button>
                ))}
                {roof && (
                    <button
                        disabled={!roof.some((value, i) => value !== guide.mask[i])}
                        onClick={() => stage({ mask: roof, untrimmed: guide.mask })}
                    >
                        Roof
                    </button>
                )}
            </div>
            <div className="profile-row">
                <button
                    onClick={() => stage(profileStencil(mask.map(() => 0)), 'Draw')}
                >
                    Clear
                </button>
                <button
                    onClick={() => stage(profileStencil(guide.mask), guide.side === 'Top' ? 'Width' : 'Erase')}
                >
                    Restore
                </button>
                <button disabled={!canUndo} onClick={undo}>Undo stroke</button>
            </div>
        </>
    );
}
