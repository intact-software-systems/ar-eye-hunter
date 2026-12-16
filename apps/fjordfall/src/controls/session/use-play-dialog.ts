import { useLayoutEffect, useRef } from 'react';

import type { PlayerInput } from '../input/player-input.ts';

export function usePlayDialog(input: PlayerInput) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        const node = dialog.current!;
        document.exitPointerLock?.();
        input.clear();
        input.previewing = true;
        node.showModal();
        return () => {
            node.close();
            input.clear();
            input.previewing = false;
        };
    }, [input]);
    return dialog;
}
