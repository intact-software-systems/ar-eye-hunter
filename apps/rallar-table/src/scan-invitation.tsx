import { useState, type SubmitEvent } from 'react';

import { QrScanner } from './qr-scanner.tsx';
import {
    readGameNightInvitation,
    readInvitation,
    readPairingSecret,
    readPartyInvitation,
    readPrivateTableLink
} from './read-invitation.ts';

interface ScanProps {
    readonly cancel: () => void;
    readonly open: (link: string) => void;
}

export function ScanInvitation({ cancel, open }: ScanProps) {
    const [pasting, setPasting] = useState(false);
    const [invalid, setInvalid] = useState(false);

    function onLink(link: string) {
        if (
            !readGameNightInvitation(link) && !readPartyInvitation(link) && !readPairingSecret(link) &&
            !readPrivateTableLink(link) && !readInvitation(link)
        ) {
            return false;
        }
        open(link);
        return true;
    }

    function submit(event: SubmitEvent<HTMLFormElement>) {
        event.preventDefault();
        const link = new FormData(event.currentTarget).get('invitation');
        if (typeof link !== 'string' || !onLink(link.trim())) {
            setInvalid(true);
        }
    }

    if (!pasting) {
        return <QrScanner cancel={cancel} paste={() => setPasting(true)} onLink={onLink} />;
    }
    return (
        <main className="page lobby">
            <h1>Paste invitation</h1>
            <form onSubmit={submit} onInput={() => setInvalid(false)}>
                <label>
                    Invitation link
                    <input autoFocus name="invitation" required autoComplete="off" inputMode="url" spellCheck={false} />
                </label>
                {invalid && <p role="alert">Invalid invitation. Paste the full link for this Rallar Table site.</p>}
                <button className="primary">Continue</button>
                <button type="button" onClick={cancel}>Cancel</button>
            </form>
        </main>
    );
}
