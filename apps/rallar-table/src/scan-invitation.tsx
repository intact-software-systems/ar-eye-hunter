import { QrScanner } from './qr-scanner.tsx';
import { readGameNightInvitation, readInvitation } from './read-invitation.ts';

interface ScanProps {
    readonly cancel: () => void;
    readonly open: (link: string) => void;
}

export function ScanInvitation({ cancel, open }: ScanProps) {
    function onLink(link: string) {
        if (!readGameNightInvitation(link) && !readInvitation(link)) {
            return false;
        }
        open(link);
        return true;
    }
    return <QrScanner cancel={cancel} paste={() => open('')} onLink={onLink} />;
}
