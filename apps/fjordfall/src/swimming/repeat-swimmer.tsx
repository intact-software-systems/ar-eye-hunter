import {
    useMemo,
    useRef,
    useState
} from 'react';

import type { PlayerInput } from '../controls/input/player-input.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { prepareIsland, releaseSites } from './prepare-island.ts';
import {
    moveLoop,
    ReleaseControls,
    type ReleasePosition
} from './release-position.tsx';
import { SwimPreview } from './swim-preview.tsx';

interface RepeatProps {
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly restart: () => void;
}
export function RepeatSwimmer({ studio, item, restart, input }: RepeatProps & { input: PlayerInput; }) {
    const [open, setOpen] = useState(false);
    const dialog = useRef<HTMLDialogElement>(null);
    return (
        <>
            <button
                onClick={() => {
                    input.previewing = true;
                    setOpen(true);
                    dialog.current!.showModal();
                }}
            >
                Add another
            </button>
            <dialog
                className="swim-workshop"
                ref={dialog}
                aria-label="Add another swimmer"
                onClose={() => {
                    input.previewing = false;
                    input.clear();
                    setOpen(false);
                }}
            >
                <div className="row">
                    <strong>Add another swimmer</strong>
                    <button onClick={() => dialog.current!.close()}>Cancel</button>
                </div>
                {open && (
                    <RepeatPreview
                        studio={studio}
                        item={item}
                        restart={() => {
                            dialog.current!.close();
                            restart();
                        }}
                    />
                )}
            </dialog>
        </>
    );
}

function RepeatPreview({ studio, item, restart }: RepeatProps) {
    const [source] = useState(() => studio.snapshot().world);
    const [prepared] = useState(() => {
        const nearby = releaseSites(source, item, item);
        const sites = nearby.length ? nearby : releaseSites(source, item);
        return prepareIsland({ studio, item, selected: { sites, scale: item.scale ?? 1 } }, source);
    });
    const [history, change] = useState<readonly ReleasePosition[]>(() =>
        prepared.fish ? [{ ...prepared.fit.sites[0].water, turns: item.turns, site: 0, fit: prepared.fit }] : []
    );
    const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    const view = studio.snapshot();
    const preview = useMemo(() => repeatTrial({ source, item, history, prepared }), [source, item, history, prepared]);
    if (!preview) {
        return <p role="alert">{prepared.error ?? 'Choose a swimmer.'}</p>;
    }
    const { world, fish, issue } = preview;
    function release() {
        const current = studio.snapshot();
        if (current.world !== source || current.mode !== 'Play' || studio.room || current.status !== 'Saved' || issue) {
            return;
        }
        studio.mode('Build');
        if (studio.commit(world)) {
            studio.mode('Play', fish.id);
            restart();
        }
    }
    return (
        <>
            {issue ? <p role="alert">{issue}</p> : (
                <div className="swim-window">
                    <SwimPreview world={world} paused={paused} quality={studio.graphics.choice} placement={true} />
                    <button onClick={() => setPaused(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
                </div>
            )}
            <ReleaseControls world={world} history={history} change={change} />
            <small>Release a copy and restart Play from shore. Undo in Edit world.</small>
            <button
                className="primary"
                disabled={!!issue || view.status !== 'Saved' || view.busy || view.draftSaving}
                onClick={release}
            >
                Release fish
            </button>
        </>
    );
}

interface RepeatTrialInput {
    readonly source: FjordWorld;
    readonly item: WorldObject;
    readonly history: readonly ReleasePosition[];
    readonly prepared: ReturnType<typeof prepareIsland>;
}

function repeatTrial({ source, item, history, prepared }: RepeatTrialInput) {
    if (!prepared.fish || !item.swim) {
        return;
    }
    const position = history.at(-1)!;
    const route = moveLoop(item.swim.route, item, position);
    const fish = {
        ...prepared.fish,
        x: position.x,
        z: position.z,
        turns: position.turns,
        swim: { ...item.swim, route }
    };
    const world = { ...source, objects: [...source.objects, fish] };
    return { world, fish, issue: validateWorld(world)[0] };
}
