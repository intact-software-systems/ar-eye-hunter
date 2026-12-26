import { Either } from '@shared/resilience/Either.ts';

import { Camera, Images } from 'lucide-react';
import {
    useState,
    type MouseEvent,
    type RefObject
} from 'react';

import type { LibraryVersion } from '../../library/library-version.ts';
import { PanelStep, usePanelStep } from '../actions/panel-step.tsx';
import {
    deviceAlbum,
    type AlbumEdit,
    type Postcard
} from './device-album.ts';
import { Gallery } from './gallery.tsx';

import './photo-album.css';

export type AlbumAction =
    | { readonly preview: () => HTMLCanvasElement | null; }
    | AlbumEdit
    | 'open';

type PhotoAlbumProps = {
    readonly preview: RefObject<HTMLCanvasElement | null>;
    readonly disabled: boolean;
} | { readonly postcard: RefObject<(() => HTMLCanvasElement | null) | null>; };

export function PhotoAlbum(props: PhotoAlbumProps) {
    const album = useDeviceAlbum();
    const { busy, launch } = album;
    const compact = 'postcard' in props;
    const preview = () => compact ? props.postcard.current?.() ?? null : props.preview.current;
    return (
        <section className="photo-album" aria-label="My Fjordfall Album">
            <div className="row">
                <button
                    aria-label="Save to album"
                    disabled={busy || (!compact && props.disabled)}
                    onClick={(event) => launch(event, { preview })}
                >
                    {compact
                        ? (
                            <>
                                <Camera size={18} /> Save
                            </>
                        )
                        : 'Save to album'}
                </button>
                <button
                    aria-label="My Fjordfall Album"
                    disabled={busy}
                    aria-haspopup="dialog"
                    onClick={(event) => launch(event, 'open')}
                >
                    {compact
                        ? (
                            <>
                                <Images size={18} /> Album
                            </>
                        )
                        : 'My Fjordfall Album'}
                </button>
            </div>
            {!compact && <small>{privacy}</small>}
            <AlbumDialog album={album} showPrivacy={compact} />
        </section>
    );
}

const privacy = 'Only in this browser. Anyone using this profile can see the album. No uploads. Up to 8 postcards.';

export function LibraryPostcards({ play, versions }: Pick<AlbumDialogProps, 'play' | 'versions'>) {
    const album = useDeviceAlbum();
    return (
        <section className="photo-album">
            <button disabled={album.busy} onClick={(event) => album.launch(event, 'open')}>
                <Images /> Postcards
            </button>
            <AlbumDialog album={album} showPrivacy library versions={versions} play={play} />
        </section>
    );
}

interface AlbumDialogProps {
    readonly album: ReturnType<typeof useDeviceAlbum>;
    readonly showPrivacy: boolean;
    readonly library?: boolean;
    readonly versions?: readonly LibraryVersion[];
    readonly play?: () => void;
}

function AlbumDialog({ album, showPrivacy, library, play, versions }: AlbumDialogProps) {
    const { cards, busy, message, close, update, dismiss } = album;
    if (!album.origin || (!cards && !message)) {
        return null;
    }
    return (
        <PanelStep
            origin={album.origin}
            label="My Fjordfall Album"
            className="postcard-gallery"
            pending={busy}
            close={close}
        >
            <div className="row postcard-heading">
                <button disabled={busy} onClick={close}>
                    {library ? 'Back to library' : 'Back to editing'}
                </button>
                <strong>My Fjordfall Album</strong>
            </div>
            {message && <p role="status">{message}</p>}
            {showPrivacy && <small>{privacy}</small>}
            {cards && (cards.length
                ? (
                    <Gallery
                        versions={versions}
                        key={cards[0].id}
                        cards={cards}
                        busy={busy}
                        dismiss={dismiss}
                        update={update}
                    />
                )
                : (
                    <>
                        <p>No postcards yet.</p>
                        {library && <p>In Play, open the menu → Photo mode → Save to album.</p>}
                    </>
                ))}
            {play && cards && (
                <button
                    disabled={busy}
                    onClick={() => {
                        close();
                        play();
                    }}
                >
                    {cards.length ? 'Play current world' : 'Open Play'}
                </button>
            )}
        </PanelStep>
    );
}

function useDeviceAlbum() {
    const step = usePanelStep();
    function launch(event: MouseEvent<HTMLButtonElement>, action: AlbumAction) {
        step.open(event);
        void update(action);
    }
    const [cards, show] = useState<readonly Postcard[]>();
    const [busy, setBusy] = useState(false);
    const [message, report] = useState('');
    function dismiss() {
        report('');
    }
    function close() {
        step.close();
        show(undefined);
        dismiss();
    }
    async function update(action: AlbumAction) {
        setBusy(true);
        dismiss();
        try {
            const result = await openOrEditAlbum(action);
            if (result.right) {
                show(result.right);
                if (action !== 'open') {
                    report(
                        'action' in action
                            ? 'Story saved.'
                            : 'preview' in action
                            ? 'Postcard saved on this device.'
                            : 'Postcard deleted.'
                    );
                }
                return true;
            }
            else {
                report(result.left ?? '');
            }
        }
        catch {
            report('Cannot save this frame.');
        }
        finally {
            setBusy(false);
        }
        return false;
    }
    return { cards, busy, message, close, update, dismiss, launch, origin: step.origin };
}

async function openOrEditAlbum(action: AlbumAction) {
    if (action === 'open') {
        return deviceAlbum();
    }
    if ('remove' in action || 'action' in action) {
        return deviceAlbum(action);
    }
    const preview = action.preview();
    const png = preview ? await new Promise<Blob | null>((resolve) => preview.toBlob(resolve, 'image/png')) : null;
    return png ? deviceAlbum({ save: png }) : Either.ofLeft<string, readonly Postcard[]>('Cannot save this frame.');
}
