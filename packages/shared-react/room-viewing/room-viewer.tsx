import {
    useEffect,
    useState,
    useSyncExternalStore,
    type ReactNode
} from 'react';

import { watchRoomViewing, type RallarRoomViewer } from '@shared-web/browser/rooms/viewing/rallar-room-viewer.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

import { toRoomViewingId } from './room-viewing-link.ts';

interface RoomViewerProps<View> {
    /** Checks what a player's page sent, perhaps an older or newer build. Throws for what it refuses. */
    readonly decodeView: (view: ApiJsonObject) => View;
    readonly renderView: (view: View) => ReactNode;
}

interface WatchedRoomProps<View> extends RoomViewerProps<View> {
    readonly viewingId: string;
}

const UNSHOWN: Readonly<Record<Exclude<RallarRoomViewer.State['status'], 'live'>, string>> = {
    connecting: 'Connecting…',
    paused: 'There is nothing to show right now. This page goes on by itself when there is.',
    ended: 'There is nothing to watch at this link. The players stopped it, or the link is wrong.'
};

/** Shows a room to somebody outside it, by the viewing id after `#` in the page's address. Needs no account and no room. */
export function RoomViewer<View>({ decodeView, renderView }: RoomViewerProps<View>) {
    const viewingId = useSyncExternalStore(subscribeToHash, () => toRoomViewingId(location.href));
    return viewingId === undefined
        ? <p role="alert">This link is not complete. Ask for it again.</p>
        : <WatchedRoom key={viewingId} viewingId={viewingId} decodeView={decodeView} renderView={renderView} />;
}

function WatchedRoom<View>({ viewingId, decodeView, renderView }: WatchedRoomProps<View>) {
    const [state, setState] = useState<RallarRoomViewer.State>({ status: 'connecting', view: null });
    useEffect(() => watchRoomViewing(viewingId, setState), [viewingId]);
    if (state.status !== 'live') {
        return <p role="status">{UNSHOWN[state.status]}</p>;
    }
    const decoded = toDecodedView(state.view, decodeView);
    return decoded
        ? renderView(decoded.view)
        : <p role="status">There is nothing to show. This page cannot read what the players’ page sent. Reload it.</p>;
}

function toDecodedView<View>(
    view: ApiJsonObject,
    decodeView: RoomViewerProps<View>['decodeView']
): { readonly view: View; } | null {
    try {
        return { view: decodeView(view) };
    }
    catch {
        return null;
    }
}

function subscribeToHash(changed: () => void): () => void {
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
}
