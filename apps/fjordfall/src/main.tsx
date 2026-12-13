import {
    Box,
    Boxes,
    ChevronDown,
    Download,
    Mountain,
    Pencil,
    Play,
    Redo2,
    Undo2,
    Upload,
    X
} from 'lucide-react';
import {
    useEffect,
    useRef,
    useState,
    useSyncExternalStore
} from 'react';
import { createRoot } from 'react-dom/client';
import { FieldGuide, useChallenge } from './drawing/field-guide.tsx';
import { HomeScreen } from './home/home-screen.tsx';
import { qualities } from './scene/graphics-quality.ts';

import { SoundBank } from './controls/sound-bank.ts';
import { DrawingTools } from './drawing/drawing-tools.tsx';
import { RevisionPreview } from './drawing/revision-preview.tsx';
import { LibraryPanel } from './library/library-panel.tsx';
import { HostControls } from './multiplayer/host-controls.tsx';
import { Together } from './multiplayer/together.tsx';
import { Stage } from './scene/stage.tsx';
import { createLocalLibrary } from './world/create-local-library.ts';
import type { FjordWorld } from './world/fjord-world.ts';
import { Inspector } from './world/inspector.tsx';
import { Studio } from './world/studio.ts';
import './studio.css';

function download(world: FjordWorld) {
    downloadJson(world.name + '.fjordfall.json', JSON.stringify(world));
}

function downloadJson(filename: string, json: string) {
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function LibraryMenu(
    { studio, menu, home }: { home: () => void; studio: Studio; menu: React.RefObject<HTMLDialogElement | null>; }
) {
    const { world, worlds, status } = studio.snapshot();
    const room = studio.room;
    const locked = status !== 'Saved';
    return (
        <>
            <button aria-label="Worlds" className="brand" onClick={() => menu.current?.showModal()}>
                <Mountain />
                <span>{world.name}</span>
                <ChevronDown />
            </button>
            <dialog ref={menu} aria-label={room ? 'Shared world' : 'Local worlds'}>
                <div className="row">
                    {!room && <button onClick={home}>Home</button>}
                    <h2>{room ? 'Shared world' : 'Local worlds'}</h2>
                    <button aria-label="Close" onClick={() => menu.current?.close()}>
                        <X />
                    </button>
                </div>
                <label>
                    Graphics quality
                    <select
                        value={studio.graphics.choice}
                        onChange={(event) => {
                            const choice = qualities.find((value) => value === event.target.value);
                            if (choice) {
                                studio.quality(choice);
                            }
                        }}
                    >
                        {qualities.map((value) => <option key={value}>{value}</option>)}
                    </select>
                </label>
                {room
                    ? (
                        <>
                            <p>
                                {room.offline ? 'Connection lost. ' : ''}Export before leaving to keep the shared copy.
                                Leaving restores your solo world.
                            </p>
                            <label>
                                Room code<input readOnly value={room.code} onFocus={(e) => e.target.select()} />
                            </label>
                            {room.host && <HostControls room={room} />}
                            <button disabled={room.edits.saving} onClick={() => download(room.head.world)}>
                                <Download />Export
                            </button>
                            <button
                                onClick={() => {
                                    menu.current?.close();
                                    void studio.leave();
                                }}
                            >
                                Leave room
                            </button>
                        </>
                    )
                    : (
                        <>
                            <LibraryPanel studio={studio} close={() => menu.current?.close()}>
                                <Together studio={studio} />
                            </LibraryPanel>
                            <p>
                                Saved in this browser, visible to anyone using this profile. Export to back up or play
                                elsewhere.
                            </p>
                            <WorldFiles studio={studio} close={() => menu.current?.close()} />
                            <button
                                disabled={locked}
                                onClick={() => {
                                    menu.current?.close();
                                    void studio.files.newWorld();
                                }}
                            >
                                New world
                            </button>
                            {studio.files.recovery.length > 0 && (
                                <p>These saves could not open. The originals are still on this device.</p>
                            )}
                            {studio.files.recovery.map((json, index) => (
                                <button
                                    key={index}
                                    onClick={() => downloadJson('recovery-' + (index + 1) + '.fjordfall.json', json)}
                                >
                                    <Download />Download recovery copy {index + 1}
                                </button>
                            ))}
                            {worlds.map((slot, index) => (
                                <button
                                    key={slot.id}
                                    disabled={locked || slot.id === world.id}
                                    onClick={() => {
                                        menu.current?.close();
                                        void studio.files.switchWorld(slot.id);
                                    }}
                                >
                                    {slot.name} · {slot.objects.length} objects · {index + 1}
                                </button>
                            ))}
                        </>
                    )}
            </dialog>
        </>
    );
}
function Header(
    { studio, audio, challengeState, home }: {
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
            <LibraryMenu home={home} studio={studio} menu={menu} />
            <div className="row history">
                <button disabled={!studio.canUndo || !!pending} aria-label="Undo" onClick={() => studio.history(false)}>
                    <Undo2 />
                </button>
                <button disabled={!studio.canRedo || !!pending} aria-label="Redo" onClick={() => studio.history(true)}>
                    <Redo2 />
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
            </nav>
            {room
                ? (
                    <button className="save" onClick={() => menu.current?.showModal()}>
                        {room.offline ? 'Offline' : (room.host ? 'Host' : 'Guest') + ' · ' + room.head.revision}
                    </button>
                )
                : (
                    <button className="save" disabled={status !== 'Retry'} onClick={() => void studio.files.save()}>
                        {draftSaving && status === 'Saved' ? 'Saving' : status}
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
                {room && !room.host ? 'Host starts' : 'Enter world'}
            </button>
        </header>
    );
}
function App({ studio, audio }: { studio: Studio; audio: SoundBank; }) {
    const [home, setHome] = useState(() => location.hash !== '#studio');
    function navigate(showHome: boolean) {
        history.replaceState(null, '', location.pathname + location.search + (showHome ? '' : '#studio'));
        setHome(showHome);
    }
    const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
    const challengeState = useChallenge(view, !studio.room);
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
        <div className={'studio ' + (view.mode === 'Create' ? 'build workshop' : view.mode.toLowerCase())}>
            {view.mode !== 'Play' && (
                <Header home={() => navigate(true)} studio={studio} audio={audio} challengeState={challengeState} />
            )}
            {view.mode === 'Draw'
                ? <DrawingTools studio={studio} />
                : <Stage studio={studio} view={view} audio={audio} />}
            {(view.mode === 'Build' || view.mode === 'Create' || view.testing) && (
                <Inspector studio={studio} audio={audio} />
            )}
            <RevisionPreview studio={studio} />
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
const root = createRoot(document.getElementById('root')!);
root.render(<App studio={studio} audio={new SoundBank()} />);
if (import.meta.hot) {
    import.meta.hot.dispose(() => root.unmount());
}

function WorldFiles({ studio, close }: { studio: Studio; close: () => void; }) {
    const { world, status } = studio.snapshot();
    const upload = useRef<HTMLInputElement>(null);
    const locked = status !== 'Saved';
    return (
        <>
            <label>
                Name<input
                    defaultValue={world.name}
                    key={world.name}
                    maxLength={48}
                    onBlur={(event) => {
                        const name = event.target.value.trim();
                        if (name && name !== world.name) {
                            studio.commit({ ...world, name });
                        }
                    }}
                />
            </label>
            <div className="row">
                <button onClick={() => download(world)}>
                    <Download />Export
                </button>
                <button disabled={locked} onClick={() => upload.current?.click()}>
                    <Upload />Import
                </button>
            </div>
            <input
                ref={upload}
                aria-label="Import world"
                hidden
                type="file"
                accept=".json,application/json"
                onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) {
                        close();
                        void studio.files.import(file);
                    }
                    event.target.value = '';
                }}
            />
        </>
    );
}
