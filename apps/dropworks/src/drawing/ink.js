export const MAX_SHAPES = 16;
export const MAX_STROKE_POINTS = 144;

export const brushes = {
    paint: { label: 'Paint', color: '#f15d43', edge: '#8b352e', shine: '#ff9f6e' },
    pencil: { label: 'Pencil', color: '#514b58', edge: '#24242f', shine: '#c2b6a9' },
    chalk: { label: 'Chalk', color: '#bfeff0', edge: '#38737d', shine: '#fcf9dc' }
};

export function isBrush(value) {
    return typeof value === 'string' && Object.hasOwn(brushes, value);
}
