import { useLayoutEffect, useRef } from 'react';

interface HeaderProps {
    readonly busy: boolean;
    readonly title: string;
    readonly back: () => void;
    readonly cancel: () => void;
}

export function LaunchHeader({ busy, title, back, cancel }: HeaderProps) {
    return (
        <div className="row">
            <button autoFocus disabled={busy} onClick={back}>Back</button>
            <strong>{title}</strong>
            <button disabled={busy} onClick={cancel}>Cancel</button>
        </div>
    );
}

export function useLaunchReturn(away: boolean, container: string) {
    const button = useRef<HTMLButtonElement>(null);
    const scroll = useRef<number | undefined>(undefined);
    function remember() {
        scroll.current = button.current?.closest(container)?.scrollTop;
    }
    useLayoutEffect(() => {
        if (!away && scroll.current !== undefined) {
            button.current?.closest(container)?.scrollTo(0, scroll.current);
            button.current?.focus({ preventScroll: true });
            scroll.current = undefined;
        }
    }, [away, container]);
    return { button, remember };
}
