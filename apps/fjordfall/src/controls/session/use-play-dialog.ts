import { useLayoutEffect, useRef } from 'react';

import type { PlayerInput } from '../input/player-input.ts';

export function usePlayDialog(input: PlayerInput | undefined, active = true) {
    const dialog = useRef<HTMLDialogElement>(null);
    useLayoutEffect(() => {
        if (!active) {
            return;
        }
        const node = dialog.current!;
        document.exitPointerLock?.();
        if (input) {
            input.clear();
            input.previewing = true;
        }
        node.showModal();
        return () => {
            node.close();
            if (input) {
                input.clear();
                input.previewing = false;
            }
        };
    }, [active, input]);
    return dialog;
}
