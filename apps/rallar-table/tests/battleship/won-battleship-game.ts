export const navyFleet = [0, 10, 20, 30, 40];
export const goldFleet = [50, 60, 70, 80, 90];
export const winningShots = [50, 51, 52, 53, 54, 60, 61, 62, 63, 70, 71, 72, 80, 81, 82, 90, 91];

export const wonBattleshipGame = [
    navyFleet,
    goldFleet,
    ...winningShots.flatMap((cell, index) => cell === 91 ? [cell] : [cell, 50 + index])
];
