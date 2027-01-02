import { useRef, useState } from 'react';

import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toRoomViewingLink, toViewerPage } from './room-viewing-link.ts';
import type { RoomViewingControls } from './use-room-viewing.ts';

interface RoomViewingPanelProps {
    readonly viewing: RoomViewingControls;
    /** One sentence of the app's own: what viewers will see, and what they will not. */
    readonly whatViewersSee: string;
    /** The app's page with `RoomViewer`, as an address or a path, without a query and without `#`. */
    readonly viewerPage: string;
}

const UNKNOWN_STATE: Readonly<Record<RoomViewingChange['action'], string>> = {
    agree: 'We do not know whether your agreement arrived.',
    withdraw: 'We do not know whether you took your agreement back. Press the button again.'
};

/** Where a player agrees that people outside the room may watch, sees how far that is, and stops it. */
export function RoomViewingPanel({ viewing, whatViewersSee, viewerPage }: RoomViewingPanelProps) {
    const { view, error } = viewing;
    const page = toViewerPage(viewerPage, location.href);
    return (
        <section className="panel stack" aria-label="Let people watch">
            <h3>Let people watch</h3>
            <p>{whatViewersSee}</p>
            {view
                ? <RoomViewingChoice viewing={viewing} view={view} page={page} />
                : !error && <p role="status">Checking who has agreed…</p>}
            {error && <p role="alert">{error}</p>}
        </section>
    );
}

interface RoomViewingChoiceProps extends Pick<RoomViewingPanelProps, 'viewing'> {
    readonly view: RoomViewing.Member;
    readonly page: URL;
}

function RoomViewingChoice({ viewing, view, page }: RoomViewingChoiceProps) {
    const { subjectId, isPlayer, underWay, unanswered, agree, withdraw } = viewing;
    const status = useRef<HTMLParagraphElement>(null);
    const isForThis = view.subjectId === subjectId;
    const isOpen = isForThis && view.open;
    const hasAgreed = isForThis && view.agreed;
    const needsChoice = isPlayer && !hasAgreed;
    const unknown = unanswered === 'agree' && hasAgreed ? null : unanswered;
    const link = isOpen && view.viewingId !== null
        ? toRoomViewingLink(page, view.viewingId)
        : undefined;
    /** The pressed button is disabled and then goes away, and the keyboard's place on the page would go with it. */
    function decide(change: () => void): void {
        change();
        status.current?.focus();
    }
    return (
        <>
            {needsChoice && <AgreementTerms />}
            {view.subjectId !== null && !isForThis && (
                <p>
                    The players agreed to show something else, not what this page shows now. This needs a new agreement
                    from every player. The old link stops working as soon as one of them agrees.
                </p>
            )}
            <p role="status" ref={status} tabIndex={-1}>
                Players who agreed: {isForThis ? view.agreedCount : 0} of {view.playerCount}. {unknown
                    ? UNKNOWN_STATE[unknown]
                    : `${toOwnState({ view, isForThis, isPlayer })} ${
                        isOpen ? 'Anyone with the link can watch now.' : 'Nobody outside can watch this now.'
                    }`}
            </p>
            {link && <RoomViewingLink key={link} link={link} />}
            {needsChoice && (
                <button type="button" disabled={underWay !== null} onClick={() => decide(agree)}>I agree</button>
            )}
            {(view.agreed || underWay || unknown) && (
                <button
                    type="button"
                    disabled={underWay === 'withdraw'}
                    onClick={() => decide(withdraw)}
                >
                    {isOpen ? 'Stop the viewing' : 'Take back my agreement'}
                </button>
            )}
        </>
    );
}

function AgreementTerms() {
    return (
        <ul>
            <li>Anyone who gets the link can watch without joining the room. The room is put on no public list.</li>
            <li>Watching starts when every player has agreed.</li>
            <li>Any player can stop it at once.</li>
            <li>
                Your agreement stays when you close this page or are away, until you take it back or leave the room.
            </li>
            <li>What somebody already saw or recorded cannot be taken back.</li>
        </ul>
    );
}

interface OwnState extends Pick<RoomViewingControls, 'isPlayer'> {
    readonly view: RoomViewing.Member;
    readonly isForThis: boolean;
}

function toOwnState({ view, isForThis, isPlayer }: OwnState): string {
    if (view.agreed) {
        return isForThis ? 'You agreed.' : 'Your agreement is for the other one.';
    }
    return isPlayer ? 'You have not agreed.' : 'Only players can agree.';
}

interface LinkResult {
    readonly role: 'status' | 'alert';
    readonly text: string;
}

function RoomViewingLink({ link }: { readonly link: string; }) {
    const [result, setResult] = useState<LinkResult>();
    async function copy(): Promise<void> {
        try {
            await navigator.clipboard.writeText(link);
            setResult({ role: 'status', text: 'Link copied.' });
        }
        catch {
            setResult({ role: 'alert', text: 'Could not copy the link. Select it above and copy it.' });
        }
    }
    async function share(): Promise<void> {
        try {
            await navigator.share({ url: link });
        }
        catch (error) {
            // The player closed the share sheet.
            if (toError(error).name !== 'AbortError') {
                setResult({ role: 'alert', text: 'Could not share the link. Copy it instead.' });
            }
        }
    }
    return (
        <>
            <label>
                Link for viewers
                <input readOnly value={link} onFocus={(event) => event.target.select()} />
            </label>
            <button type="button" onClick={() => void copy()}>Copy link</button>
            {'share' in navigator && <button type="button" onClick={() => void share()}>Share link</button>}
            {result && <p role={result.role}>{result.text}</p>}
        </>
    );
}
