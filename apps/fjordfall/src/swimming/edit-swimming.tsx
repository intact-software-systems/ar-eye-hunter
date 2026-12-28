import {
    useMemo,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { swimmingCourse } from '../play/create-test-course.ts';
import { swimIssue, swimSiteIssue } from '../play/swimming/swim-issue.ts';
import {
    swimModes,
    type Swimming,
    type SwimPoint
} from '../play/swimming/swim.ts';
import { MovementSpeed } from '../world/build/physical-properties.tsx';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { LoopEditor, SwimLoop } from './swim-path.tsx';
import { SwimPreview } from './swim-preview.tsx';
import './workshop/swim-workshop.css';
import './edit-swimming.css';

interface SwimmingProps {
    readonly studio: Studio;
    readonly item: WorldObject;
}

interface SessionProps extends SwimmingProps {
    readonly close: () => void;
}

interface SwimmingControlProps extends SwimmingProps {
    readonly children: (edit: () => void) => ReactNode;
}

interface SwimEdit {
    readonly practice: boolean;
    readonly fish: WorldObject & { readonly swim: Swimming; };
    readonly world: FjordWorld;
    readonly issue: string;
    readonly notice: string;
    readonly change: (points: readonly SwimPoint[]) => void;
    readonly setSpeed: (speed: number) => void;
    readonly undo: (() => void) | undefined;
    readonly done: () => void;
    readonly choose: (mode: Swimming['mode']) => void;
}

export function EditSwimming({ studio, item, children }: SwimmingControlProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [draft, open] = useState<WorldObject>();
    function edit() {
        if (item.swim) {
            open(item);
            dialog.current!.showModal();
        }
    }
    return (
        <>
            {children(edit)}
            {item.swim && <button onClick={edit}>Edit swimming</button>}
            <dialog
                ref={dialog}
                aria-label="Edit swimming"
                className="swim-workshop edit-swimming"
                onClose={() => open(undefined)}
            >
                {draft && (
                    <LoopEditor>
                        <SwimmingSession studio={studio} item={draft} close={() => dialog.current?.close()} />
                    </LoopEditor>
                )}
            </dialog>
        </>
    );
}

export function toSwimEditWorld(source: FjordWorld, fish: WorldObject): FjordWorld {
    // SwimPreview and its overlay frame the last model. Only reorder the private trial.
    return { ...source, objects: [...source.objects.filter((other) => other.id !== fish.id), fish] };
}

function useSwimEdit({ studio, item, close }: SessionProps): SwimEdit {
    const [source] = useState(() => studio.snapshot().world);
    const [practice] = useState(() => !!swimSiteIssue(item, source, 'Home only'));
    const [course] = useState(() => practice ? swimmingCourse(source, item, 'Library') : source);
    const [mode, choose] = useState(item.swim!.mode);
    const [speed, setSpeed] = useState(item.speed);
    const [history, record] = useState<readonly (readonly SwimPoint[])[]>([item.swim!.route]);
    const [notice, report] = useState('');
    const route = history.at(-1)!;
    const fish = useMemo(() => {
        const original = item.swim!;
        const swim: Swimming = {
            ...original,
            mode,
            route: mode === 'Follow path' ? route : mode === original.mode ? original.route : []
        };
        return { ...item, swim, speed };
    }, [item, mode, route, speed]);
    const model = useMemo(() => {
        if (!course || !practice) {
            return fish;
        }
        const preview = course.objects[0];
        return { ...preview, speed, swim: { ...fish.swim, route: preview.swim!.route } };
    }, [course, practice, fish, speed]);
    const world = useMemo(() => toSwimEditWorld(course ?? source, model), [course, source, model]);
    const issue = swimIssue(model, world);
    function change(points: readonly SwimPoint[]) {
        report('');
        record([...history.slice(-63), points]);
    }
    function done() {
        const view = studio.snapshot();
        const placing = view.mode === 'Build' && view.pending === item;
        const creating = view.mode === 'Create' && view.draft === item;
        if (
            studio.room || view.world !== source || (!placing && !creating) || studio.savingPlacement ||
            (view.editing && view.editing.id !== item.id)
        ) {
            report('This draft changed. Cancel and reopen swimming.');
            return;
        }
        const unchanged = speed === item.speed && jsonEquals(item.swim, fish.swim);
        if (issue) {
            return;
        }
        if (!unchanged && placing) {
            studio.preview(fish, { missingSurface: undefined, power: true });
        }
        if (unchanged || (placing ? studio.snapshot().pending !== item : studio.update(fish))) {
            close();
        }
        else {
            report(studio.snapshot().notice);
        }
    }
    const undo = history.length > 1 ? () => record(history.slice(0, -1)) : undefined;
    return { fish, world, issue, notice, change, undo, done, choose, setSpeed, practice };
}

function SwimmingSession(props: SessionProps) {
    const { fish, world, issue, notice, change, undo, done, choose, setSpeed, practice } = useSwimEdit(props);
    const { mode, route } = fish.swim;
    const following = !practice && mode === 'Follow path';
    const [paused, pause] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    return (
        <>
            <div className="row">
                <button onClick={props.close}>Cancel</button>
                <strong>Edit swimming</strong>
                <button className="primary" disabled={!!issue} onClick={done}>Done</button>
            </div>
            <div className="swim-window">
                <SwimPreview
                    world={world}
                    quality={props.studio.graphics.choice}
                    paused={paused || !!issue}
                    placement={false}
                    editLoop={following ? change : undefined}
                />
                {!issue && <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}
                </button>}
            </div>
            <div className="swim-settings">
                {practice && <small>Practice water · Choose a home in water before drawing a path.</small>}
                <div className="row">
                    {swimModes.map((name) => (
                        <button
                            key={name}
                            disabled={practice && name === 'Follow path'}
                            aria-pressed={mode === name}
                            onClick={() => choose(name)}
                        >
                            {name}
                        </button>
                    ))}
                </div>
                {(issue || notice) && <span role="alert">{issue || notice}</span>}
                {following && (
                    <SwimLoop
                        fish={fish}
                        route={route}
                        change={change}
                        clear={route.length ? () => change([]) : undefined}
                        undo={undo}
                    />
                )}
                <MovementSpeed speed={fish.speed} change={setSpeed} />
            </div>
        </>
    );
}
