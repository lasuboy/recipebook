# Security policy

## Supported versions

Security fixes go into the latest release only. The app can update itself from the
update page (click the version number in the footer), so please update before reporting.

| Version | Supported |
| --- | --- |
| Latest 1.x release | Yes |
| Older releases | No |

## Reporting a vulnerability

Please do not report vulnerabilities in public issues.

Use GitHub's private vulnerability reporting instead: open the repository's **Security**
tab and choose **Report a vulnerability**. Only the maintainer can see the report.

Please include:

- the version (shown in the footer) and how the app is run (standalone executable or
  `node app.js`, operating system)
- the steps to reproduce, and what an attacker gains
- a proof of concept, if you have one

This is a hobby project maintained by one person, so answers are best effort. The aim is
to confirm a report within a week and to publish a fix as a new release, crediting you in
the release notes unless you prefer otherwise.

## Threat model

The app is meant for a trusted home network and has no login by design. Some behavior
that would be a vulnerability elsewhere is intended here.

### In scope

- Anything an attacker **outside the home network** can do, for example through a web page
  that someone on the network opens: cross-site request forgery, cross-site scripting,
  or using the app to reach other devices.
- Getting around the update checks: the cross-site protection of `/update`, or the
  verification of an uploaded or downloaded executable.
- Getting around the protection of recipe import against private and local addresses
  (unless `IMPORT_ALLOW_PRIVATE` is set).
- Reading or writing files outside the app's own data, SQL injection, or running code
  through crafted recipe, import or API data.
- Leaking the `GITHUB_TOKEN` setting, for example to a download address.

### Out of scope

- Anyone who can reach the app can read and change all data and install a new version of
  the executable. This is documented; set `DISABLE_UPDATES=1` to turn off updating.
- Problems that need the app to be exposed to the internet, which the README advises
  against.
- Denial of service by someone on the home network.
- Vulnerabilities in development-only dependencies (such as the executable builder) that
  do not affect the running app or the released files.
