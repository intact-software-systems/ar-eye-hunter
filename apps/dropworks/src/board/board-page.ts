/** The page elements the board, its controls and the room panel use. */
export interface BoardPage {
    readonly board: HTMLElement;
    readonly playArea: HTMLElement;
    readonly scene: HTMLCanvasElement;
    readonly drawing: HTMLCanvasElement;
    readonly palette: HTMLElement;
    readonly fullScreen: HTMLButtonElement;
    readonly showTools: HTMLButtonElement;
    readonly title: HTMLElement;
    readonly objective: HTMLElement;
    readonly challenge: HTMLSelectElement;
    readonly shuffleRelay: HTMLButtonElement;
    readonly difficulty: HTMLSelectElement;
    readonly previousBoard: HTMLButtonElement;
    readonly nextBoard: HTMLButtonElement;
    readonly comicBeat: HTMLElement;
    readonly surprise: HTMLButtonElement;
    readonly hint: HTMLButtonElement;
    readonly hintText: HTMLElement;
    readonly edition: HTMLSelectElement;
    readonly phase: HTMLElement;
    readonly outcome: HTMLElement;
    readonly status: HTMLElement;
    readonly count: HTMLElement;
    readonly undo: HTMLButtonElement;
    readonly drop: HTMLButtonElement;
    readonly workshopEntry: HTMLDialogElement;
    readonly entryHeading: HTMLElement;
    readonly entryNote: HTMLElement;
    readonly openWorkshop: HTMLButtonElement;
    readonly cancelEntry: HTMLButtonElement;
    readonly invitePanel: HTMLElement;
    readonly multiplayer: HTMLButtonElement;
    readonly roomStatus: HTMLElement;
    readonly wifiWorkshop: HTMLAnchorElement;
    readonly sharing: HTMLElement;
    readonly invite: HTMLInputElement;
    readonly inviteQr: HTMLImageElement;
    readonly scanInvite: HTMLElement;
    readonly copyInvite: HTMLButtonElement;
    readonly leaveRoom: HTMLButtonElement;
}

/** Reads every board element from the page; a missing or mistyped one is a broken page. */
export function readBoardPage(root: ParentNode): BoardPage {
    return {
        board: requireElement(root, '#board', HTMLElement),
        playArea: requireElement(root, '#play-area', HTMLElement),
        scene: requireElement(root, '#scene', HTMLCanvasElement),
        drawing: requireElement(root, '#drawing', HTMLCanvasElement),
        palette: requireElement(root, '.brushes', HTMLElement),
        fullScreen: requireElement(root, '#full-screen', HTMLButtonElement),
        showTools: requireElement(root, '#show-tools', HTMLButtonElement),
        title: requireElement(root, 'h1', HTMLElement),
        objective: requireElement(root, '.heading p', HTMLElement),
        challenge: requireElement(root, '#challenge', HTMLSelectElement),
        shuffleRelay: requireElement(root, '#shuffle-relay', HTMLButtonElement),
        difficulty: requireElement(root, '#difficulty', HTMLSelectElement),
        previousBoard: requireElement(root, '#previous-board', HTMLButtonElement),
        nextBoard: requireElement(root, '#next-board', HTMLButtonElement),
        comicBeat: requireElement(root, '#comic-beat', HTMLElement),
        surprise: requireElement(root, '#surprise', HTMLButtonElement),
        hint: requireElement(root, '#hint', HTMLButtonElement),
        hintText: requireElement(root, '#hint-text', HTMLElement),
        edition: requireElement(root, '#edition', HTMLSelectElement),
        phase: requireElement(root, '#phase', HTMLElement),
        outcome: requireElement(root, '#outcome', HTMLElement),
        status: requireElement(root, '#status', HTMLElement),
        count: requireElement(root, '#count', HTMLElement),
        undo: requireElement(root, '#undo', HTMLButtonElement),
        drop: requireElement(root, '#drop', HTMLButtonElement),
        workshopEntry: requireElement(root, '#workshop-entry', HTMLDialogElement),
        entryHeading: requireElement(root, '#entry-heading', HTMLElement),
        entryNote: requireElement(root, '#entry-note', HTMLElement),
        openWorkshop: requireElement(root, '#open-workshop', HTMLButtonElement),
        cancelEntry: requireElement(root, '#cancel-entry', HTMLButtonElement),
        invitePanel: requireElement(root, '#invite-panel', HTMLElement),
        multiplayer: requireElement(root, '#multiplayer', HTMLButtonElement),
        roomStatus: requireElement(root, '#room-status', HTMLElement),
        wifiWorkshop: requireElement(root, '#wifi-workshop', HTMLAnchorElement),
        sharing: requireElement(root, '#sharing', HTMLElement),
        invite: requireElement(root, '#invite', HTMLInputElement),
        inviteQr: requireElement(root, '#invite-qr', HTMLImageElement),
        scanInvite: requireElement(root, '#scan-invite', HTMLElement),
        copyInvite: requireElement(root, '#copy-invite', HTMLButtonElement),
        leaveRoom: requireElement(root, '#leave-room', HTMLButtonElement)
    };
}

function requireElement<T extends Element>(
    root: ParentNode,
    selector: string,
    type: abstract new(...args: never[]) => T
): T {
    const element = root.querySelector(selector);
    if (!(element instanceof type)) {
        throw new Error('The Dropworks page has no ' + selector + ' element.');
    }
    return element;
}
