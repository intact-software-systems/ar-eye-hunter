import { useId, useSyncExternalStore } from 'react';

import { releaseCreation } from '../release-creation.ts';
import { launches, type Launch } from '../release/launch.ts';
import type { Studio } from '../studio.ts';
import type { LaunchChoice } from './launch-studio.tsx';

interface ActionProps extends Pick<LaunchChoice, 'model' | 'source' | 'destination' | 'withoutWings'> {
    readonly perch?: string;
    readonly children: React.ReactNode;
    readonly findWater: () => void;
    readonly trial: Launch;
    readonly studio: Studio;
}

export function useLaunchRelease(studio: Studio) {
    const view = studio.snapshot();
    const choice = useSyncExternalStore(studio.companion.subscribe, studio.companion.snapshot);
    const locked = view.busy || view.status !== 'Saved' || view.draftSaving;
    const friendLocked = locked || choice.busy;
    function release(
        { source, model, destination, withoutWings }: Pick<
            LaunchChoice,
            'source' | 'model' | 'destination' | 'withoutWings'
        >,
        trial: Launch,
        play: boolean
    ) {
        if (trial.companion ? friendLocked : locked) {
            return;
        }
        void releaseCreation(studio, {
            companion: trial.companion,
            withoutWings,
            source,
            model,
            destination,
            world: trial.world,
            item: trial.item,
            play
        });
    }
    return { locked, friendLocked, release, another: !!choice.bond };
}
export const friendNotice = 'Your other friend keeps their home, tricks and personality.';

export function LaunchActions(props: ActionProps) {
    const { children, trial, studio, findWater } = props;
    const { companion } = trial;
    const dry = companion === 'Swim' && trial.surface !== 'Water';
    const { locked, friendLocked, release, another: hasFriend } = useLaunchRelease(studio);
    const warning = useId();
    const another = companion && hasFriend;
    const launch = launchInstructions(trial);
    return (
        <>
            <div className="launch-content" data-perch={!!props.perch}>
                {children}
                <small>
                    {props.perch ? 'Fly a copy from clear air. ' + props.perch : launch.hint} Your original stays in
                    {' '}
                    {studio.snapshot().world.name}. {!companion && (props.perch
                        ? 'Place in world → Build.'
                        : 'Place in world opens the copy in Build without playing.')}
                </small>
                {trial.item.disabledRules?.length
                    ? <small role="status">Reconnect missing rule targets in Build.</small>
                    : null}
            </div>
            <div className="release-actions">
                {(another || dry) && (
                    <small id={warning}>
                        {dry && 'On land your companion waits until you reach water. '}
                        {another && friendNotice}
                    </small>
                )}
                {dry && <button disabled={friendLocked} onClick={findWater}>Find water</button>}
                <button
                    aria-describedby={another || dry ? warning : undefined}
                    disabled={companion ? friendLocked : locked}
                    className="primary"
                    onClick={() => release(props, trial, true)}
                >
                    {companion ? launch.action : 'Keep here · ' + launch.action}
                </button>
                {!companion && (
                    <button
                        disabled={locked}
                        onClick={() => release(props, trial, false)}
                    >
                        Place in world
                    </button>
                )}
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
