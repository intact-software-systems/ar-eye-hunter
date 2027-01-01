import '@shared-web/browser/app-install/save-app-offer.css';
import { startSaveAppOffer } from '@shared-web/browser/app-install/start-save-app-offer.ts';

import { readBoardPage } from './board/board-page.ts';
import type { BoardPage } from './board/board-page.ts';
import { DropworksBoard } from './board/dropworks-board.ts';
import { initWorkshopEntry } from './multiplayer/init-workshop-entry.ts';
import { DrawingScene } from './scene/drawing-scene.ts';

/** The page's composition root: the scene, then the board that draws on it, then the room panel that can share it. */
function startDropworks(): void {
    const page = readBoardPage(document);
    const scene = createScene(page);
    if (scene === undefined) {
        page.status.textContent =
            'This device could not start WebGL. Enable hardware acceleration or try another browser.';
        return;
    }
    const lifetime = new AbortController();
    const board = new DropworksBoard({ page, scene, signal: lifetime.signal });
    initWorkshopEntry({ board, signal: lifetime.signal });
    const dispose = (): void => {
        lifetime.abort();
        board.close();
    };
    window.addEventListener('pagehide', (event) => {
        if (!event.persisted) {
            dispose();
        }
    }, { signal: lifetime.signal });
    import.meta.hot?.dispose(dispose);
}

function createScene(page: BoardPage): DrawingScene | undefined {
    try {
        return new DrawingScene(page.scene);
    }
    catch {
        return undefined;
    }
}

startSaveAppOffer();
startDropworks();
