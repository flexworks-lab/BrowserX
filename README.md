# BrowserX

A browser-like experience that runs inside your browser, built as a static site and hosted with GitHub Pages.

## Features
- Multi-tab interface
- Address bar with URL and web search support
- Back, forward, reload, and home controls
- Local bookmarks and browsing history
- Responsive dark interface
- Keyboard shortcuts: Ctrl/⌘+L, Ctrl/⌘+T, Ctrl/⌘+W

## Important limitation
BrowserX uses an iframe to display websites. Many sites (including major search engines and sites with sign-in flows) block being embedded by external websites using browser security headers. Those sites cannot be forced to load in an iframe by a static GitHub Pages app. This is not a full browser engine or a proxy; use the external browser for blocked sites.

## Deploy
GitHub Actions deploys the repository root to GitHub Pages on every push to `main`. In repository Settings → Pages, select **GitHub Actions** as the build and deployment source if it is not already selected.

## Privacy
Bookmarks and history are stored in this browser's local storage on this device.

Deployment workflow is configured in `.github/workflows/pages.yml`.
