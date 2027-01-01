import {
    Activity,
    useEffect,
    useRef,
    useState,
    useSyncExternalStore
} from 'react';
import { createRoot } from 'react-dom/client';

import '@shared-web/browser/app-install/save-app-offer.css';
import { startSaveAppOffer } from '@shared-web/browser/app-install/start-save-app-offer.ts';
import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';

import { StudioHeader } from './controls/actions/studio-header.tsx';
import { StudioNotice } from './controls/actions/studio-notice.tsx';
import { ReturnToPlay } from './controls/return-to-play.ts';
import { DevicePreferences } from './controls/settings/device-settings.tsx';
import { SoundBank } from './controls/sound-bank.ts';
import { DrawingTools } from './drawing/drawing-tools.tsx';
import { ChallengeGuide, resolveChallengeGoal } from './drawing/guide/challenge-hints.tsx';
import { useChallenge } from './drawing/guide/use-challenge.ts';
import { RevisionPreview } from './drawing/revision/revision-preview.tsx';
import { HomeScreen } from './home/home-screen.tsx';
import { RoomNote } from './multiplayer/quick-messages.tsx';
import { Stage } from './scene/stage.tsx';
import { FavouriteWorlds } from './terrain/favourites/world-star.tsx';
import { ResidentPreferences } from './terrain/resident-choice.tsx';
import { residentFor } from './terrain/residents.ts';
import { Inspector } from './world/build/inspector.tsx';
import { MachineSelection } from './world/build/machine-connections.tsx';
import { createLocalLibrary } from './world/create-local-library.ts';
import { Studio } from './world/studio.ts';
import './studio.css';

function useHomeNavigation(studio: Studio, view: ReturnType<Studio['snapshot']>) {
    const [returnToPlay] = useState(() => new ReturnToPlay());
    const [home, setHome] = useState(() => location.hash !== '#studio');
    const previousTray = useRef<Studio.WorkshopTray>(undefined);
    function navigate(action: ReturnToPlay.HomeAction) {
        const showHome = action === 'Home';
        // Open discards the previous workshop, but My library can request a new tray before entering.
        if (action === 'Open' && studio.workshopTray === previousTray.current) {
            studio.workshopTray = undefined;
        }
        previousTray.current = showHome ? studio.workshopTray : undefined;
        returnToPlay.navigateHome(studio.snapshot().world, action);
        // Reuse the editor's Back entry across Home and Continue instead of stacking one per visit.
        const state = history.state?.creation ? history.state : null;
        history.replaceState(state, '', location.pathname + location.search + (showHome ? '' : '#studio'));
        setHome(showHome);
    }
    useEffect(() => {
        if (!home) {
            return;
        }
        // Back can uncover the editor entry underneath Home. Reload must still open Home.
        function restoreHomeUrl() {
            if (location.hash === '#studio') {
                history.replaceState(history.state, '', location.pathname + location.search);
            }
        }
        window.addEventListener('popstate', restoreHomeUrl);
        return () => window.removeEventListener('popstate', restoreHomeUrl);
    }, [home]);
    useEffect(() => {
        if (view.mode !== 'Create' || view.busy || view.testing || studio.room) {
            studio.workshopTray = undefined;
        }
    }, [studio, view.mode, view.busy, view.testing, studio.room]);
    useEffect(() => {
        // Draw from Play parks the previous paper while busy. Check the remembered world when Draw opens.
        if (
            (view.busy && view.mode !== 'Play') || studio.room ||
            (view.mode === 'Draw' && !returnToPlay.buildSpot(view.world))
        ) {
            returnToPlay.clear();
        }
    }, [returnToPlay, view.busy, studio.room, view.mode, view.world]);
    return { home, navigate, returnToPlay };
}

function App({ studio, audio }: { studio: Studio; audio: SoundBank; }) {
    const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
    const { home, navigate, returnToPlay } = useHomeNavigation(studio, view);
    const previous = useRef(view.mode);
    useEffect(() => {
        const from = previous.current;
        previous.current = view.mode;
        if (!home && !view.busy && from !== view.mode && from !== 'Play' && view.mode !== 'Play') {
            audio.cue(view.mode);
        }
    }, [view.mode, home, view.busy, audio]);
    const challengeState = useChallenge(view, studio.room);
    useEffect(() => {
        void studio.companion.start();
        void studio.files.start();
        return () => {
            audio.dispose();
            void studio.dispose();
        };
    }, [studio, audio]);

    const playingWorld = !home && !view.busy && !studio.room && view.mode === 'Play' && !view.testing &&
            !view.world.game && !challengeState.challenge && !challengeState.adventure &&
            residentFor(view.world.terrain)
        ? view.world.id
        : undefined;
    const showHome = home && !studio.room && !view.busy;
    return (
        <ResidentPreferences playingWorld={playingWorld}>
            {view.busy && <div className="loading">Opening Fjordfall…</div>}
            {showHome && (
                <Activity mode={view.testing ? 'hidden' : 'visible'}>
                    <HomeScreen
                        studio={studio}
                        audio={audio}
                        enter={() => navigate('Open')}
                        resume={() => navigate('Continue')}
                        resumeCue={returnToPlay.resumeCue(view.world)}
                    />
                </Activity>
            )}
            {!view.busy && (!showHome || view.testing) && (
                <MachineSelection studio={studio} view={view}>
                    <Workspace
                        studio={studio}
                        audio={audio}
                        view={view}
                        returnToPlay={returnToPlay}
                        challengeState={challengeState}
                        home={() => navigate('Home')}
                    />
                </MachineSelection>
            )}
        </ResidentPreferences>
    );
}

interface WorkspaceProps {
    readonly studio: Studio;
    readonly audio: SoundBank;
    readonly view: ReturnType<Studio['snapshot']>;
    readonly returnToPlay: ReturnToPlay;
    readonly challengeState: ReturnType<typeof useChallenge>;
    readonly home: () => void;
}

function Workspace({ studio, audio, view, returnToPlay, challengeState, home }: WorkspaceProps) {
    const resume = !studio.room && (view.mode === 'Draw'
        ? !!returnToPlay.buildSpot(view.world)
        : returnToPlay.available(view.world));
    return (
        <ChallengeGuide goal={resolveChallengeGoal(view, challengeState)}>
            <div
                onClickCapture={() => {
                    if (view.mode !== 'Play') {
                        audio.unlock();
                    }
                }}
                className={'studio ' + (view.mode === 'Create' ? 'build workshop' : view.mode.toLowerCase())}
            >
                {view.mode !== 'Play' && (
                    <StudioHeader
                        resume={resume}
                        home={home}
                        studio={studio}
                        audio={audio}
                        challengeState={challengeState}
                    />
                )}
                {view.mode === 'Draw'
                    ? <DrawingTools studio={studio} />
                    : <Stage home={home} returnToPlay={returnToPlay} studio={studio} view={view} audio={audio} />}
                {(view.mode === 'Build' || view.mode === 'Create' || view.testing) && (
                    <Inspector
                        headerPlaysSelection={!resume && !!studio.arrival}
                        key={view.world.id}
                        studio={studio}
                        audio={audio}
                        buildSpot={returnToPlay.buildSpot(view.world)}
                    />
                )}
                <RevisionPreview studio={studio} />
                {studio.room && view.mode !== 'Play' && <RoomNote room={studio.room} drawing={view.mode === 'Draw'} />}
                {view.draftNotice && (
                    <div
                        role="status"
                        className="draft-warning"
                        style={view.draftSaveFailed && view.mode === 'Create'
                            ? { top: '24%', bottom: 'auto' }
                            : undefined}
                    >
                        {view.draftNotice}
                        {view.draftSaveFailed && !view.testing && view.status === 'Saved' && (
                            <button
                                disabled={view.draftSaving}
                                onClick={() => studio.retryWorkspace()}
                            >
                                Retry draft save
                            </button>
                        )}
                    </div>
                )}
                <StudioNotice studio={studio} workshop={false} />
            </div>
        </ChallengeGuide>
    );
}

startSaveAppOffer();
takeAccountInvitationCode();
const library = createLocalLibrary();
const studio = new Studio({ library, nextId: () => crypto.randomUUID() });
const audio = new SoundBank();
audio.configure({ muted: true, cues: true });
const root = createRoot(document.getElementById('root')!);
root.render(
    <DevicePreferences audio={audio}>
        <FavouriteWorlds>
            <App studio={studio} audio={audio} />
        </FavouriteWorlds>
    </DevicePreferences>
);
if (import.meta.hot) {
    import.meta.hot.dispose(() => root.unmount());
}
