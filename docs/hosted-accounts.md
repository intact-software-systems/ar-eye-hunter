# Accounts on the hosted servers

Accounts on the hosted servers are made with an invitation code ([D1469](decisions/alm/d1469.md)). The bundled demo
logins do not work there ([D1468](decisions/alm/d1468.md)). A player who has an account signs in without the code.

The code has one home: the GitHub secret `RALLAR_BLACK_BOX_INVITATION_CODE` of the environment `production`. Every
rollout of the API from GitHub writes it to `/etc/rallar/api-v1.env` on the API host, and hosted test runs use the same
secret. Relic Hunters and AR Eye Hunter have game servers of their own, which read
`/etc/rallar/relic-hunter-server-v1.env` and `/etc/rallar/ar-eye-hunter-server-v1.env`; both files keep a code or an
administrator that is set there by hand.

AR Eye Hunter's page signs in at the shared API, so an account made in Grumpy Town, Rallar Table or Fjordfall works
there too; the page itself makes none, because it has no field for the code. Relic Hunters keeps accounts of its own on
its game server. Its page has no field either, so only an administrator of that server makes one.

## Set the code

1. Make a code: `openssl rand -hex 12`. It must have 12 to 128 letters, digits, dots, dashes or underscores.
2. Save it as the GitHub secret `RALLAR_BLACK_BOX_INVITATION_CODE`, in the environment `production`.

The next rollout gives it to the API: a merge to `main` that changes the API, or the workflow **Deploy Hetzner
Controller** with the action `rollout`. The new build checks the code before anything stops, so a code of the wrong form
ends the rollout with the servers still running. A server that has a code logs no `registration-closed` warning when it
starts.

Without the secret a rollout leaves the server's code as it is. A server that never got one makes no new accounts: the
games say so, and the server logs a `registration-closed` warning when it starts.

Do not put `AUTH_REGISTRATION_INVITATION_CODE` in `/etc/rallar/api-v1.secrets.env`. That file overrides the other one,
so a rollout stops when the code there is a different one.

## Test against the hosted servers

No test needs an account made by hand.

- **Hosted test runs from GitHub** make a user for each agent, with the code from the secret, before a page opens. This
  covers the runs that a merge starts and those that a person or an AI agent starts, for example with
  `scripts/hosted-rallar/dispatch-distributed-recipe.sh`. The secret `RALLAR_BLACK_BOX_USERNAME` must have a value, but
  names an account only for a run that somebody starts with `register_before_login` off.
- **A script or an AI agent that calls the API itself** makes its own user. It needs the code once, in the environment
  variable `RALLAR_BLACK_BOX_INVITATION_CODE` of the place where it runs, and sends it as `invitationCode` when it
  registers:

  ```sh
  api='https://<API address>'
  : "${RALLAR_BLACK_BOX_INVITATION_CODE:?holds no code}"
  name="agent-$(openssl rand -hex 6)" password="$(openssl rand -hex 16)"
  NAME="$name" PASSWORD="$password" jq -nc '{username: env.NAME, password: env.PASSWORD,
    invitationCode: env.RALLAR_BLACK_BOX_INVITATION_CODE}' |
    curl -fsS -H 'content-type: application/json' --data @- \
      "$api/api/auth/register/requests/$(openssl rand -hex 16)"
  ```

- **Local servers** need no code and keep the bundled demo logins.

## Invite people

Send the code, or a link that carries it: `https://<game>/#account-code=<code>`. The part after `#` never reaches a
server. The game takes it out of the address and fills it in when the player makes an account. Grumpy Town, Rallar Table
and Fjordfall accept such a link. The browser's history keeps the whole link with the code, so do not open one on a
shared computer.

## Name the administrator

All of it works from a phone.

1. Make an account with the code, in one of the games.
2. Open the browser console at `https://<console>/?provider=browser-rallar&experience=recipe-console&view=advanced` and
   sign in with that account. **Id of the signed-in account**, below the panels, shows its id, which looks like
   `user-…`. Choose **Copy account id**.
3. Save the id as the GitHub secret `RALLAR_API_ADMIN_CLIENT_IDS`, in the environment `production`. Several ids have
   commas between them and no spaces.

The next rollout gives it to the API as `AUTH_ADMIN_CLIENT_IDS`: a merge to `main` that changes the API, or the workflow
**Deploy Hetzner Controller** with the action `rollout`. The new build checks the list before anything stops.

The secret is the whole list: an administrator that is no longer in it is one no more after the next rollout. Without
the secret a rollout leaves the server's administrators as they are, so removing the secret removes nobody. Do not put
`AUTH_ADMIN_CLIENT_IDS` in `/etc/rallar/api-v1.secrets.env`: that file overrides the other one, so a rollout stops when
the list there is a different one.

To check it, open **Room operations and recovery** in the console after the rollout and choose **Find rooms**. An
administrator gets the rooms and anyone else a refusal. The server also accepts an id that no account has, and then there
is no administrator.

An administrator can make accounts without a code, also while new accounts are closed. The bundled demo names are
refused as administrators.

## Block an account or close a room

An administrator can do both from a phone, in the browser console:

1. Open the console with the browser provider and sign in with the administrator's account.
2. Open **Advanced**.
3. To block an account, open **Player accounts**, type its username, confirm and choose **Block account**.
   The account is signed out everywhere and cannot sign in until **Unblock account**.
4. To close a room, open **Room operations and recovery**, enter its application and workspace, choose **Find rooms**
   and the room, confirm and choose **Close room**. This closes this room only: everyone leaves it, and it cannot be
   opened again. The other rooms of an event go on, and so does a tournament. The match of the closed room stops: when
   one of its two players withdraws the other one goes through, or the organizer cancels the tournament.

An administrator's own account cannot be blocked. To remove a guest, close the room.

## Help a player who forgot their password

1. Make sure that it is the player who asks: the code takes over the account.
2. In the browser console, signed in with the administrator's account, open **Advanced** and **Player accounts**.
3. Type the username and choose **Make a code**, then **Copy link**. Send the link to the player.

The player opens the link on any device, types a new password and signs in with it in the game, so you never know it.
**Copy code** gives the code alone, for a player to whom you talk: they open `https://<console>/password/` and type the
username and the code. A code works once, for one hour; a newer code replaces it. Setting the password signs the account
out everywhere. A blocked account stays blocked, and the page tells the player so.

A player who knows the current password changes it on the same page, without a code: **My current password**.

## When an administrator forgot the password

An administrator who knows the current password changes it as a player does. The account of an administrator gets no
code, so for a forgotten password another account becomes the only administrator for a while. It works from a phone.

1. Make a second account with the invitation code, in one of the games, and copy its id in the console
   ([Name the administrator](#name-the-administrator), step 2). An administrator you already have besides the first one
   will do.
2. Save the second account's id alone in the GitHub secret `RALLAR_API_ADMIN_CLIENT_IDS` and start **Deploy Hetzner
   Controller** with the action `rollout`. The first account keeps its id, and step 4 shows it.
3. Sign in to the console with the second account and make a code for the first account. Set the new password with it.
4. Sign in to the console with the first account, copy its id, save the full list in the secret and start the rollout
   again. The second account is no administrator any more unless the list names it.

## Delete a player's data

When a player asks for it, an administrator removes the account and what is stored about the person. It works from a
phone and needs no step on a server. **Nothing brings the account back.**

1. In the console, open **Advanced** and then **Player accounts**.
2. Type the username. Type it once more below, in **Type the username again to remove the account**.
3. Choose **Remove account for good**. If the connection breaks, choose **Continue the removal of** the player within
   an hour. Until it is finished the account is blocked, and the other actions of the panel wait.
4. If the console says **Send the removal again**, more than an hour has passed, someone else removed the account at the
   same time, or something still named it. Do step 2 and 3 once more.

What happens at once:

- The player is signed out everywhere and cannot sign in.
- The account, its devices, its friends and its personal documents are deleted, also its entry in the friends of others.
- The username and the account id beside the player's edits in documents shared with others are replaced by `removed account`.
- A code for a new password that was not used stops working.
- The devices that told the player about a turn in a room are forgotten.
- The player leaves the party, a search for a match and every room. A room the player owns goes to another member, first to one who helps to
  run it. When nobody can take it, it closes.
- If a room's own rules let nobody leave now, the console names the room. Close it as described above.

What goes later, by itself:

- The queue and its results, which hold the username too: after about a day.
- The history of rooms and players, which names the account id: after 90 days
  ([D1472](decisions/alm/d1472.md)). The console shows the date.
- Database copies, where they are set up: after 14 days ([D1471](decisions/alm/d1471.md)).

What stays:

- What the player wrote or drew in documents shared with others. The account id can still be inside an edit. If the text itself
  names the player, erase the document.
- The account id in tournament results, and in the stored rows of rooms the player was in. It looks like `user-…` and
  leads to no name.
- A weekly series and a running tournament that the player organized, with the account id. Nobody can change or cancel
  them afterwards, so ask the player to cancel them first if they should end.

Afterwards the username is free. Whoever registers it gets a new account with a new id, and nothing of the old one. An
administrator's own account is refused: take it out of the secret `RALLAR_API_ADMIN_CLIENT_IDS` first and let a rollout
finish. A guest has no account to remove; close the room.

Accounts of Relic Hunters are kept on its own game server, and this does not reach them.

## Replace the code

Change the GitHub secret and start **Deploy Hetzner Controller** with the action `rollout`. The old code stops working
with that rollout. Until then hosted test runs are refused when they make new users, because they already send the new
code. Accounts made with the old code stay valid, and nobody has to sign in again.

## When the code spreads

Replace it, which is enough in most cases. To close new accounts altogether, delete the GitHub secret, remove the
`AUTH_REGISTRATION_INVITATION_CODE` line from `/etc/rallar/api-v1.env` on the API host, and restart from the folder
with the controller scripts, which disconnects every player once:
`cd ~/rallar-controller && RALLAR_CONTROLLER_ROLE=api ./06-restart-controller.sh`. Hosted test runs cannot make users
then.

Both stop new accounts only: accounts that strangers already made keep working. Attempts are limited for each address
and name (`RALLAR_REGISTRATION_IP_RATE_LIMIT` and `RALLAR_REGISTRATION_USER_RATE_LIMIT`).
