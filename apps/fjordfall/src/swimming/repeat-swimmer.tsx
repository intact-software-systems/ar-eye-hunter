import { useMemo, useRef, useState } from 'react';
import type { PlayerInput } from '../controls/player-input.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { validateWorld } from '../world/world-file.ts';
import { prepareIsland } from './prepare-island.ts';
import { moveLoop, ReleaseControls, type ReleasePosition } from './release-position.tsx';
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
    const [prepared] = useState(() => prepareIsland({ studio, item }, source));
    const [history, change] = useState<readonly ReleasePosition[]>(() =>
        prepared.fish ? [{ x: prepared.fish.x, z: prepared.fish.z, turns: item.turns, site: 0 }] : []
    );
    const [paused, setPaused] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    const view = studio.snapshot();
    const preview = useMemo(() => {
        if (!prepared.fish || !item.swim) {
            return;
        }
        const position = history.at(-1)!;
        const route = moveLoop(item.swim.route, { x: item.x, z: item.z, turns: item.turns, site: 0 }, position);
        const fish = {
            ...prepared.fish,
            x: position.x,
            z: position.z,
            turns: position.turns,
            swim: { ...item.swim, route }
        };
        const world = { ...source, objects: [...source.objects, fish] };
        return { world, fish, issue: validateWorld(world)[0] };
    }, [source, item, history, prepared]);
    if (!preview || !prepared.sites) {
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
            <ReleaseControls world={world} history={history} sites={prepared.sites} change={change} />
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
