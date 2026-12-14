import { useCallback, useState } from 'react';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { idleInput, SoloPlay } from '../play/solo-play.ts';
import { Thumbnail } from '../rules/rule-editor.tsx';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { PreviewCanvas } from '../scene/preview-canvas.tsx';
import { starterTerrain } from '../terrain/starter-terrain.ts';
import { WorldChoices } from '../terrain/world-choices.tsx';
import { createWorld, projectName, type WorldObject } from './fjord-world.ts';
import { adjustLaunch, launches, launchTypes, prepareLaunch, type Launch, type LaunchKind } from './launch.ts';
import { releaseCreation, type Destination } from './release-creation.ts';
import type { Studio } from './studio.ts';
import './launch-studio.css';

interface Props {
    readonly source: WorldObject;
    readonly studio: Studio;
    readonly back: () => void;
    readonly cancel: () => void;
}
function LaunchPreview({ trial, studio }: { trial: Launch; studio: Studio; }) {
    const [paused, pause] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const start = useCallback((scene: FjordScene) => {
        const { world, item } = trial;
        const size = computeSize(computeVolume(item.sketch), item.scale);
        scene.show(world.objects, '', false, [item.id]);
        function begin() {
            const play = new SoloPlay(world);
            play.startAtCreation(item.id, scene.aspect);
            return play;
        }
        let play = begin();
        let time = 0;
        return (dt: number) => {
            time += dt;
            if (time > 4) {
                play = begin();
                time = 0;
            }
            const frame = play.advance(dt, { ...idleInput, move: time < 1 ? .35 : 0 });
            const body = frame.poses.find((o) => o.id === item.id);
            if (!body) {
                play = begin();
                time = 0;
                return;
            }
            const distance = Math.max(
                4,
                size.height * 1.6,
                Math.hypot(size.width, size.depth) * 1.35 / Math.min(1, scene.aspect)
            );
            const camera = {
                x: body.x + distance * .38,
                y: body.y + size.height / 2 + distance * .48,
                z: body.z + distance * .93,
                yaw: .39,
                pitch: -.45
            };
            scene.play({ ...frame, camera }, dt);
        };
    }, [trial]);
    return (
        <div className="swim-window">
            <PreviewCanvas
                world={trial.world}
                label={trial.kind + ' placement preview'}
                quality={studio.graphics.choice}
                rate={paused ? 0 : 1}
                start={start}
            />
            <button onClick={() => pause(!paused)}>{paused ? 'Resume preview' : 'Pause preview'}</button>
        </div>
    );
}

export function LaunchStudio({ studio, source, back, cancel }: Props) {
    const [kind, choose] = useState<LaunchKind>();
    const [destination, setDestination] = useState<Destination>();
    const [history, change] = useState<readonly Launch[]>([]);
    const [error, report] = useState('');
    const trial = history.at(-1);
    const view = studio.snapshot();
    const worlds = [view.world, ...view.worlds.filter((o) => o.id !== view.world.id)].filter((o) => !o.game);
    function select(value: Destination) {
        if (!kind) {
            return;
        }
        const world = typeof value === 'string'
            ? { ...createWorld(studio.nextId()), name: projectName(value, view.worlds), terrain: starterTerrain(value) }
            : value;
        const result = prepareLaunch({ source, kind, destination: world, nextId: () => studio.nextId() });
        if (typeof result === 'string') {
            report(result);
            return;
        }
        report('');
        setDestination(value);
        change([result]);
    }
    function move(dx: number, dz: number, turn = false) {
        if (!trial) {
            return;
        }
        const { x, z, turns } = trial.item;
        const next = adjustLaunch(trial, { x: x + dx, z: z + dz, turns: turn ? (turns + 1) % 4 : turns });
        if (typeof next === 'string') {
            report(next);
            return;
        }
        report('');
        change([...history.slice(-31), next]);
    }
    function previous() {
        report('');
        if (trial) {
            change([]);
            setDestination(undefined);
        }
        else if (kind) {
            choose(undefined);
        }
        else {
            back();
        }
    }
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    function release(play: boolean) {
        if (!trial || !destination || locked || studio.snapshot().busy) {
            return;
        }
        void releaseCreation(studio, { destination, world: trial.world, item: trial.item, play });
    }
    return (
        <>
            <div className="row">
                <button disabled={view.busy} onClick={previous}>Back</button>
                <strong>{trial ? trial.kind : kind ? 'Choose world' : 'Launch as…'}</strong>
                <button disabled={view.busy} onClick={cancel}>Cancel</button>
            </div>
            {!trial && (
                <div className="launch-source">
                    <Thumbnail item={source} />
                    <strong>{source.name}</strong>
                    <small>{kind ?? 'Choose how to enter the world with a copy.'}</small>
                </div>
            )}
            {!kind && (
                <div className="launch-types">
                    {launchTypes.map((name) => (
                        <button
                            key={name}
                            aria-label={name}
                            onClick={() => choose(name)}
                        >
                            <strong>{name}</strong>
                            <small>{launches[name].hint}</small>
                        </button>
                    ))}
                </div>
            )}
            {error && <small role="alert" className="warning">{error}</small>}
            {kind && !trial && <WorldChoices worlds={worlds} locked={false} open={select} create={select} />}
            {trial && (
                <>
                    <LaunchPreview trial={trial} studio={studio} />
                    <strong>
                        {trial.world.name} · {trial.surface} · {trial.item.x}, {trial.item.z} · {trial.item.turns * 90}°
                    </strong>
                    <small>{launches[trial.kind].hint} Your original stays in {view.world.name}.</small>
                    {trial.item.disabledRules?.length
                        ? <small role="status">Reconnect missing rule targets in Build.</small>
                        : null}
                    <div className="launch-adjust">
                        <button aria-label="Move left" onClick={() => move(-1, 0)}>←</button>
                        <button aria-label="Move forward" onClick={() => move(0, -1)}>↑</button>
                        <button aria-label="Move back" onClick={() => move(0, 1)}>↓</button>
                        <button aria-label="Move right" onClick={() => move(1, 0)}>→</button>
                        <button onClick={() => move(0, 0, true)}>Turn creation</button>
                        <button
                            disabled={history.length < 2}
                            onClick={() => {
                                report('');
                                change(history.slice(0, -1));
                            }}
                        >
                            Undo placement
                        </button>
                    </div>
                    {view.notice && <small role="status">{view.notice}</small>}
                    <div className="release-actions">
                        <button disabled={locked} className="primary" onClick={() => release(true)}>
                            {launches[trial.kind].action}
                        </button>
                        <button disabled={locked} onClick={() => release(false)}>Place and build</button>
                    </div>
                </>
            )}
        </>
    );
}
