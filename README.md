# BrowseX

BrowseX is a browser interface hosted on GitHub Pages, backed by a real Chromium browser service.

## Architecture
- GitHub Pages serves the static browser interface.
- The Node.js service in `server/` runs real headless Chromium using Playwright.
- The page is streamed to BrowseX over WebSocket; mouse, keyboard and navigation events are sent back to Chromium.
- CAPTCHA and sign-in challenges are shown in the remote browser. The user completes them manually.

## Deploy the browser engine
1. Deploy this repository to Railway as a Docker service (the included `Dockerfile`).
2. Add a persistent volume mounted at `/data`.
3. Set these variables:
   - `BROWSEX_API_KEY`: a long random secret (keep it private).
   - `ALLOWED_ORIGINS`: `https://flexworks-lab.github.io`
   - `BROWSER_DATA_DIR`: `/data/profiles`
   - `MAX_SESSIONS`: `3` (increase only after checking memory capacity).
4. Generate a public domain for port `3000`.
5. In BrowseX, open Settings and enter the service URL and API key.

Do not publish the API key in this repository or in a public issue.

## Important
This is a remote browser, not an iframe proxy. It can display sites that prohibit iframe embedding because Chromium loads them as normal top-level pages. CAPTCHA is not bypassed or solved automatically; it remains interactive for the user. Some services, including Google, may still apply their own security checks to remote or unusual sign-in sessions.
