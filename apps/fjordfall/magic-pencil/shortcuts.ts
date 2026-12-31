import type { Play } from './play.ts';
export function shortcuts(play: Play, interrupt: () => void) {
    document.addEventListener('keydown', (event: KeyboardEvent) => {
        if (play.game.moving || event.repeat) {
            return;
        }
        const key = event.key.toLowerCase();
        if (key === 'escape') {
            interrupt();
            if (play.pending) {
                play.cancel();
            }
            else if (play.game.book) {
                play.toggleBook();
            }
            else if (play.game.pencil) {
                play.togglePencil();
            }
        }
        else if (key === 'z' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            interrupt();
            play.undo();
        }
    });
}
