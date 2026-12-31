# Change a password

Status: the maintainer has not confirmed the form of slice 2 yet ([D1495](../../docs/decisions/alm/d1495.md)).

## Problem

A signed-in player cannot change their password, and a player who forgot it loses the account. The server stores no
email address, and none is added.

Vision: a player never loses an account over a password, nobody but the player ever knows it, and the administrator can
help from a phone.

## What was checked

Read at `894c8f8a7`:

- A login proves the password outside the transaction and pins the revision of the account's row. The new session's
  write advances the account's session fence, and so does a block. A password change does the same, so a login that
  overlaps with it conflicts and is decided again.
- A block ends each session as its own logout does, in one transaction, and reaches every API process.
- A one-time ticket is `HMAC(RALLAR_AUTH_CREDENTIAL_SECRET, purpose and request id)`. Its row and its receipt hold only
  the digest. A repeated request computes the same ticket again and checks it against the digest.
- `runtime_state_store` rows that expire are removed by a worker, so an unused code needs no cleanup of its own.
- A request that is refused with 401 tells a page that its session ended. A wrong current password and a wrong code are
  therefore 403.
- Account screens: see slice 4.

## The form of the help

| Form                                        | Who knows the password | Needs                                 | Verdict                                                |
| ------------------------------------------- | ---------------------- | ------------------------------------- | ------------------------------------------------------ |
| **One-time code from the administrator**    | the player only        | a way to talk to the player           | **chosen**                                             |
| Temporary password set by the administrator | the administrator      | a forced change at the next sign-in   | the administrator could sign in as the player          |
| Recovery code shown at registration         | the player only        | the player keeps it; none exist today | helps no present account, and is lost as passwords are |
| Link by email                               | the player only        | an email address                      | excluded                                               |

The code has 16 letters and digits in groups of four, without the ones that look alike: 80 bits. It
works for one hour and once. A newer code replaces an older one, and a password change removes it. The code can later go
in a link as the invitation code does (`#account-reset=…`); the server needs no change for that.

## Slices

1. **Change your own password.** `POST /api/auth/password/change/requests/{requestId}` takes the current and the new
   password. The new verifier is written, every other session of the account ends and the caller's goes on.
2. **Reset with a code.** `POST /api/admin/operations/accounts/password-reset/requests/{requestId}` gives the
   administrator a code. `POST /api/auth/password/reset/requests/{requestId}` takes the username, the code and the new
   password, and ends every session. The account's status stays as it is. Administrators from the configuration are
   refused.
3. **The console.** A panel next to the one that blocks accounts makes the code.
4. **The games.** Design only: see below.

Each slice has its unit tests, OpenAPI and a step in the black-box recipe `api-v1-password-change`.

## Slice 4: where a player uses it

`packages/shared-web` has no account screen. Grumpy Town, Rallar Table and Fjordfall each have their own sign-in form,
and Dropworks has none. `packages/shared-react`'s `AccountSignIn` serves only the publication screens. So this change
builds no player form, and the routes are the only way in until one exists. The design for it:

- `rallar.auth` gets `changePassword({ currentPassword, newPassword })` and
  `resetPassword({ username, code, newPassword })`. Both keep one request id through retries, as sign-in does.
- The words for a refusal live once in `packages/shared-web`, beside `to-sign-in-failure.ts`.
- **Forgot your password?** below each sign-in form opens username, code and new password. It says to ask the person who
  runs the games for a code. After success the form signs in with the new password.
- **Change password** sits where the game shows who is signed in: current password and new password.
- A link with `#account-reset=<code>` can fill the code in, read once and removed from the address, as
  `take-account-invitation-code.ts` does with an invitation.

Order: the two methods and the words first, then Grumpy Town, Rallar Table and Fjordfall, one at a time. Dropworks
follows when it has a sign-in form. A single shared page at one address, linked from every game, is the smaller
alternative: one form instead of three, but the player leaves the game to use it.

## Question for the maintainer

How does a player who forgot the password get back in?

- A one-time code that the administrator passes on (proposed, and built here).
- A temporary password that the administrator sets.
