# Sign-in and session

Signing in, what the sidebar shows about your session, changing your password, and the theme. How login is
protected is covered in [security.md](security.md).

## Signing in

![Login page in development mode](screenshots/01-login.png)

- Sign in with a username and password. The password is encrypted in the browser before it is sent.
- A wrong password shows *Invalid username or password*. **Five in a row lock the account for 15 minutes.** Too
  many attempts from one address are also refused for a while.
- When a session expires, you come back here with a notice.
- In the **dev profile**, the page lists the seed accounts. Tap one to sign in. Production never shows this.

![Locked account](screenshots/15-login-locked.png)

## Your session in the sidebar

The bottom of the sidebar shows who you are and how you signed in:

| Field | Meaning |
|---|---|
| Name and role | `ADMIN` (can reveal Secrets and read runtime env) or `VIEWER` (read-only, Secrets masked) |
| Signed in | How long ago, from which IP (`localhost` for loopback), and which browser and OS. Hover for the exact time |
| Previous | Your previous successful sign-in and its IP |
| Password | When your password was last set |
| Idle limit | Idle timeout, 30 minutes by default |
| ⚠ failed attempts | Wrong passwords on *your* account since your previous sign-in |

## Settings

Sidebar → **Settings** opens a dialog with two tabs: **Sign-in details** and **Change password**.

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

The sidebar shows the short version.

## Theme

The **Dark / Light** switch is in the sidebar, above *Settings*, and at the top right of the login page.
Your browser remembers the choice. Until you pick one, Red Skull follows your OS setting.

| Login | Landing page |
|---|---|
| ![Login page in the light theme](screenshots/16-theme-light-login.png) | ![Landing page in the light theme](screenshots/17-theme-light-dashboard.png) |

*See also:* [security.md](security.md) · [configuration.md](configuration.md#users-and-the-database)
