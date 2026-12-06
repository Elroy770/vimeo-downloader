# Vimeo Downloader — Server-Side Feature: Implementation Notes

> **Audience:** future AI agents / developers picking up this project.
> **Languages:** extension code is JS (Chrome MV3), server is Python 3.
> **Repo:** extension in `/home/opc/vimeo-downloader` (git `main`).

---

## 1. What this feature is

Original project: a Chrome extension ("Downloader for Vimeo") that detects
Vimeo players/embeds on any page and downloads video/audio/subtitles
**directly to the user's local machine** via `chrome.downloads`.

New feature (added in this session): **server-side download**.

- User opens any page containing a Vimeo embed (e.g. Ono Academic College
  course pages at `yedion.ono.ac.il`).
- Extension popup gains a "Server Download" section:
  - **Server URL** input (e.g. `http://100.127.120.1:18080`)
  - **Drive Folder** input (e.g. `ono/mechina/<COURSE>`)
  - Folder-browser UI (📁 button): list / navigate / create Drive folders
  - Buttons: *Download to Server (Video / Audio / Subtitles)*
- The request goes to a small Python HTTP server **on the user's own server**
  (`server.py`, port **18080**):
  1. Server downloads from Vimeo with `yt-dlp`.
  2. Server uploads the resulting file to Google Drive with `rclone copy`.
  3. Extension polls `GET /jobs/<id>` every 2 s and shows status.
- Drive layout target: `google_drive:ono/mechina/<course-folder>/…`
  (`ono/mechina` created during this session via `rclone mkdir`).

Server endpoints (`server.py`):

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | `{status, remote}` |
| GET | `/jobs`, `/jobs/<id>` | list / poll job status |
| POST | `/download` | body `{url, type, quality, drive_folder, cookies?}` → `{job_id}` |
| GET | `/drive-folders?path=<sub>` | list subfolder names under `ono/mechina[/<sub>]` |
| POST | `/create-folder` | body `{path}` → `rclone mkdir` |

Files changed:

- `server.py` (**new**, ~320 lines, stdlib only: `http.server`, `subprocess`)
- `popup.html` — server settings + folder browser markup
- `popup-enhanced.js` — server download logic, cookie extraction, folder browser
- `styles/popup-enhanced.css` — server section + folder browser styles
- `manifest.json` — **unchanged** (already had `<all_urls>` host permission
  and `cookies` permission, so server fetches + `chrome.cookies` work)

Commits (on `main`, pushed to `github.com/Elroy770/vimeo-downloader`):

1. `feb0f21` — initial server feature (server.py + popup UI)
2. `9199de4` — fix Vimeo URL extraction + folder browser UI
3. `7298207` — cookie support for authenticated downloads
4. `6a9ad3c` — fix Netscape cookie domain/tailmatch formatting

---

## 2. Infrastructure facts (this specific server)

- Host: Oracle Linux 9.8, aarch64, kernel UEK8 (`6.12.0-…el9uek.aarch64`),
  glibc 2.34. **Not relevant to this feature** except: the T3 Code binary
  problem from earlier sessions is a *separate, unrelated* issue.
- Server listens on `0.0.0.0:18080` (`server.py`, started manually in
  background; **not** a systemd service).
- Reachability:
  - `localhost:18080` — works on host.
  - `100.127.120.1:18080` (Tailscale IP of host, MagicDNS name `agent1`) —
    works from user's Mac **after opening port 18080 in local firewalld**
    (`firewall-cmd --add-port=18080/tcp`). The previous failure
    ("Failed to connect … Could not connect") was the *local* firewalld,
    **not** the OCI Security Group: Tailscale/WireGuard traffic is
    encapsulated in UDP/41641 and decrypted onto `tailscale0`, so it
    bypasses OCI Security Group TCP rules but still hits firewalld.
  - `10.0.0.x` (VNIC private IP) — requires OCI Security Group rule;
    deliberately **not** opened (don't expose this service publicly).
  - Suggested hardening (not done): `tailscale serve --bg http://localhost:18080`.
- Tools on host: `yt-dlp` (`~/.local/bin/yt-dlp`), `rclone` with remote
  `google_drive` (shared client_id, retirement notice in logs is harmless),
  system `python3` is **3.9** (yt-dlp warns "Support for Python 3.9 has been
  deprecated" — warning only, not the failure cause).
- SELinux is enabled on the host; Tailscale SSH may not work due to it
  (unrelated warning).

---

## 3. Error journey (in order) — read this before debugging

### Error 1 — `cannot execute binary file` (T3 Code, unrelated side-quest)

*Context only:* while testing, the assistant also worked on installing
**T3 Code** on this UEK8 host. Its Node SEA binary has a 22 MB `PT_NOTE`
segment; UEK8 rejects `PT_NOTE p_filesz > 4 MB` at execve. Binary-patching
`p_filesz` down breaks the SEA magic check; removing PT_NOTE breaks blob
discovery. **Conclusion: no binary patch works; T3 must run under a
non-UEK kernel (container/VM) or a rebuilt Node with fixed SEA format.**
Unrelated to Vimeo — don't conflate the two.

### Error 2 — yt-dlp: `Unsupported URL: https://yedion.ono.ac.il/…`

- Cause: extension initially sent the **page URL** (`currentTab.url`) to the
  server when `currentVideoInfo.videoUrl` was undefined.
- Fix (`9199de4`): build the URL from the detected video ID:
  `https://vimeo.com/${currentVideoInfo.id || currentVideoInfo.videoId}`,
  falling back to `embedUrl`/`iframeSrc`. The Ono page has a login wall, but
  the embedded Vimeo player is detectable by the content script regardless.

### Error 3 — yt-dlp: `The web client only works when logged-in. Use --cookies…`

- Video `1246479834` is authenticated/private (Ono-provisioned Vimeo).
- Fix (`7298207`): extension extracts `vimeo.com` cookies via
  `chrome.cookies.getAll({domain:"vimeo.com"})`, converts to Netscape
  cookies.txt format, sends as `cookies` in POST body. Server writes them to
  `<jobdir>/cookies.txt` and passes `--cookies` to yt-dlp.
  Prerequisite: **user must be logged into vimeo.com in the same Chrome
  profile** (the cookies are the session).

### Error 4 — `invalid Netscape format cookies file … AssertionError` (cookiejar)

- Symptom: Python `http.cookiejar` assert `domain_specified == initial_dot`
  failed; yt-dlp aborted before downloading.
- Cause: format mismatch — in Netscape format the domain must start with `.`
  **iff** tailmatch is `TRUE`. Original code always prefixed `.` but set
  tailmatch=`FALSE` for host-only cookies.
- Fix (`6a9ad3c`): set tailmatch from `c.hostOnly`; add/remove leading dot
  to match.

### Error 5 — CURRENT / UNRESOLVED: "עדיין לא עובד" (still not working)

User still cannot download after Error 4 fix. Likely candidates, in order:

1. **Extension not reloaded** — after each commit the user must press
   *Reload* on `chrome://extensions`; old popup code keeps running otherwise.
2. **Not logged into vimeo.com** in the browser profile running the
   extension (cookies empty → unauthenticated yt-dlp → Error 3 again).
3. **Cookie scope too narrow** — `getAll({domain:"vimeo.com"})` may miss
   cookies stored for subdomains (e.g. `.vimeo.com` vs `vimeo.com` host-only
   variants) or the `player.vimeo.com` domain used by embeds. Try
   `chrome.cookies.getAll({url:"https://vimeo.com/"})` plus explicit
   subdomain queries, or iterate known domains.
4. **Session cookies** (`expirationDate` undefined → expiry `0`) may be
   rejected/skipped by yt-dlp/cookiejar; consider filtering or using a
   far-future expiry.
5. **Server-side yt-dlp age** — system `yt-dlp` may be old relative to
   Vimeo's current player config; upgrade via `pip` binary in
   `~/.local/bin` if errors mention extractor issues.
6. **Ono embeds may use a Vimeo "OTT"/private-hosting config** where even a
   logged-in personal account lacks access — the *course portal* token,
   not vimeo cookies, may gate the video. In that case the extension's own
   local download path (which fetches with the page's context) works but
   the server path cannot, regardless of cookies.

**Next debugging step (do this first):** get the *exact* current error text
from the popup status line / server job message. It distinguishes cases
2/3 (yt-dlp auth errors) from 6 (Vimeo 403/not-found) from 1 (stale code).

---

## 4. How the pieces fit (for the next agent)

```
Chrome page (e.g. yedion.ono.ac.il course page)
  └─ content-enhanced.js  → detects Vimeo embed, posts videoInfo {id, embedUrl, …}
       └─ background-enhanced.js → caches info, popup reads it
            └─ popup-enhanced.js  (server section)
                 ├─ builds https://vimeo.com/<id>
                 ├─ chrome.cookies.getAll({domain:"vimeo.com"}) → Netscape text
                 └─ POST {serverUrl}/download {url,type,quality,drive_folder,cookies}
                      └─ server.py (port 18080, this host)
                           ├─ yt-dlp [--cookies cookies.txt] -f best… → /tmp/vimeo_downloads/<job>/
                           └─ rclone copy <jobdir> google_drive:ono/mechina/<drive_folder>
                 └─ polls GET /jobs/<id> every 2s → status line in popup
```

Notes:

- Server-side buttons are enabled purely on video detection
  (`updateDownloadActionAvailability`); they intentionally bypass the
  extension's license/activation checks (`hasDownloadAccess`). Local
  download buttons still require activation.
- Folder browser: `loadFolders(path)` calls
  `GET /drive-folders?path=…`; single click navigates in, double-click
  selects (fills Drive Folder input, saves, closes browser). Back button
  pops one path segment. `currentBrowsePath` is relative to `ono/mechina`;
  display prepends that prefix.
- `saveServerSettings()` persists `serverUrl`/`driveFolder` in
  `chrome.storage.local` on change/blur; loaded on popup open via
  `loadServerSettings()`.
- `DownloadJob.cookies` is kept in memory only (never returned by
  `to_dict()`), written to the per-job temp dir, and deleted with it.
  Cookies are session credentials — do not log them, do not commit them.
- Job temp dirs: `/tmp/vimeo_downloads/<job_id>/`, removed after upload.

---

## 5. Runbook

Start server (foreground or background):

```bash
cd /home/opc/vimeo-downloader && python3 server.py
# health check:
curl http://localhost:18080/health        # on host
curl http://100.127.120.1:18080/health    # via Tailscale from user's Mac
```

Test drive listing / creation:

```bash
curl "http://localhost:18080/drive-folders"
curl "http://localhost:18080/drive-folders?path=<COURSE>"
curl -X POST http://localhost:18080/create-folder \
  -H 'Content-Type: application/json' -d '{"path":"<COURSE>"}'
```

Manual download test (bypasses extension):

```bash
curl -X POST http://localhost:18080/download \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://vimeo.com/<id>","type":"video","drive_folder":"<COURSE>"}'
curl http://localhost:18080/jobs/<job_id>
```

After any extension code change: user must Reload the extension at
`chrome://extensions`, and must be logged into `vimeo.com` in that profile.
After any `server.py` change: restart the server process.

---

## 6. Open items / TODO

- [ ] Resolve Error 5 above (start by capturing the exact current error).
- [ ] Consider `tailscale serve` instead of raw `100.127.120.1:18080`.
- [ ] Consider a systemd unit for `server.py` (currently manual background).
- [ ] yt-dlp on host is old (Python 3.9 deprecation warnings); upgrade path
      untested against Vimeo extractor changes.
- [ ] Folder browser: no rename/delete; no display of files (folders only,
      via `rclone lsd`).
- [ ] Predefined base is `ono/mechina`; ynr-lessons (therapy courses from
      earlier sessions) is no longer the default — user may want ynr support
      back via the folder input (type the full relative path; note the
      server prepends `ono/mechina` unless the path handling is changed —
      currently `drive_folder` is appended to `ono/mechina`, so ynr paths
      would land nested. Fix if needed: treat leading `ono/mechina/` or a
      leading `/` specially.)
