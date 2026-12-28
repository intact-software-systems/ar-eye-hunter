export const shapes = ['Original', 'Square', 'Portrait', 'Landscape'] as const;
export interface Framing {
    readonly shape: typeof shapes[number];
    readonly zoom: number;
    readonly wide?: boolean;
    readonly x: number;
    readonly y: number;
}
export const centered: Framing = { shape: 'Original', zoom: 1, x: .5, y: .5 };

export function photoCrop(source: { width: number; height: number; }, frame: Framing) {
    const ratio = { Original: source.width / source.height, Square: 1, Portrait: 3 / 4, Landscape: 4 / 3 }[frame.shape];
    const width = Math.max(1, Math.round(Math.min(source.width, source.height * ratio) / frame.zoom));
    const height = Math.max(1, Math.round(Math.min(source.height, source.width / ratio) / frame.zoom));
    return {
        x: Math.round((source.width - width) * Math.min(1, Math.max(0, frame.x))),
        y: Math.round((source.height - height) * Math.min(1, Math.max(0, frame.y))),
        width,
        height
    };
}
