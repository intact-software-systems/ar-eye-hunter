import {
    Box,
    Boxes,
    Pencil,
    Play,
    Redo2,
    Undo2,
    X
} from 'lucide-react';
import {
    useEffect,
    useRef,
    useState,
    useSyncExternalStore
} from 'react';
import { createRoot } from 'react-dom/client';
import { DevicePreferences } from './controls/device-settings.tsx';
import { ReturnToPlay } from './controls/return-to-play.ts';
import { FieldGuide } from './drawing/field-guide.tsx';
import { useChallenge } from './drawing/use-challenge.ts';
import { HomeScreen } from './home/home-screen.tsx';
import { LibraryMenu } from './library/library-menu.tsx';
import { QuickMessages, RoomNote } from './multiplayer/quick-messages.tsx';

import { SoundBank } from './controls/sound-bank.ts';
import { DrawingTools } from './drawing/drawing-tools.tsx';
import { RevisionPreview } from './drawing/revision-preview.tsx';
import { Stage } from './scene/stage.tsx';
import { FavouriteWorlds } from './terrain/world-star.tsx';
import { createLocalLibrary } from './world/create-local-library.ts';
import { Inspector } from './world/inspector.tsx';
import { Studio } from './world/studio.ts';
import './studio.css';

function Header(
    { studio, audio, challengeState, home, resume }: {
        resume: boolean;
        home: () => void;
        studio: Studio;
        audio: SoundBank;
        challengeState: ReturnType<typeof useChallenge>;
    }
) {
    const menu = useRef<HTMLDialogElement>(null);
    const room = studio.room;
    const { mode, status, pending, draftSaving } = studio.snapshot();
    return (
        <header onSubmitCapture={() => audio.unlock()}>
            <div className="studio-bar">
                <LibraryMenu home={home} studio={studio} menu={menu} />
                <div className="row history">
                    <button
                        disabled={!studio.canUndo || !!pending}
                        aria-label="Undo"
                        onClick={() => studio.history(false)}
                    >
                        <Undo2 />
                    </button>
                    <button
                        disabled={!studio.canRedo || !!pending}
                        aria-label="Redo"
                        onClick={() => studio.history(true)}
                    >
                        <Redo2 />
                    </button>
                </div>

                {room
                    ? (
                        <button className="save" onClick={() => menu.current?.showModal()}>
                            {room.offline ? 'Offline' : room.edits.waitingForOwner
                                ? 'Awaiting owner'
                                : room.reviews.pending.length
                                ? 'Review ' + room.reviews.pending.length
                                : (room.host ? 'Host' : 'Guest') + ' · ' + room.head.revision}
                        </button>
                    )
                    : (
                        <button className="save" disabled={status !== 'Retry'} onClick={() => void studio.files.save()}>
                            {(draftSaving || studio.savingPlacement) && status === 'Saved' ? 'Saving' : status}
                        </button>
                    )}
                <button
                    className="primary"
                    disabled={!!pending || room && (!room.host || room.offline || room.edits.saving)}
                    onClick={() => {
                        audio.unlock();
                        studio.mode('Play');
                    }}
                >
                    <Play fill="currentColor" />
                    {room && !room.host ? 'Host starts' : resume ? 'Resume play' : 'Enter world'}
                </button>
            </div>
            <nav>
                <button aria-pressed={mode === 'Draw'} onClick={() => studio.mode('Draw')}>
                    <Pencil />Draw
                </button>
                <button aria-pressed={mode === 'Create'} onClick={() => studio.mode('Create')}>
                    <Boxes />Create
                </button>
                <button aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                    <Box />Build
                </button>
                <FieldGuide studio={studio} challengeState={challengeState} />
                {room && !room.offline && <QuickMessages room={room} drawing={mode === 'Draw'} />}
            </nav>
        </header>
    );
}
function App({ studio, audio }: { studio: Studio; audio: SoundBank; }) {
    const [returnToPlay] = useState(() => new ReturnToPlay());
    const [home, setHome] = useState(() => location.hash !== '#studio');
    function navigate(showHome: boolean) {
        returnToPlay.clear();
        history.replaceState(null, '', location.pathname + location.search + (showHome ? '' : '#studio'));
        setHome(showHome);
    }
    const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
    const previous = useRef(view.mode);
    useEffect(() => {
        const from = previous.current;
        previous.current = view.mode;
        if (!home && !view.busy && from !== view.mode && from !== 'Play' && view.mode !== 'Play') {
            audio.cue(view.mode);
        }
    }, [view.mode, home, view.busy, audio]);
    useEffect(() => {
        if (view.busy || studio.room || (view.mode === 'Draw' && !returnToPlay.buildSpot(view.world))) {
            returnToPlay.clear();
        }
    }, [returnToPlay, view.busy, studio.room, view.mode, view.world]);
    const challengeState = useChallenge(view, studio.room);
    useEffect(() => {
        void studio.files.start();
        return () => {
            audio.dispose();
            void studio.dispose();
        };
    }, [studio, audio]);
    if (view.busy) {
        return <div className="loading">Opening Fjordfall…</div>;
    }
    if (home && !studio.room) {
        return <HomeScreen studio={studio} audio={audio} enter={() => navigate(false)} />;
    }
    return (
        <div
            onClickCapture={() => {
                if (view.mode !== 'Play') {
                    audio.unlock();
                }
            }}
            className={'studio ' + (view.mode === 'Create' ? 'build workshop' : view.mode.toLowerCase())}
        >
            {view.mode !== 'Play' && (
                <Header
                    resume={!studio.room &&
                        (view.mode === 'Draw'
                            ? !!returnToPlay.buildSpot(view.world)
                            : returnToPlay.available(view.world))}
                    home={() => navigate(true)}
                    studio={studio}
                    audio={audio}
                    challengeState={challengeState}
                />
            )}
            {view.mode === 'Draw'
                ? <DrawingTools studio={studio} />
                : <Stage returnToPlay={returnToPlay} studio={studio} view={view} audio={audio} />}
            {(view.mode === 'Build' || view.mode === 'Create' || view.testing) && (
                <Inspector
                    key={view.pending ? 'placing' : 'editing'}
                    studio={studio}
                    audio={audio}
                    buildSpot={returnToPlay.buildSpot(view.world)}
                />
            )}
            <RevisionPreview studio={studio} />
            {studio.room && view.mode !== 'Play' && <RoomNote room={studio.room} drawing={view.mode === 'Draw'} />}
            {view.draftNotice && <div role="status" className="draft-warning">{view.draftNotice}</div>}
            {view.notice && (
                <button role="alert" className="notice" onClick={() => studio.message('')}>
                    {view.notice}
                    <X />
                </button>
            )}
        </div>
    );
}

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

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./offline.js', { scope: './', updateViaCache: 'none' }).catch(() => {
        console.warn('Fjordfall could not prepare offline play. Reopen while connected to try again.');
    });
}
