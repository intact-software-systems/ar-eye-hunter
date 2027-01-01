import { useState, type MouseEvent } from 'react';

import { JoinCode } from '../show/join-code.tsx';
import { toStageLink } from '../show/stage-link.ts';

/** A tab would hide the host's page. Where the browser allows no new window, the link opens its tab after all. */
function openInOwnWindow(event: MouseEvent<HTMLAnchorElement>): void {
    const screen = window.open(event.currentTarget.href, 'rallar-stage-screen', 'popup,width=960,height=540');
    if (screen) {
        event.preventDefault();
        screen.focus();
    }
}

interface ShowLinksProps {
    readonly roomId: string;
    readonly invitationSecret: string;
}

/** How people and the big screen get in. */
export function ShowLinks({ roomId, invitationSecret }: ShowLinksProps) {
    const joinLink = toStageLink(location.origin, { page: 'join', roomId, invitationSecret });
    const screenLink = toStageLink(location.origin, { page: 'screen', roomId, invitationSecret });
    return (
        <section className="card" aria-label="Who can follow">
            <a className="button" href={screenLink.href} target="_blank" rel="noopener" onClick={openInOwnWindow}>
                Open the big screen
            </a>
            <p className="hint">
                Open it before the guests join, and move its window to the big screen. Keep this page in sight: a
                browser stops a page that you can’t see.
            </p>
            <JoinCode joinLink={joinLink} />
            <label htmlFor="join-link">Link for guests</label>
            <input id="join-link" readOnly value={joinLink.href} onFocus={(event) => event.target.select()} />
            <CopyLink link={joinLink.href} />
        </section>
    );
}

interface CopyLinkProps {
    readonly link: string;
}

function CopyLink({ link }: CopyLinkProps) {
    const [copied, setCopied] = useState('');
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(link);
        }
        catch {
            document.querySelector<HTMLInputElement>('#join-link')?.select();
        }
    };
    return (
        <div className="actions">
            <button type="button" className="quiet" onClick={() => void copy()}>
                {copied === link ? 'Copied' : 'Copy the link'}
            </button>
        </div>
    );
}
