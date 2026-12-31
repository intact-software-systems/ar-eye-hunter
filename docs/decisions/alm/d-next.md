# An administrator removes an account and what is stored about the person

### D-NEXT

- Date: 2026-12-31
- Status: Proposed. Built this way; the maintainer has not been asked yet.
- Question: what does an administrator do when an invited player asks for the player's data to be deleted?
- Options: one request in the console that removes the account; or a block now and the removal of the rows by hand on the
  server
- Decision, proposed: one request in the console. It ends the sessions, leaves the party and the rooms, and deletes the
  account, its player and device rows, its friends, its entry in the friends of others and its personal documents.
- Reason: the maintainer works from a phone and wants no manual procedure on a server (D1474).
- The confirmation: the username is typed twice, and the server compares both. Nothing brings the rows back.
- Several commands and not one: a removal touches rooms, a party and the lists of other players, which are too much for one
  transaction. The first command blocks the account, so an interrupted removal leaves an account that cannot sign in. The
  same request continues it, and gives the first answer once it is done.
- Leaving on the person's behalf: the rooms and the party keep their own rules, so the removal uses their existing
  commands. It does so with a session of its own that lasts an hour, has no access token and is stored by its id only.
- An owned room goes to a member who helps to run it, else to the member who joined first. Guests and spectators do not
  get it. When nobody can take it, the room closes. A room whose rules let nobody leave now is named in the answer.
- The username is free afterwards. A new account with that name gets a new random id, and everything stored goes by the
  id, so it gets nothing of the old account. Holding the name back would mean keeping the name.
- An administrator's account is refused, as a block is (D1474).
- What stays: history events with the account id for their kept time (D1472); the bare account id in the rows of rooms and
  in tournament results; and edits in documents shared with others, which carry the username. The last two are open
  questions to the maintainer, in `plans/active/stored-data-cleanup.md`.
- Database writes outside AppInbox: none.
- Handbook: [hosted accounts](../../hosted-accounts.md#delete-a-players-data)
- Code and tests: `packages/shared-server/rallar-system/account-removal/`,
  `packages/tests/shared-server/rallar-system/account-removal/`,
  `apps/api-v1/test/admin-operations/routes/admin-account-removal-route.test.ts`,
  `packages/shared-test/black-box-runner/cluster-proofs/account-removal/`,
  `packages/shared-test/black-box-runner/tests/api-v1/api-v1-account-removal.json`,
  `apps/rallar-black-box/src/recipe-console/rooms/remove-account.tsx`
- Source: slice 4 of `plans/active/stored-data-cleanup.md`
