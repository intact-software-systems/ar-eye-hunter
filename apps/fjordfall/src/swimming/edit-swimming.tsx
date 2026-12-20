import {
    useMemo,
    useRef,
    useState
} from 'react';

import { jsonEquals } from '@shared/repository/state-utils.ts';

import { swimIssue } from '../play/swimming/swim-issue.ts';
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

interface SwimEdit {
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

export function EditSwimming({ studio, item }: SwimmingProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [draft, open] = useState<WorldObject>();
    return (
        <>
            <button
                onClick={() => {
                    open(item);
                    dialog.current!.showModal();
                }}
            >
                Edit swimming
            </button>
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
    const world = useMemo(() => toSwimEditWorld(source, fish), [source, fish]);
    const issue = swimIssue(fish, source);
    function change(points: readonly SwimPoint[]) {
        report('');
        record([...history.slice(-63), points]);
    }
    function done() {
        const view = studio.snapshot();
        if (
            studio.room || view.world !== source || view.mode !== 'Create' || view.draft !== item ||
            view.editing?.id !== item.id
        ) {
            report('This draft changed. Cancel and reopen swimming.');
            return;
        }
        const unchanged = speed === item.speed && jsonEquals(item.swim, fish.swim);
        if (!issue && (unchanged || studio.update(fish))) {
            close();
        }
        else {
            report(studio.snapshot().notice);
        }
    }
    const undo = history.length > 1 ? () => record(history.slice(0, -1)) : undefined;
    return { fish, world, issue, notice, change, undo, done, choose, setSpeed };
}

function SwimmingSession(props: SessionProps) {
    const { fish, world, issue, notice, change, undo, done, choose, setSpeed } = useSwimEdit(props);
    const { mode, route } = fish.swim;
    const following = mode === 'Follow path';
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
                <div className="row">
                    {swimModes.map((name) => (
                        <button
                            key={name}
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
