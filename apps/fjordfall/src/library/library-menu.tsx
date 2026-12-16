import { ChevronDown, Download, Mountain, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';

import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import { HostControls, ReviewDrafts } from '../multiplayer/host-controls.tsx';
import { RoomVersions } from '../multiplayer/publication/room-versions.tsx';
import { Together } from '../multiplayer/together.tsx';
import { FavouriteNotice, useFavouriteWorlds, WorldStar } from '../terrain/favourites/world-star.tsx';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { downloadJson } from './download-json.ts';
import { LibraryPanel } from './library-panel.tsx';

function download(world: FjordWorld) {
    downloadJson(world.name + '.fjordfall.json', JSON.stringify(world));
}

export function LibraryMenu(
    { studio, menu, home }: { home: () => void; studio: Studio; menu: React.RefObject<HTMLDialogElement | null>; }
) {
    const [visible, setVisible] = useState(false);
    const [list, show] = useState<'All' | 'Favourites'>();
    const favourites = useRef<HTMLButtonElement>(null);
    const { world, worlds, status } = studio.snapshot();
    const room = studio.room;
    const copy = studio.roomCopyStatus;
    const locked = status !== 'Saved';
    return (
        <>
            <button aria-label="Worlds" className="brand" onClick={() => menu.current?.showModal()}>
                <Mountain />
                <span>{world.name}</span>
                <ChevronDown />
            </button>
            <dialog
                onToggle={(event) => setVisible(event.currentTarget.open)}
                onClose={(event) => {
                    if (event.target === event.currentTarget) {
                        show(undefined);
                    }
                }}
                ref={menu}
                aria-label={room ? 'Shared world' : 'Local worlds'}
            >
                <div className="row">
                    {!room && <button onClick={home}>Home</button>}
                    <h2>{room ? 'Shared world' : 'Local worlds'}</h2>
                    <button aria-label="Close" onClick={() => menu.current?.close()}>
                        <X />
                    </button>
                </div>
                {!room && !!worlds.length && (
                    <>
                        <button
                            aria-pressed={list === 'Favourites'}
                            ref={favourites}
                            onClick={() => show(list === 'Favourites' ? undefined : 'Favourites')}
                        >
                            Favourite worlds
                        </button>
                        <FavouriteNotice />
                        {list && (
                            <WorldList
                                studio={studio}
                                filter={list === 'Favourites'
                                    ? { button: favourites, showAll: () => show('All') }
                                    : undefined}
                                close={() => menu.current?.close()}
                            />
                        )}
                    </>
                )}
                <DeviceSettings studio={studio} compact />
                {room
                    ? (
                        <>
                            <p>
                                {room.offline ? 'Connection lost. ' : ''}Keep version {room.head.revision}{' '}
                                in Worlds on this device. Anyone using this browser profile can open it. Leaving
                                restores your solo world.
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
                            {studio.roomCopyNotice && (
                                <p role={copy === 'Retry' ? 'alert' : 'status'}>{studio.roomCopyNotice}</p>
                            )}
                            <button disabled={room.edits.saving} onClick={() => download(room.head.world)}>
                                <Download />Export
                            </button>
                            <button
                                disabled={copy === 'Saving'}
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
                            <LibraryPanel visible={visible} studio={studio} close={() => menu.current?.close()}>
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
                            {!list && (
                                <WorldList
                                    studio={studio}
                                    close={() => menu.current?.close()}
                                />
                            )}
                        </>
                    )}
            </dialog>
        </>
    );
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

interface WorldListProps {
    readonly studio: Studio;
    readonly filter?: { readonly button: React.RefObject<HTMLButtonElement | null>; readonly showAll: () => void; };
    readonly close: () => void;
}
function WorldList({ studio, filter, close }: WorldListProps) {
    const { world, worlds, status } = studio.snapshot();
    const { ids, busy } = useFavouriteWorlds();
    const empty = filter && !busy && !worlds.some((slot) => ids.has(slot.id));
    return (
        <>
            {worlds.map((slot, index) => {
                if (filter && !ids.has(slot.id)) {
                    return null;
                }
                const label = slot.name + ' · ' + slot.objects.length + ' objects · ' + (index + 1);
                return (
                    <div className="world-entry" key={slot.id}>
                        <button
                            disabled={status !== 'Saved' || slot.id === world.id}
                            onClick={() => {
                                close();
                                void studio.files.switchWorld(slot.id);
                            }}
                        >
                            {label}
                        </button>
                        <WorldStar id={slot.id} label={slot.name + ' · ' + (index + 1)} returnFocus={filter?.button} />
                    </div>
                );
            })}
            {empty && (
                <>
                    <p>No favourite worlds yet.</p>
                    <small>Tap the star next to a saved world to keep it here.</small>
                </>
            )}
            {filter && <button onClick={filter.showAll}>Show all saved worlds</button>}
        </>
    );
}
