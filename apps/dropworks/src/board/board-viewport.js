import { BOARD_SIZE } from '../drawing/ink.ts';

export function connectBoardViewport(playArea, canvas, listen) {
    const fullScreen = document.querySelector('#full-screen');
    const showTools = document.querySelector('#show-tools');
    const portrait = matchMedia('(orientation: portrait)');
    const touchFirst = matchMedia('(pointer: coarse)').matches;

    function setExpanded(expanded) {
        playArea.classList.toggle('expanded', expanded);
        playArea.classList.remove('tools-open');
        fullScreen.textContent = expanded ? 'Exit full screen' : 'Full screen';
        fullScreen.setAttribute('aria-pressed', String(expanded));
        showTools.hidden = !expanded;
        showTools.setAttribute('aria-expanded', 'false');
        for (const sibling of playArea.parentElement.children) {
            if (sibling !== playArea) {
                sibling.inert = expanded;
            }
        }
    }

    function exitExpanded() {
        setExpanded(false);
        if (document.fullscreenElement === playArea) {
            void document.exitFullscreen().catch(() => {});
        }
        fullScreen.focus({ preventScroll: true });
    }

    fullScreen.addEventListener('click', async () => {
        if (playArea.classList.contains('expanded')) {
            exitExpanded();
            return;
        }
        setExpanded(true);
        // The viewport layout also works when the embedding app declines native fullscreen.
        if (document.fullscreenEnabled) {
            try {
                await playArea.requestFullscreen();
                if (!playArea.classList.contains('expanded') && document.fullscreenElement === playArea) {
                    await document.exitFullscreen();
                }
            }
            catch {
                // Keep the expanded in-page board.
            }
        }
    }, listen);
    document.addEventListener('fullscreenchange', () => {
        // On phones rotation can release native fullscreen before the viewport resizes.
        // Keep the in-page board expanded until the player exits it.
        if (!touchFirst && !document.fullscreenElement && playArea.classList.contains('expanded')) {
            exitExpanded();
        }
    }, listen);
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && playArea.classList.contains('expanded')) {
            exitExpanded();
        }
    }, listen);
    showTools.addEventListener('click', () => {
        const open = playArea.classList.toggle('tools-open');
        showTools.setAttribute('aria-expanded', String(open));
    }, listen);

    return {
        pointAt(event) {
            const rect = canvas.getBoundingClientRect();
            const across = (event.clientX - rect.left) / rect.width;
            const down = (event.clientY - rect.top) / rect.height;
            const rotated = playArea.classList.contains('expanded') && portrait.matches;
            return {
                x: Math.max(0, Math.min(1, rotated ? down : across)) * BOARD_SIZE.width,
                y: Math.max(0, Math.min(1, rotated ? across : 1 - down)) * BOARD_SIZE.height
            };
        },
        close() {
            if (playArea.classList.contains('expanded')) {
                exitExpanded();
            }
        }
    };
}
