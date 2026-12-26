import {
    ChevronDown,
    Download,
    Mountain,
    X
} from 'lucide-react';
import {
    useRef,
    useState
} from 'react';

import { usePanelStep } from '../controls/actions/panel-step.tsx';
import { DeviceSettings } from '../controls/settings/device-settings.tsx';
import { HostControls, ReviewDrafts } from '../multiplayer/host-controls.tsx';
import { RoomVersions } from '../multiplayer/publication/room-versions.tsx';
import { RoomCopyActions } from '../multiplayer/room-copy-actions.tsx';
import { Together } from '../multiplayer/together.tsx';
import { Thumbnail } from '../rules/target-picker.tsx';
import {
    savedWorldLabel,
    savedWorldName,
    savedWorldTitle
} from '../terrain/favourites/world-favourites.ts';
import {
    FavouriteNotice,
    useFavouriteWorlds,
    WorldStar
} from '../terrain/favourites/world-star.tsx';
import { resolveSaveIdentity, useSaveRoster } from '../terrain/save-identity.ts';
import type { FjordWorld } from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';
import { LibraryPanel } from './collection/library-panel.tsx';
import { downloadJson } from './download-json.ts';
import { WorldFiles } from './world-files.tsx';

interface LibraryMenuProps {
    readonly home: () => void;
    readonly studio: Studio;
    readonly menu: React.RefObject<HTMLDialogElement | null>;
}

export function LibraryMenu({ studio, menu, home }: LibraryMenuProps) {
    const { world, worlds } = studio.snapshot();
    const { label, number } = savedWorldTitle(worlds, world);
    return (
        <>
            <button
                aria-label="Worlds"
                disabled={studio.savingPlacement}
                aria-description={label}
                title={label}
                className="brand"
                onClick={(event) => {
                    event.currentTarget.focus({ preventScroll: true });
                    menu.current?.showModal();
                }}
            >
                <Mountain />
                {number && <small className="save-number">{number}</small>}
                <span className="world-name">{world.name}</span>
                <span className="short-label">Worlds</span>
                <ChevronDown />
            </button>
            <WorldsDialog studio={studio} menu={menu} home={home} />
        </>
    );
}

function useWorldMenu({ studio, menu, home }: LibraryMenuProps) {
    const [visible, setVisible] = useState(false);
    const [filtered, filter] = useState(false);
    const settings = usePanelStep();
    const back = useRef<HTMLButtonElement>(null);
    const close = () => menu.current?.close();
    const room = studio.room;
    const { status } = studio.snapshot();
    const failed = status === 'Retry' || status === 'Conflict';
    const files = !room && <WorldFiles key="files" studio={studio} visible={visible} failed={failed} />;
    const title = room ? 'Shared world' : 'Local worlds';

    return {
        navigation: { setVisible, back, settings, filter, menu, title, close },
        worlds: { room, home, failed, files, visible, studio, filtered }
    };
}

function WorldsDialog(props: LibraryMenuProps) {
    const model = useWorldMenu(props);
    const {
        navigation: { setVisible, back, settings, filter, menu, title, close },
        worlds: { room, home, failed, files, visible, studio, filtered }
    } = model;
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
                    {failed && files}
                    {visible && (
                        <WorldList
                            studio={studio}
                            close={close}
                            settings={settings.open}
                            filtered={filtered}
                            filter={filter}
                        />
                    )}
                    {!failed && files}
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
    return (
        <>
            <label>
                Room code<input readOnly value={room.code} onFocus={(e) => e.target.select()} />
            </label>
            {room.host && <ReviewDrafts room={room} />}
            {room.host && <HostControls room={room} />}
            {room.host && !room.play && <RoomVersions room={room} />}
            <RoomCopyActions studio={studio} room={room} close={close} />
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
    const identity = resolveSaveIdentity(slot, useSaveRoster(studio));
    const title = (current ? 'Current world · ' : '') + savedWorldLabel(worlds, slot);
    return (
        <div className="world-entry">
            <button
                aria-label={title}
                aria-description={identity?.label}
                disabled={status !== 'Saved' || current}
                onClick={() => {
                    close();
                    void studio.files.switchWorld(slot.id);
                }}
            >
                {identity && <Thumbnail item={identity.item} fit />}
                <span>{identity && <small className="save-badge">{identity.label}</small>}{title}</span>
            </button>
            <WorldStar id={slot.id} label={savedWorldName(worlds, slot)} returnFocus={returnFocus} />
        </div>
    );
}
