import { useState } from 'react';

import { JoinCode } from '../show/join-code.tsx';
import { toStageLink } from '../show/stage-link.ts';

interface ShowLinksProps {
    readonly roomId: string;
    readonly invitationSecret: string;
    readonly present: readonly string[];
}

/** How people get in, and who is there. */
export function ShowLinks({ roomId, invitationSecret, present }: ShowLinksProps) {
    const joinLink = toStageLink(location.origin, { page: 'join', roomId, invitationSecret });
    const screenLink = toStageLink(location.origin, { page: 'screen', roomId, invitationSecret });
    return (
        <section className="card" aria-label="Who can follow">
            <a className="button" href={screenLink.href} target="_blank" rel="noopener">Open the big screen</a>
            <p className="hint">Keep it in a window of its own. A browser stops a page that you can’t see.</p>
            <JoinCode joinLink={joinLink} />
            <label htmlFor="join-link">Link for guests</label>
            <input id="join-link" readOnly value={joinLink.href} onFocus={(event) => event.target.select()} />
            <CopyLink link={joinLink.href} />
            <h3>In the room</h3>
            {present.length === 0
                ? <p>Nobody yet</p>
                : <ul className="present">{present.map((name, index) => <li key={index}>{name}</li>)}</ul>}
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
