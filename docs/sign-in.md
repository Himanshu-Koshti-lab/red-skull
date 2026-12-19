# Sign-in and session

Signing in, what the profile menu shows about your session, changing your password, and the theme. How login is
protected is covered in [security.md](security.md).

## Signing in

![Login page in development mode](screenshots/01-login.png)

- Sign in with a username and password. The password is encrypted in the browser before it is sent.
- A wrong password shows *Invalid username or password*. **Five in a row lock the account for 15 minutes.** Too
  many attempts from one address are also refused for a while.
- When a session expires, you come back here with a notice.
- In the **dev profile**, the page lists the seed accounts. Tap one to sign in. Production never shows this.

![Locked account](screenshots/15-login-locked.png)

## Sign in with Heimdall

When Red Skull has a client secret at [Heimdall](https://github.com/Himanshu-Koshti-lab/heimdall), the login page
also shows **Sign in with Heimdall** under the password form. Both work side by side.

- The button sends you to Heimdall (OpenID Connect, authorization code with PKCE); you come back signed in.
- Your role comes from your Heimdall account id (`sub`): `REDSKULL_HEIMDALL_ADMINS` → `ADMIN`,
  `REDSKULL_HEIMDALL_VIEWERS` → `VIEWER`. Any other Heimdall account is refused, and the login page shows its id so
  an admin can add it.
- You are shown (and audited) under your Heimdall email. There is no Red Skull password, so **Change password** is
  hidden; change it at Heimdall.
- **Sign out** ends only the Red Skull session; you stay signed in to Heimdall, which asks "Continue as …?" next
  time.

Setup: register a confidential app `red-skull` at Heimdall (My apps) with the redirect URIs
`http://localhost:8091/login/oauth2/code/heimdall` (kind), `http://localhost:8090/...` and
`http://localhost:5173/...` (local), then `make heimdall-secret`. Settings in [configuration.md](configuration.md).

## Your session in the profile menu

Your avatar at the top right of the toolbar opens the profile menu. It shows who you are: your name, your role (`ADMIN` can reveal Secrets and read runtime
env; `VIEWER` is read-only with Secrets masked) and, when there were any, a ⚠ warning with the wrong passwords on
*your* account since your previous sign-in (click it for the details; the avatar has an amber dot meanwhile). The
menu also has the theme switch, **Settings** and **Sign out**, and closes on Escape or a click elsewhere. When and where you signed in, your previous
sign-in, when your password was set and the idle limit (30 minutes by default) are in **Settings → Sign-in
details**, so they are said once.

![Profile menu: name, role, theme, Settings, Sign out](screenshots/42-profile-menu.png)

## Settings

Profile menu → **Settings** opens a dialog with two tabs: **Sign-in details** and **Change password**.

### Change password

![Change password](screenshots/14-change-password.png)

Settings → **Change password**: enter your current password, then the new one twice.

- The new password needs at least 12 characters, must not contain your username, and must differ from the current one.
- A wrong current password counts towards the lockout.
- Both passwords are encrypted before they are sent, and the new one is stored as a bcrypt hash.

### Sign-in details

![Sign-in details panel](screenshots/13-signin-details.png)

Settings → **Sign-in details** (the tab it opens on) shows:

- this sign-in and the previous one
- failed attempts since the previous one
- when the password was set
- the lockout and rate-limit rules
- your last 10 events

The profile menu (top right) shows the short version.

## Theme

The **Dark / Light** switch is in the profile menu (your avatar, top right) and at the top right of the login page.
Your browser remembers the choice. Until you pick one, Red Skull follows your OS setting.

| Login | Landing page |
|---|---|
| ![Login page in the light theme](screenshots/16-theme-light-login.png) | ![Landing page in the light theme](screenshots/17-theme-light-dashboard.png) |

*See also:* [security.md](security.md) · [configuration.md](configuration.md#users-and-the-database)
