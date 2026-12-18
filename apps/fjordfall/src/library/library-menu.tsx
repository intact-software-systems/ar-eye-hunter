import {
    ChevronDown,
    Download,
    Mountain,
    Upload,
    X
} from 'lucide-react';
import { useRef, useState } from 'react';

import { usePanelStep } from '../controls/actions/panel-step.tsx';
import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import { HostControls, ReviewDrafts } from '../multiplayer/host-controls.tsx';
import { RoomVersions } from '../multiplayer/publication/room-versions.tsx';
import { Together } from '../multiplayer/together.tsx';
import { savedWorldLabel, savedWorldName } from '../terrain/favourites/world-favourites.ts';
import {
    FavouriteNotice,
    useFavouriteWorlds,
    WorldStar
} from '../terrain/favourites/world-star.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { downloadJson } from './download-json.ts';
import { LibraryPanel } from './library-panel.tsx';

interface LibraryMenuProps {
    readonly home: () => void;
    readonly studio: Studio;
    readonly menu: React.RefObject<HTMLDialogElement | null>;
}

export function LibraryMenu({ studio, menu, home }: LibraryMenuProps) {
    return (
        <>
            <button
                aria-label="Worlds"
                className="brand"
                onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    menu.current?.showModal();
                }}
            >
                <Mountain />
                <span>{studio.snapshot().world.name}</span>
                <ChevronDown />
            </button>
            <WorldsDialog studio={studio} menu={menu} home={home} />
        </>
    );
}

function WorldsDialog({ studio, menu, home }: LibraryMenuProps) {
    const [visible, setVisible] = useState(false);
    const [filtered, filter] = useState(false);
    const settings = usePanelStep();
    const back = useRef<HTMLButtonElement>(null);
    const close = () => menu.current?.close();
    const room = studio.room;
    const title = room ? 'Shared world' : 'Local worlds';

    return (
        <dialog
            data-steps
            onToggle={(event) => setVisible(event.currentTarget.open)}
            onCancel={(event) => {
                // Workspace layout owns Escape while the Settings view is hidden.
                if (event.target === event.currentTarget && back.current?.offsetParent) {
                    event.preventDefault();
                    settings.close();
                }
            }}
            onClose={(event) => {
                if (event.target === event.currentTarget) {
                    settings.close();
                    filter(false);
                }
            }}
            ref={menu}
            aria-label={settings.origin ? 'Settings' : title}
        >
            <div data-panel-root style={{ display: 'contents' }}>
                <div style={{ display: settings.origin ? 'none' : 'contents' }}>
                    <WorldsHeading close={close} title={title}>
                        {!room && <button onClick={home}>Home</button>}
                    </WorldsHeading>
                    <WorldList
                        studio={studio}
                        close={close}
                        settings={settings.open}
                        filtered={filtered}
                        filter={filter}
                    />
                    {room
                        ? <SharedWorld studio={studio} room={room} close={close} />
                        : <LocalWorlds studio={studio} visible={visible} close={close} />}
                </div>
                {settings.origin && (
                    <>
                        <WorldsHeading close={close} title="Settings">
                            <button ref={back} autoFocus onClick={settings.close}>Back</button>
                        </WorldsHeading>
                        <DeviceSettings studio={studio} />
                    </>
                )}
            </div>
        </dialog>
    );
}

interface WorldsHeadingProps {
    readonly title: string;
    readonly close: () => void;
    readonly children: React.ReactNode;
}

function WorldsHeading({ title, close, children }: WorldsHeadingProps) {
    return (
        <div className="row worlds-heading">
            {children}
            <h2>{title}</h2>
            <button aria-label="Close" onClick={close}>
                <X />
            </button>
        </div>
    );
}

interface WorldMenuProps {
    readonly studio: Studio;
    readonly close: () => void;
}
interface SharedWorldProps extends WorldMenuProps {
    readonly room: NonNullable<Studio['room']>;
}
function SharedWorld({ studio, room, close }: SharedWorldProps) {
    const copy = studio.roomCopyStatus;
    return (
        <>
            <p>
                {room.offline ? 'Connection lost. ' : ''}Keep version {room.head.revision}{' '}
                in Worlds on this device. Anyone using this browser profile can open it. Leaving restores your solo
                world.
            </p>
            <label>
                Room code<input readOnly value={room.code} onFocus={(e) => e.target.select()} />
            </label>
            {room.host && <ReviewDrafts room={room} />}
            {room.host && <HostControls room={room} />}
            {room.host && !room.play && <RoomVersions room={room} />}
            <button
                disabled={room.edits.saving || copy === 'Saving' || copy === 'Saved'}
                onClick={() => void studio.saveRoomCopy()}
            >
                {copy === 'Saved'
                    ? 'Saved locally'
                    : copy === 'Saving'
                    ? 'Saving copy…'
                    : 'Save local copy'}
            </button>
            {studio.roomCopyNotice && <p role={copy === 'Retry' ? 'alert' : 'status'}>{studio.roomCopyNotice}</p>}
            <button disabled={room.edits.saving} onClick={() => download(room.head.world)}>
                <Download />Export
            </button>
            <button
                disabled={copy === 'Saving'}
                onClick={() => {
                    close();
                    void studio.leave();
                }}
            >
                Leave room
            </button>
        </>
    );
}
interface LocalWorldsProps extends WorldMenuProps {
    readonly visible: boolean;
}
function LocalWorlds({ studio, visible, close }: LocalWorldsProps) {
    const locked = studio.snapshot().status !== 'Saved';
    return (
        <>
            <LibraryPanel visible={visible} studio={studio} close={close}>
                <Together studio={studio} />
            </LibraryPanel>
            <p>
                Saved in this browser, visible to anyone using this profile. Export to back up or play elsewhere.
            </p>
            <WorldFiles studio={studio} close={close} />
            <button
                disabled={locked}
                onClick={() => {
                    close();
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
        </>
    );
}

function WorldFiles({ studio, close }: WorldMenuProps) {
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

interface WorldListProps extends WorldMenuProps {
    readonly settings: React.MouseEventHandler<HTMLButtonElement>;
    readonly filtered: boolean;
    readonly filter: (filtered: boolean) => void;
}

function WorldList({ studio, close, settings, filtered, filter }: WorldListProps) {
    const favourites = useRef<HTMLButtonElement>(null);
    const { worlds } = studio.snapshot();
    const { ids, busy } = useFavouriteWorlds();
    if (studio.room) {
        return <button onClick={settings}>Settings</button>;
    }
    const saves = filtered ? worlds.filter((slot) => ids.has(slot.id)) : worlds;

    return (
        <>
            <div className="row worlds-actions">
                {!!worlds.length && (
                    <button aria-pressed={filtered} ref={favourites} onClick={() => filter(!filtered)}>
                        Favourite worlds
                    </button>
                )}
                <button onClick={settings}>Settings</button>
            </div>
            <FavouriteNotice />
            {saves.length > 0 && (
                <section className="worlds-saves" aria-label={filtered ? 'Favourite worlds' : 'Recent worlds'}>
                    {saves.map((slot) => (
                        <WorldEntry
                            key={slot.id}
                            slot={slot}
                            studio={studio}
                            close={close}
                            returnFocus={filtered ? favourites : undefined}
                        />
                    ))}
                </section>
            )}
            {filtered && !busy && !saves.length && (
                <>
                    <p>No favourite worlds yet.</p>
                    <small>Tap the star next to a saved world to keep it here.</small>
                </>
            )}
            {filtered && (
                <button
                    onClick={() => {
                        filter(false);
                        favourites.current?.focus();
                    }}
                >
                    Show all saved worlds
                </button>
            )}
        </>
    );
}

interface WorldEntryProps extends WorldMenuProps {
    readonly slot: FjordWorld;
    readonly returnFocus: React.RefObject<HTMLButtonElement | null> | undefined;
}

function WorldEntry({ slot, studio, close, returnFocus }: WorldEntryProps) {
    const { world, worlds, status } = studio.snapshot();
    const current = slot.id === world.id;
    return (
        <div className="world-entry">
            <button
                disabled={status !== 'Saved' || current}
                onClick={() => {
                    close();
                    void studio.files.switchWorld(slot.id);
                }}
            >
                {current && 'Current world · '}
                {savedWorldLabel(worlds, slot)}
            </button>
            <WorldStar id={slot.id} label={savedWorldName(worlds, slot)} returnFocus={returnFocus} />
        </div>
    );
}

function download(world: FjordWorld) {
    downloadJson(world.name + '.fjordfall.json', JSON.stringify(world));
}
