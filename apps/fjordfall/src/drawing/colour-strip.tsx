import {
    Check,
    ChevronLeft,
    ChevronRight
} from 'lucide-react';
import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { Studio } from '../world/studio.ts';
import { colours } from './palette.ts';

interface ColourStripProps {
    readonly studio: Studio;
    readonly material: number;
    readonly colour: number;
}

export function ColourStrip({ studio, material, colour }: ColourStripProps) {
    const { strip, previous, next, updateArrows, pageColours } = useColourScroll(colour);
    return (
        <div className="colour-strip">
            <button aria-label="Previous colours" disabled={!previous} onClick={() => pageColours(-1)}>
                <ChevronLeft />
            </button>
            <div className="colours" ref={strip} onScroll={updateArrows}>
                {colours.map((value, index) => (
                    <button
                        key={value}
                        aria-label={'Colour ' + value}
                        aria-pressed={colour === index}
                        style={{ backgroundColor: value }}
                        onClick={() => studio.ink(material * colours.length + index + 1)}
                    >
                        {colour === index && <Check />}
                    </button>
                ))}
            </div>
            <button aria-label="Next colours" disabled={!next} onClick={() => pageColours(1)}>
                <ChevronRight />
            </button>
        </div>
    );
}

function useColourScroll(colour: number) {
    const strip = useRef<HTMLDivElement>(null);
    const [previous, setHasPrevious] = useState(false);
    const [next, setHasNext] = useState(false);

    function updateArrows() {
        const row = strip.current;
        if (row) {
            setHasPrevious(row.scrollLeft > 0);
            setHasNext(row.scrollLeft + row.clientWidth < row.scrollWidth - 1);
        }
    }

    useLayoutEffect(() => {
        const row = strip.current;
        if (!row) {
            return;
        }
        function revealSelection() {
            if (!row || !row.clientWidth) {
                return;
            }
            const selected = row.children[colour].getBoundingClientRect();
            const bounds = row.getBoundingClientRect();
            row.scrollLeft += Math.min(0, selected.left - bounds.left) + Math.max(0, selected.right - bounds.right);
            updateArrows();
        }
        revealSelection();
        const observer = new ResizeObserver(revealSelection);
        observer.observe(row);
        return () => observer.disconnect();
    }, [colour]);

    function pageColours(direction: -1 | 1) {
        const row = strip.current;
        if (row) {
            const width = row.children[0].getBoundingClientRect().width;
            row.scrollLeft += direction * Math.floor(row.clientWidth / width) * width;
            updateArrows();
        }
    }
    return { strip, previous, next, updateArrows, pageColours };
}
