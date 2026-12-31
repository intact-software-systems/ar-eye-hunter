export const seatColours = ['Red', 'Blue', 'Green', 'Amber'] as const;

export function coloursForSeats(count: number) {
    return seatColours.slice(0, count);
}
