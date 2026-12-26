import { PawPrint } from 'lucide-react';
import { useLayoutEffect } from 'react';

import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { ActiveCompanion, usePlayCompanion } from '../companions/use-play-companion.ts';
import { CarePanel, conflictMessage } from './care-panel.tsx';
import { DrawTogether } from './draw-together.tsx';
import { Greeting } from './greeting.tsx';
import { NeighbourGame } from './neighbour-game.tsx';
import { useCareNavigation, type CareTool } from './use-care-navigation.ts';
import { useIntroductions, type Meeting } from './use-introductions.ts';

import './companion-menu.css';

export interface ProfileProps {
    readonly state: ActiveCompanion;
    readonly close: () => void;
    readonly open: (tool: CareTool) => void;
}

export interface CompanionMenuProps {
    readonly idea?: string;
    readonly canvas: HTMLCanvasElement;
    readonly scene: FjordScene;
    readonly state: NonNullable<ReturnType<typeof usePlayCompanion>>;
}

export function CompanionMenu(props: CompanionMenuProps) {
    const { state } = props;
    const navigation = useCareNavigation(props);
    const { paw, showCare, panel } = navigation;
    const { meeting, introduce, game, stop, stopVisit } = useIntroductions(props.scene, state, props.idea);
    const decorating = panel === 'home' && !state.forgetFailed && state.here ? state.drawing : undefined;
    const solo = state.forgetFailed ? undefined : state.solo;
    useLayoutEffect(() => {
        if (!decorating) {
            return;
        }
        const play = solo?.current;
        play?.decorateHome(decorating);
        return () => play?.decorateHome(undefined);
    }, [decorating, solo]);
    if (state.forgetFailed) {
        if (state.conflict) {
            return <div role="alert" className="forget-failed">{conflictMessage}</div>;
        }
        return (
            <div role="alert" className="forget-failed">
                Could not forget permanently.{' '}
                <button disabled={state.busy} onClick={() => void state.studio.companion.choose(undefined)}>
                    {state.busy ? 'Retrying…' : 'Retry'}
                </button>
            </div>
        );
    }
    return (
        <>
            <button
                ref={paw}
                aria-description={state.lesson ? 'Remember ' + state.lesson.name + '?' : undefined}
                aria-label="My companion"
                title="My companion"
                aria-haspopup="dialog"
                onClick={showCare}
            >
                <PawPrint />
                {state.waiting && 'Waiting for water'}
                {state.lesson && <span role="status">Remember {state.lesson.name}?</span>}
            </button>
            {meeting?.activity
                ? <Activity meeting={meeting} stopVisit={stopVisit} />
                : meeting && <Greeting state={state} meeting={meeting} />}
            {game && <NeighbourGame state={state} game={game} stop={stop} />}
            <CareDialog state={state} navigation={navigation} decorating={decorating} introduce={introduce} />
        </>
    );
}

function Activity({ meeting, stopVisit }: { readonly meeting: Meeting; readonly stopVisit: () => void; }) {
    return (
        <div className="shared-greeting" role="status">
            <span>
                {meeting.activity === 'Ride'
                    ? 'A little lift'
                    : meeting.activity === 'Party'
                    ? 'Welcome · ' + meeting.resident.house?.roof
                    : meeting.activity === 'Copy'
                    ? 'Follow the leader'
                    : 'Our dance · ' + meeting.exchange?.trick.moves.join(' + ')}
                {meeting.neighbours?.some((friend) => friend.watching) && ' · A shy friend watches'}
            </span>
            <button style={{ pointerEvents: 'auto' }} onClick={stopVisit}>
                {meeting.activity === 'Ride'
                    ? 'Land now'
                    : meeting.activity === 'Party'
                    ? 'End party'
                    : meeting.activity === 'Copy'
                    ? 'Stop copying'
                    : 'Stop dance'}
            </button>
        </div>
    );
}

interface DialogProps {
    readonly state: ActiveCompanion;
    readonly navigation: ReturnType<typeof useCareNavigation>;
    readonly decorating: ActiveCompanion['drawing'];
    readonly introduce: ReturnType<typeof useIntroductions>['introduce'];
}

function CareDialog({ state, navigation, decorating, introduce }: DialogProps) {
    const { dialog, choose, back, panel } = navigation;
    const { solo } = state;
    return (
        <dialog
            aria-label="My companion"
            ref={dialog}
            className="companion-menu"
            onFocusCapture={(event) => {
                if (decorating) {
                    solo?.current?.decorateHome(event.target instanceof HTMLSelectElement ? 'Precise' : decorating);
                }
            }}
            onKeyDown={(event) => event.stopPropagation()}
            onCancel={(event) => {
                if (panel && !event.defaultPrevented) {
                    event.preventDefault();
                    back();
                }
            }}
        >
            <CarePanel
                state={state}
                panel={panel}
                introduce={introduce}
                close={() => dialog.current?.close()}
                open={choose}
                back={back}
            />
            {!panel && state.onFoot && !state.adventure && <DrawTogether close={() => dialog.current?.close()} />}
        </dialog>
    );
}
