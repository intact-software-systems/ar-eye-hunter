import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { CompanionMenuProps } from './companion-menu.tsx';
import { registerActorTap } from './register-actor-tap.ts';

export type CareTool = 'friends' | 'play' | 'friend' | 'tricks' | 'home' | 'welcome' | 'forget';

export function useCareNavigation({ state, canvas, scene }: CompanionMenuProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    const paw = useRef<HTMLButtonElement>(null);
    const visitor = state.forgetFailed ? undefined : state.visitor;
    const showCare = useCallback(() => {
        paw.current?.focus();
        dialog.current?.querySelector('details[open]')?.removeAttribute('open');
        dialog.current?.showModal();
        dialog.current?.scrollTo(0, 0);
    }, []);
    useEffect(() => {
        if (visitor) {
            return registerActorTap(canvas, (point) => {
                if (scene.hitsCompanion(point, visitor)) {
                    showCare();
                }
            });
        }
    }, [canvas, scene, visitor, showCare]);

    const [panel, open] = useState<CareTool>();
    const previous = useRef<CareTool>(undefined);
    const scroll = useRef(0);
    useLayoutEffect(() => {
        const node = dialog.current;
        if (!node?.open) {
            return;
        }
        if (!panel && previous.current) {
            const trigger = node.querySelector<HTMLButtonElement>('[data-care="' + previous.current + '"]');
            const group = trigger?.closest('details');
            if (group) {
                group.open = true;
            }
            trigger?.focus({ preventScroll: true });
        }
        node.scrollTop = panel ? 0 : scroll.current;
        previous.current = panel;
    }, [panel]);
    function choose(tool: CareTool) {
        scroll.current = dialog.current?.scrollTop ?? 0;
        open(tool);
    }
    return { paw, showCare, dialog, panel, choose, back: () => open(undefined) };
}
