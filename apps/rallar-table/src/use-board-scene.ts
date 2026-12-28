import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

interface BoardScene<B> {
    draw(board: B): void;
    dispose(): void;
}

interface BoardSurface {
    readonly canvas: RefObject<HTMLCanvasElement | null>;
    readonly visible: boolean;
}

type LoadScene<B> = () => Promise<(canvas: HTMLCanvasElement) => BoardScene<B>>;

export function useBoardScene<B>(board: B, loadScene: LoadScene<B>): BoardSurface {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [scene, setScene] = useState<BoardScene<B>>();
    const [lost, setLost] = useState(false);
    const visible = !!scene && !lost;
    useLayoutEffect(() => {
        if (visible) {
            scene.draw(board);
        }
    }, [visible, scene, board]);

    useEffect(() => {
        const element = canvas.current!;
        const controller = new AbortController();
        const { signal } = controller;
        let mounted: BoardScene<B> | undefined;
        const loseContext = (event: Event) => {
            event.preventDefault();
            setLost(true);
        };
        const restoreContext = () => setLost(false);
        void loadScene().then((createScene) => {
            if (!signal.aborted) {
                mounted = createScene(element);
                element.addEventListener('webglcontextlost', loseContext, { signal });
                element.addEventListener('webglcontextrestored', restoreContext, { signal });
                setScene(mounted);
            }
        }).catch(() => {
            if (!signal.aborted) {
                setScene(undefined);
            }
        });
        return () => {
            controller.abort();
            mounted?.dispose();
        };
    }, [loadScene]);
    return { canvas, visible };
}
