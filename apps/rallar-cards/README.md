# Rallar Cards

Run `npm --workspace rallar-cards run dev` from the repository root. Open
`http://localhost:5381` to practise an opening lead or review a three-card
pass with a fixed example hand. Select cards by touch, mouse or keyboard.
Open **How to play** for the pilot rules.

Practice uses one synthetic hand and three scripted replies. It never creates
a room, submits a pass, contacts an opponent or stores a hand. Refreshing
starts the exercise again.

## Rules

[Hearts hand](src/hearts/hearts-hand.ts) takes a complete deck order and a
one-based hand number. Seats run clockwise from 0 to 3. Keep this state
private. Only the table is common. A seat's cards and confirmed pass are in
its private view. The caller must verify seat ownership before requesting
that view. Admission, server randomness, durable retries and publication
belong to the later multiplayer integration.

[Hearts rules](src/hearts/hearts-rules.ts) owns legal plays, trick winners
and penalties. [Scoring](src/hearts/hearts-scores.ts) takes the penalties
after thirteen tricks and the previous totals in seat order.

## Verification

- `npm --workspace rallar-cards test` exercises the rules and privacy boundaries.
- `npm --workspace rallar-cards run build` type-checks and builds the app.
- `npm --workspace rallar-cards run test:browser` exercises desktop keyboard
  and phone touch controls using Chromium. Set `CHROMIUM_PATH` to use a local
  executable. Stop the Cards dev server first so the suite can use its port.
