export interface SaveAppOfferProps {
    /** The game's name. */
    readonly app: string;
    /** What an app saved on iPhone, on iPad or from Safari on a Mac lacks, because it has a storage of its own. */
    readonly without: string;
    readonly note?: string;
}

declare module 'react' {
    namespace JSX {
        interface IntrinsicElements {
            'save-app-offer': SaveAppOfferProps;
        }
    }
}

/** The offer to save the game as an app. The page defines the element as it starts, with `startSaveAppOffer`. */
export function SaveAppOffer(props: SaveAppOfferProps) {
    return <save-app-offer {...props} />;
}
