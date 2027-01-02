import { useRef, useState } from 'react';

import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { toRoomViewingLink, toViewerPage } from './room-viewing-link.ts';
import type { RoomViewingControls } from './use-room-viewing.ts';

export interface RoomViewingPanelProps {
    readonly viewing: RoomViewingControls;
    /** One sentence of the app's own: what viewers will see, and what they will not. */
    readonly whatViewersSee: string;
    /** The app's page with `RoomViewer`, as an address or a path, without a query and without `#`. */
    readonly viewerPage: string;
}

const UNSURE_STATE: Readonly<Record<RoomViewingChange['action'], string>> = {
    agree: 'We do not know whether your agreement arrived.',
    withdraw: 'We do not know whether you took your agreement back. Press the button again.'
};

/**
 * Where a player agrees that people outside the room may watch, sees how far that is, and stops it. It starts as one line,
 * which leaves the screen to the game and still says that others can watch.
 */
export function RoomViewingPanel({ viewing, whatViewersSee, viewerPage }: RoomViewingPanelProps) {
    const page = toViewerPage(viewerPage, location.href);
    const sign = toSign(viewing);
    return (
        <details className="panel stack room-viewing" aria-label="Let people watch">
            <summary>Let people watch{sign && ` · ${sign}`}</summary>
            <p>{whatViewersSee}</p>
            <RoomViewingChoice viewing={viewing} page={page} />
            {viewing.error && <p role="alert">{viewing.error}</p>}
        </details>
    );
}

/** What every player should know without opening the panel; null when there is nothing. */
function toSign({ view, subjectId, canWithdraw }: RoomViewingControls): string | null {
    if (view === null) {
        return canWithdraw ? 'Others may be watching' : null;
    }
    if (!isShownSubject(view, subjectId) || view.agreedCount === 0) {
        return null;
    }
    return view.open ? 'Others can watch now' : `${view.agreedCount} of ${view.playerCount} agreed`;
}

/** Whether the players agreed to what this page shows. A page that can show nothing speaks of whatever they agreed to. */
function isShownSubject(view: RoomViewing.Member, subjectId: string | null): boolean {
    return view.subjectId !== null && (subjectId === null || view.subjectId === subjectId);
}

interface RoomViewingChoiceProps extends Pick<RoomViewingPanelProps, 'viewing'> {
    readonly page: URL;
}

function RoomViewingChoice({ viewing, page }: RoomViewingChoiceProps) {
    const { view, subjectId, isPlayer, underWay, canWithdraw, agree, withdraw } = viewing;
    const status = useRef<HTMLParagraphElement>(null);
    const isForThis = view !== null && isShownSubject(view, subjectId);
    const isOpen = isForThis && view.open;
    const needsChoice = view !== null && isPlayer && subjectId !== null && !(isForThis && view.agreed);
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
            {view !== null && view.subjectId !== null && !isForThis && (
                <p>
                    The players agreed to show something else, not what this page shows now. This needs a new agreement
                    from every player. The old link stops working as soon as one of them agrees.
                </p>
            )}
            <p role="status" ref={status} tabIndex={-1}>
                {toStatus(viewing)}
            </p>
            {link && <RoomViewingLink key={link} link={link} />}
            {needsChoice && (
                <button type="button" disabled={underWay !== null} onClick={() => decide(agree)}>I agree</button>
            )}
            {canWithdraw && (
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
                Your agreement stays when you close this page or are away. It ends when you take it back, leave the room
                or change role, and when the players agree to something else.
            </li>
            <li>What somebody already saw or recorded cannot be taken back.</li>
        </ul>
    );
}

function toStatus({ view, error, subjectId, isPlayer, unanswered }: RoomViewingControls): string {
    if (view === null) {
        return unanswered
            ? UNSURE_STATE[unanswered]
            : error
            ? 'This page cannot see who has agreed.'
            : 'Checking who has agreed…';
    }
    const isForThis = isShownSubject(view, subjectId);
    const count = `Players who agreed: ${isForThis ? view.agreedCount : 0} of ${view.playerCount}.`;
    if (unanswered) {
        return `${count} ${UNSURE_STATE[unanswered]}`;
    }
    const openness = isForThis && view.open
        ? 'Anyone with the link can watch now.'
        : 'Nobody outside can watch this now.';
    return `${count} ${toOwnState(view, isForThis, isPlayer)} ${openness}`;
}

function toOwnState(view: RoomViewing.Member, isForThis: boolean, isPlayer: boolean): string {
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
