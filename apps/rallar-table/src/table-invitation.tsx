import { useMemo, useState } from 'react';
import { renderSVG } from 'uqr';

import { GameInvitation } from '@shared-react/temporary-game/game-invitations.tsx';
import { Try } from '@shared/resilience/Either.ts';

import type { Invitation, TableRoom } from './table-room.ts';
import './table-invitation.css';

export function TableInvitations({ table }: { readonly table: TableRoom; }) {
    const secret = table.temporary?.invitationSecret;
    if (secret) {
        return <GameInvitation roomRef={table.room.roomRef} kind="join" secret={secret} />;
    }
    return table.invitation
        ? <TableInvitation invitation={table.invitation} count={table.count} key={table.invitation.link} />
        : null;
}

function TableInvitation(
    { invitation, count = 2 }: { readonly invitation: Invitation; readonly count?: number; }
) {
    const [revealed, setRevealed] = useState(false);
    return (
        <>
            <h2>Share with {count === 2 ? 'one friend' : (count - 1) + ' friends'}</h2>
            <LocalLinkNotice link={invitation.link} />
            <div className="invitation">
                <InvitationQr link={invitation.link} />
                <div className="invitation-fields">
                    <p>Scan with a phone camera or share the link. Give your friend the join code separately.</p>
                    <label>
                        Table link<input
                            readOnly
                            onFocus={(event) => event.currentTarget.select()}
                            value={invitation.link}
                        />
                    </label>
                    <button type="button" aria-expanded={revealed} onClick={() => setRevealed(!revealed)}>
                        {revealed ? 'Hide code' : 'Reveal code'}
                    </button>
                    {revealed && (
                        <label>
                            Join code<input
                                readOnly
                                onFocus={(event) => event.currentTarget.select()}
                                value={invitation.code}
                            />
                        </label>
                    )}
                </div>
            </div>
        </>
    );
}

export function InvitationQr({ link }: { readonly link: string; }) {
    const [large, setLarge] = useState(false);
    const [failed, setFailed] = useState(false);
    const image = useMemo(() =>
        Try.compute(() => {
            const svg = renderSVG(link, { border: 4 });
            return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        }).right, [link]);
    if (!image || failed) {
        return <p role="status">QR unavailable. Share the table link instead.</p>;
    }

    return (
        <div className={large ? 'invitation-qr large' : 'invitation-qr'}>
            <img alt="Table invitation QR code" src={image} onError={() => setFailed(true)} />
            <button type="button" className="link" onClick={() => setLarge(!large)}>
                {large ? 'Reduce QR code' : 'Enlarge QR code'}
            </button>
        </div>
    );
}

export function GameNightShare(
    { link, label = 'Game Night link' }: { readonly link: string; readonly label?: string; }
) {
    const [status, setStatus] = useState<'copied' | 'manual'>();
    async function copy() {
        try {
            await navigator.clipboard.writeText(link);
            setStatus('copied');
        }
        catch {
            setStatus('manual');
        }
    }
    return (
        <>
            <h2>Invite friends</h2>
            <LocalLinkNotice link={link} />
            <div className="invitation">
                <InvitationQr link={link} />
                <div className="invitation-fields">
                    <p>Scan the code or send the private link to friends. Anyone with it can join.</p>
                    <button onClick={copy}>Copy link</button>
                    {status === 'copied' && <p role="status">Link copied.</p>}
                    {status === 'manual' && (
                        <label>
                            {label}
                            <input
                                readOnly
                                onFocus={(event) => event.currentTarget.select()}
                                value={link}
                            />
                        </label>
                    )}
                </div>
            </div>
        </>
    );
}

function LocalLinkNotice({ link }: { readonly link: string; }) {
    const { hostname } = new URL(link);
    const local = /^(?:127\.\d+\.\d+\.\d+|(?:.*\.)?localhost\.?|\[::1\])$/.test(hostname);

    return (
        <>
            {local && (
                <p className="invitation-local">
                    This link works only on this device. To invite a phone, open Rallar Table at a shared HTTPS address
                    on your Wi-Fi and create a new table there.
                </p>
            )}
        </>
    );
}
