import { Box, ChevronDown, Download, Mountain, Pencil, Play, Redo2, Undo2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';

import { SoundBank } from './controls/sound-bank.ts';
import { DrawingTools } from './drawing/drawing-tools.tsx';
import { Stage } from './scene/stage.tsx';
import type { FjordWorld } from './world/fjord-world.ts';
import { Inspector } from './world/inspector.tsx';
import { createLocalLibrary } from './world/create-local-library.ts';
import { Studio } from './world/studio.ts';
import './studio.css';

function download(world: FjordWorld) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(world)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = world.name + '.fjordfall.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function LibraryMenu({ studio }: { studio: Studio; }) {
    const { world, worlds, status } = studio.snapshot();
    const menu = useRef<HTMLDialogElement>(null);
    const locked = status !== 'Saved';
    return (
        <>
            <button aria-label="Worlds" className="brand" onClick={() => menu.current?.showModal()}>
                <Mountain />
                <span>{world.name}</span>
                <ChevronDown />
            </button>
            <dialog ref={menu} aria-label="Local worlds">
                <div className="row">
                    <h2>Local worlds</h2>
                    <button aria-label="Close" onClick={() => menu.current?.close()}>
                        <X />
                    </button>
                </div>
                <p>Saved in this browser, visible to anyone using this profile. Export to back up or play elsewhere.</p>
                <WorldFiles studio={studio} close={() => menu.current?.close()} />
                <button
                    disabled={locked}
                    onClick={() => {
                        menu.current?.close();
                        void studio.newWorld();
                    }}
                >
                    New world
                </button>
                {worlds.map((slot, index) => (
                    <button
                        key={slot.id}
                        disabled={locked || slot.id === world.id}
                        onClick={() => {
                            menu.current?.close();
                            void studio.switchWorld(slot.id);
                        }}
                    >
                        {slot.name} · {slot.objects.length} objects · {index + 1}
                    </button>
                ))}
            </dialog>
        </>
    );
}
function Header({ studio, audio }: { studio: Studio; audio: SoundBank; }) {
    const { mode, status, pending } = studio.snapshot();
    return (
        <header>
            <LibraryMenu studio={studio} />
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
                <button aria-pressed={mode === 'Build'} onClick={() => studio.mode('Build')}>
                    <Box />Build
                </button>
            </nav>
            <button className="save" disabled={status !== 'Retry'} onClick={() => void studio.save()}>{status}</button>
            <button
                className="primary"
                disabled={!!pending}
                onClick={() => {
                    audio.unlock();
                    studio.mode('Play');
                }}
            >
                <Play fill="currentColor" />Enter world
            </button>
        </header>
    );
}
function App({ studio, audio }: { studio: Studio; audio: SoundBank; }) {
    const view = useSyncExternalStore(studio.subscribe, studio.snapshot);
    useEffect(() => {
        void studio.start();
        return () => {
            audio.dispose();
            void studio.dispose();
        };
    }, [studio, audio]);
    if (view.busy) {
        return <div className="loading">Opening Fjordfall…</div>;
    }
    return (
        <div className={'studio ' + view.mode.toLowerCase()}>
            {view.mode !== 'Play' && <Header studio={studio} audio={audio} />}
            {view.mode === 'Draw'
                ? <DrawingTools studio={studio} />
                : <Stage studio={studio} view={view} audio={audio} />}
            {view.mode === 'Build' && <Inspector studio={studio} />}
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
                        void studio.import(file);
                    }
                    event.target.value = '';
                }}
            />
        </>
    );
}
