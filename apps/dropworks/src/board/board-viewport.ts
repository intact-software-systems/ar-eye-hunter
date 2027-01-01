import { BOARD_SIZE } from '../drawing/ink.ts';
import type { BoardPoint } from '../drawing/ink.ts';

export namespace BoardViewport {
    export interface Elements {
        /** Expands to the largest board that fits; its siblings become inert while it does. */
        readonly playArea: HTMLElement;
        readonly canvas: HTMLCanvasElement;
        readonly fullScreen: HTMLButtonElement;
        readonly showTools: HTMLButtonElement;
    }

    export interface Input {
        readonly elements: Elements;
        readonly signal: AbortSignal;
    }
}

/** Owns the in-page full-screen board and maps pointer positions onto board coordinates. */
export class BoardViewport {
    private readonly elements: BoardViewport.Elements;
    private readonly portrait = matchMedia('(orientation: portrait)');
    private readonly touchFirst = matchMedia('(pointer: coarse)').matches;

    constructor(input: BoardViewport.Input) {
        const { elements, signal } = input;
        this.elements = elements;
        const { playArea, fullScreen, showTools } = elements;
        fullScreen.addEventListener('click', () => void this.toggleExpanded(), { signal });
        document.addEventListener('fullscreenchange', () => {
            // On phones rotation can release native fullscreen before the viewport resizes.
            // Keep the in-page board expanded until the player exits it.
            if (!this.touchFirst && !document.fullscreenElement && this.isExpanded()) {
                this.exitExpanded();
            }
        }, { signal });
        document.addEventListener('keydown', (event) => {
            // Escape closes an open dialog first.
            if (event.key === 'Escape' && this.isExpanded() && !document.querySelector('dialog[open]')) {
                this.exitExpanded();
            }
        }, { signal });
        showTools.addEventListener('click', () => {
            const open = playArea.classList.toggle('tools-open');
            showTools.setAttribute('aria-expanded', String(open));
        }, { signal });
    }

    /** A portrait phone shows the expanded board turned sideways, so its axes swap. */
    pointAt(event: PointerEvent): BoardPoint {
        const rect = this.elements.canvas.getBoundingClientRect();
        const across = (event.clientX - rect.left) / rect.width;
        const down = (event.clientY - rect.top) / rect.height;
        const rotated = this.isExpanded() && this.portrait.matches;
        return {
            x: Math.max(0, Math.min(1, rotated ? down : across)) * BOARD_SIZE.width,
            y: Math.max(0, Math.min(1, rotated ? across : 1 - down)) * BOARD_SIZE.height
        };
    }

    close(): void {
        if (this.isExpanded()) {
            this.exitExpanded();
        }
    }

    private isExpanded(): boolean {
        return this.elements.playArea.classList.contains('expanded');
    }

    private async toggleExpanded(): Promise<void> {
        const playArea = this.elements.playArea;
        if (this.isExpanded()) {
            this.exitExpanded();
            return;
        }
        this.setExpanded(true);
        // The viewport layout also works when the embedding app declines native fullscreen.
        if (document.fullscreenEnabled) {
            try {
                await playArea.requestFullscreen();
                if (!this.isExpanded() && document.fullscreenElement === playArea) {
                    await document.exitFullscreen();
                }
            }
            catch {
                // Keep the expanded in-page board.
            }
        }
    }

    private setExpanded(expanded: boolean): void {
        const { playArea, fullScreen, showTools } = this.elements;
        playArea.classList.toggle('expanded', expanded);
        playArea.classList.remove('tools-open');
        fullScreen.textContent = expanded ? 'Exit full screen' : 'Full screen';
        fullScreen.setAttribute('aria-pressed', String(expanded));
        showTools.hidden = !expanded;
        showTools.setAttribute('aria-expanded', 'false');
        for (const sibling of playArea.parentElement?.children ?? []) {
            if (sibling !== playArea && sibling instanceof HTMLElement) {
                sibling.inert = expanded;
            }
        }
    }

    private exitExpanded(): void {
        this.setExpanded(false);
        if (document.fullscreenElement === this.elements.playArea) {
            void document.exitFullscreen().catch(() => {});
        }
        this.elements.fullScreen.focus({ preventScroll: true });
    }
}
