import { createContext } from 'react';

export const englishGameMessages = {
    entryFailed: 'Could not enter. The room may be full, expired or offline.',
    retry: 'Retry',
    connecting: 'Connecting…',
    returnToNight: 'Return to Game Night',
    exit: 'Exit game',
    reconnecting: 'Connection lost. Trying again…',
    listError: (message: string) => message,
    notConnected: 'This page is not connected.',
    playHere: 'Play here',
    sendingMove: 'Sending your move…',
    moveUnanswered: 'Your move has not arrived yet. Trying again…',
    moveRefused: 'Your move did not count.',
    moveOvertaken: 'Your move did not count, because another move came first.',
    gameTooLong: 'Your move did not count, because this game has reached its longest length.',
    otherVersion: (game: string) => `This match started with another version of ${game}. Reloading the page may help.`,
    tableSeatEnded: 'Your seat at this table has ended.',
    /** The server names no cause. Most seats in a private room end with the room, and the others are told how it works too. */
    roomSeatEnded: (hours: number) =>
        `Your seat in this room has ended. A room lasts at most ${hours} hours. Exit the game to host or join another.`,
    checkingSeat: 'Checking your seat…',
    privateOnly: 'Private · Hidden from discovery. Public listing is unavailable for guest games.',
    playerAccess: 'Anyone with this link can preview the room name and open seats, then request entry.',
    watcherAccess: 'Anyone with this link can take the one read-only spot if it’s free.',
    previewPending: 'Checking invitation…',
    previewUnavailable: 'Preview unavailable',
    openSeats: (count: number) => 'Open seats: ' + count.toLocaleString('en'),
    removed: 'Watcher removed. Both links are now invalid.',
    unavailable: 'Invitations unavailable.',
    expired: 'Invitations expired.',
    checkingLinks: 'Checking invitations…',
    inviteWatcher: 'Invite one watcher',
    manageWatcher: 'Manage watcher',
    checking: 'Checking…',
    noWatcher: 'No watcher connected.',
    removalFailed: 'Could not remove watcher. Try again.',
    removalNotice: 'Removing a watcher invalidates both links. Players already in the game can stay.',
    removeWatcher: 'Remove watcher',
    scanWatch: 'Scan to watch',
    scanJoin: 'Scan to join the private game',
    watchLink: 'Watch link',
    privateLink: 'Private link',
    invitePlayers: 'Invite players'
};

export type GameMessages = typeof englishGameMessages;

export const GameMessagesContext = createContext<GameMessages>(englishGameMessages);
