# Public viewing: show a room to people who are not in it

## The wish

The maintainer, 2027-01-01: "let's build public viewing Option B. Then add that capability to applicable Rallar apps".
Option B is a general feature of the Rallar Server that any app can use, with no code of any app in `apps/api-v1`.

## What exists, read at `d0f8e2bc`

- `registerGamePublicationRoutes` and `packages/shared-server/game/game-publication-*.ts` show Hearts and Trivia in Arena.
  They work on the local test servers only: Arena's deployed page has no live feed.
- **General parts:** each player agrees, one can withdraw and that ends the viewing, the viewer never enters the room,
  and the link holds a random id and never the room.
- **Parts tied to an app:** the view is computed in the API by `TemporaryGame.publication`, a function of the game. It
  reads the game's state on the server. Once a game's rules run in the browsers there is no such state to read.
- **Cost:** each viewer asks every 1.25 s, and each answer reads the room, the match, the accounts and the friends lists.
- **Who can agree:** only players with an account. Players of a temporary room are guests and usually have none.
- **Who cannot be used as a viewer:** a `spectator` is a member of the room. It gets the members' names, the move list and
  every room message, so it suits an invited friend and not the public.

## What a viewer must never get

Cards in a hand, answers before they are shown, words to guess, names, account or session ids, the room's id, and its
invitation. The platform cannot know what an app hides. So:

- The app builds the view from nothing, field by field, in one pure function. It never copies its own state and removes fields.
- The room's messages and moves never reach a viewer. The view is the only thing that crosses.

## The shape

1. **Agreement.** The room has one viewing record for one subject, for example the match. A present player agrees; every
   member can withdraw. The view may pass while every player of the room has agreed, away or not, and one is present. A
   newcomer who has not agreed therefore stops the view at once. A withdrawal also ends the link. Leaving, returning and a
   new subject need a new agreement. It covers viewing by link only. The change goes through AppInbox. Nothing is written
   outside AppInbox.
2. **The view.** One player's browser computes it and sends it as a live value on `room.viewing`. The server checks the
   sender and the agreement from memory that is at most one second old, and hands the view to the viewers of every API
   process. It stores no view and does not look into it.
3. **Viewers.** A viewer opens a read-only socket with the viewing id. It can send nothing, holds no seat and has no row in
   the database. The guest booking watch (`register-guest-booking-watch.ts`) is the pattern.
4. **Page parts.** Shared React parts for the agreement and for the viewer. Any app places them; they name none.

Whether the view also goes straight between browsers was put to the maintainer, who wrote: "I believe it is in Rallar's best
interest to build both. Analyse my claim". The analysis was given. On 2027-01-02 the maintainer chose the
order: "Server first, direct for friends later".
What the question was asked with: a Bun server that hands a 257-byte view to 50 sockets once a second used 0.35% of one core and about
46 MB an hour; 500 sockets used 1.7%. One run of 8 s each, one machine, without the platform's own checks. Straight between browsers, a
viewer learns the player's network address.

## Slices

1. Agreement: contract, service, routes, browser class, black-box recipe. Built (RM22).
2. The view: sending, the viewers' sockets, several API processes, an end-to-end test of what a viewer receives. Built (RM23).
3. Page parts: the players' hook and panel, the viewer's part, and the link. Built (RM24).
4. Checkers and Hearts, which the maintainer chose on 2027-01-02. Built (RM25). Both play their court rooms and Hearts its private
   rooms. Each has a public view, the agreement on the players' page and a viewer's page of its own.
5. A public list of rooms to watch, if the maintainer wants it. It lets strangers find a room, so it needs its own separate
   choice by every player, and its own limits. No answer is recorded yet.
6. Direct viewing between browsers, for friends. It needs its own connection route and its own agreement text, because a
   direct connection shows network addresses.
7. Remove the old publication code. Only Trivia in Party uses it now. It goes after Trivia has moved to the viewing by link.

State: slices 1 and 2 had a review on 2027-01-02. Its findings on timing, order, reads, logging and documents are repaired,
each code fault with a test that failed before. So are those of the review of slice 3 on the same day: a device's wrong clock, taking back an
agreement under way or without an answer, a view that cannot be drawn, the viewer's address and the keyboard's place. Slice 3 changes no app.
So are those of the review of slice 4, on a page that cannot read the match and on tests that did not notice a missing page. The maintainer approved the limits
of RM23 and RM24 on 2027-01-02. The browser tests of both apps are run by hand and by no CI lane (`tests/manual-suites.json`).

## Needs the maintainer's yes

Every new limit or default, every merge that updates the live servers, and each app that gets the feature.
