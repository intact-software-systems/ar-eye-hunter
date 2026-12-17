import { useId, useSyncExternalStore } from 'react';

import { releaseCreation } from '../release-creation.ts';
import { launches, type Launch } from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import type { LaunchChoice } from './launch-studio.tsx';

interface ActionProps extends Pick<LaunchChoice, 'model' | 'source' | 'destination'> {
    readonly children: React.ReactNode;
    readonly findWater: () => void;
    readonly trial: Launch;
    readonly studio: Studio;
}

export function LaunchActions({ children, model, source, trial, studio, destination, findWater }: ActionProps) {
    const { companion } = trial;
    const dry = companion === 'Swim' && trial.surface !== 'Water';
    const view = studio.snapshot();
    const choice = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    const warning = useId();
    const replacing = companion && !!choice.bond;
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    const launch = launchInstructions(trial);
    function release(play: boolean) {
        if (locked || studio.snapshot().busy) {
            return;
        }
        void releaseCreation(studio, {
            companion,
            source,
            model,
            destination,
            world: trial.world,
            item: trial.item,
            play
        });
    }
    return (
        <>
            <div className="launch-content">
                {children}
                <small>
                    {launch.hint} Your original stays in {view.world.name}.{' '}
                    {!companion && 'Place in world opens the copy in Build without playing.'}
                </small>
                {trial.item.disabledRules?.length
                    ? <small role="status">Reconnect missing rule targets in Build.</small>
                    : null}
                {view.notice && <small role="status">{view.notice}</small>}
            </div>
            <div className="release-actions">
                {(replacing || dry) && (
                    <small id={warning}>
                        {dry && 'On land your companion waits until you reach water. '}
                        {replacing &&
                            'This replaces your current companion and clears its personality, favourites, tricks and house. The old drawing stays at home.'}
                    </small>
                )}
                {dry && <button disabled={locked || choice.busy} onClick={findWater}>Find water</button>}
                <button
                    aria-describedby={replacing || dry ? warning : undefined}
                    disabled={locked || (!!companion && choice.busy)}
                    className="primary"
                    onClick={() => release(true)}
                >
                    {launch.action}
                </button>
                {!companion && <button disabled={locked} onClick={() => release(false)}>Place in world</button>}
            </div>
        </>
    );
}

function launchInstructions(trial: Launch) {
    if (trial.companion) {
        const hint = trial.companion === 'Fly'
            ? 'Your companion takes off from this home and flies with you.'
            : trial.surface === 'Water'
            ? 'This spot is home. Your companion swims with you when there’s room nearby.'
            : 'This spot is home. Meet your companion to travel together.';
        return { action: launches.Companion.action, hint };
    }
    const gait = trial.kind === 'Vehicle' ? trial.item.travelDesign?.gait : undefined;
    return gait
        ? {
            action: gait.kind === 'Crawl' ? 'Start crawling' : 'Start walking',
            hint: 'Hold Forward or W and steer with the stick or A/D.'
        }
        : launches[trial.kind];
}
