import { SaveAppOffer } from '@shared-react/app-install/save-app-offer.tsx';

/** The offer to save Rallar Table as an app: in the library, before joining a Game Night and after a match. */
export function SaveTable() {
    return (
        <SaveAppOffer
            app="Rallar Table"
            without="your seats and recent games"
            note="Have an invitation? Open the saved app first. Choose <b>Scan QR code</b> to scan or paste your invitation before joining."
        />
    );
}
