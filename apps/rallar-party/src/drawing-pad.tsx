import { useRef, useState, type Dispatch, type PointerEvent, type SetStateAction } from 'react';
import { side } from '../sketch.ts';

function step(index: number, key: string) {
    switch (key) {
        case 'ArrowUp':
            return Math.max(index - side, index % side);
        case 'ArrowDown':
            return index + side < side * side ? index + side : index;
        case 'ArrowLeft':
            return index % side === 0 ? index : index - 1;
        case 'ArrowRight':
            return (index + 1) % side === 0 ? index : index + 1;
    }
}

export interface SketchDraft {
    readonly groupId: string;
    readonly opens: number;
    readonly pixels: string;
}
export interface DraftControls {
    readonly draft: SketchDraft | undefined;
    readonly setDraft: Dispatch<SetStateAction<SketchDraft | undefined>>;
}
interface PadProps extends DraftControls {
    readonly groupId: string;
    readonly opens: number;
    readonly disabled: boolean;
    readonly share: (pixels: string) => void;
}

const blank = '0'.repeat(side * side);

function useDrawingPad({ disabled, draft, setDraft, groupId, opens }: PadProps) {
    const read = (current: SketchDraft | undefined) =>
        current?.groupId === groupId && current.opens === opens ? current.pixels : blank;
    const pixels = read(draft);
    function setPixels(edit: SetStateAction<string>) {
        setDraft((current) => ({ groupId, opens, pixels: typeof edit === 'string' ? edit : edit(read(current)) }));
    }
    const [cursor, setCursor] = useState(0);
    const ink = useRef('1');
    function paint(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || disabled) {
            return;
        }
        const board = event.currentTarget;
        const bounds = board.getBoundingClientRect();
        const x = Math.floor((event.clientX - bounds.left) * side / bounds.width);
        const y = Math.floor((event.clientY - bounds.top) * side / bounds.height);
        if (x < 0 || x >= side || y < 0 || y >= side) {
            return;
        }
        const index = y * side + x;
        if (event.type === 'pointerdown') {
            setCursor(index);
            board.setPointerCapture(event.pointerId);
            ink.current = pixels[index] === '1' ? '0' : '1';
        }
        if (board.hasPointerCapture(event.pointerId)) {
            const value = ink.current;
            setPixels((current) => current.slice(0, index) + value + current.slice(index + 1));
        }
    }
    return { pixels, setPixels, cursor, setCursor, paint };
}

export function DrawingPad(props: PadProps) {
    const { disabled, share } = props;
    const { pixels, setPixels, cursor, setCursor, paint } = useDrawingPad(props);
    return (
        <>
            <p>Tap or drag, or use the arrow keys and Space. Start on ink to erase. Share once when ready.</p>
            <div className="drawing" onPointerDown={paint} onPointerMove={paint}>
                {Array.from(
                    pixels,
                    (pixel, index) => (
                        <button
                            key={index}
                            disabled={disabled}
                            tabIndex={cursor === index ? 0 : -1}
                            onKeyDown={(event) => {
                                const next = step(index, event.key);
                                if (next !== undefined) {
                                    event.preventDefault();
                                    setCursor(next);
                                    const cell = event.currentTarget.parentElement?.children[next];
                                    if (cell instanceof HTMLButtonElement) {
                                        cell.focus();
                                    }
                                }
                            }}
                            aria-pressed={pixel === '1'}
                            aria-label={'Row ' + (Math.floor(index / side) + 1) + ' column ' + (index % side + 1)}
                            onClick={(event) => {
                                if (event.detail === 0) {
                                    setPixels(
                                        pixels.slice(0, index) + (pixel === '0' ? '1' : '0') + pixels.slice(index + 1)
                                    );
                                }
                            }}
                        />
                    )
                )}
            </div>
            <footer>
                <button disabled={disabled || pixels === blank} onClick={() => setPixels(blank)}>Clear</button>
                <button disabled={disabled || pixels === blank} onClick={() => share(pixels)}>Share drawing</button>
            </footer>
        </>
    );
}
