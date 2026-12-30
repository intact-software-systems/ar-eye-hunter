# An administrator can block an account and close a room

Status: all three slices are built; the last checks are open. Remove this plan before the pull request is ready. The choices are in [D1474](../../docs/decisions/alm/d1474.md).

## Outcomes

1. An administrator blocks an account by username or client id. Its logins are refused, its sessions end, its open
   sockets close on every API replica, and it leaves its rooms as after a logout.
2. An administrator unblocks the account, and it can log in again.
3. An administrator closes a room by its `GroupRef`, temporary or lasting. Everyone is out and nobody joins again.
4. The administrator does this from a phone, on a page, without a server procedure.

## Constraints

- Every write goes through AppInbox. Database writes outside AppInbox: none.
- The administrator's session is read again in each attempt.
- A repeated request gives the first answer. A new request for something already done changes nothing.
- An administrator named in the configuration cannot be blocked, and nobody blocks their own account.

## Slices

1. **Block and unblock.** One more auth mutation, `set-account-access`, in `packages/shared-server/rallar-system/auth`.
   It updates both rows of the account, deletes its sessions and writes the logout's own `WS_OUTBOX` row for each. A
   login that runs at the same time conflicts with it on one row for each account, so no session is left behind.
2. **Close a room.** `packages/shared-server/rallar-system/group-state/closure` reads and writes with the archive that
   ends an empty temporary room, for any active room, under an administrator's authority.
3. **The page.** Sign in, type a username or find a room, confirm, read the result.

## Validation

Unit tests of each slice, a PGlite test through the real AppInbox, the black-box recipe on the in-memory API,
type checks, `check:direct-writes` and `check:changed-format`.
