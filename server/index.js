import express from "express";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { chromium } from "playwright";

const app = express();
app.use(express.json({ limit: "1mb" }));\napp.use((req, res, next) => {\n  const origin = req.headers.origin;\n  if (origin && originAllowed(origin)) {\n    res.setHeader("Access-Control-Allow-Origin", origin);\n    res.setHeader("Vary", "Origin");\n    res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-browsex-key");\n    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");\n  }\n  if (req.method === "OPTIONS") return res.sendStatus(204);\n  next();\n});
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.BROWSEX_API_KEY;
const ORIGINS = (process.env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
const DATA_DIR = process.env.BROWSER_DATA_DIR || "/data/profiles";
const sessions = new Map();

function authorized(req) {
  if (!API_KEY) return false;
  const key = req.headers["x-browsex-key"] || req.query.key;
  return typeof key === "string" && key.length === API_KEY.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(API_KEY));
}
function originAllowed(origin) {
  if (!origin) return true;
  return ORIGINS.length === 0 || ORIGINS.includes(origin);
}
function requireAuth(req, res, next) {
  if (!originAllowed(req.headers.origin)) return res.status(403).json({ error: "Origin not allowed." });
  if (!authorized(req)) return res.status(401).json({ error: "Add your BrowseX access key in Settings." });
  next();
}
function safeUrl(input) {
  const raw = String(input || "").trim();
  if (!raw) throw new Error("Enter a website or search.");
  if (/^(javascript|data|file):/i.test(raw)) throw new Error("That URL scheme is not supported.");
  let value = raw;
  if (!/^https?:\/\//i.test(value)) {
    value = /^[\w.-]+\.[a-z]{2,}(:\d+)?([/].*)?$/i.test(value)
      ? "https://" + value
      : "https://duckduckgo.com/?q=" + encodeURIComponent(value);
  }
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Only HTTP and HTTPS pages are supported.");
  return url.toString();
}
async function getSession(id) {
  const session = sessions.get(id);
  if (!session) throw new Error("Browser session not found. Create a new session.");
  return session;
}
app.get("/health", (_req, res) => res.json({ ok: true, name: "BrowseX Browser Engine", sessions: sessions.size }));
app.post("/api/sessions", requireAuth, async (req, res) => {
  try {
    if (sessions.size >= Number(process.env.MAX_SESSIONS || 5)) return res.status(429).json({ error: "Browser is busy. Try again later." });
    await fs.mkdir(DATA_DIR, { recursive: true });
    const id = crypto.randomUUID();
    const profileDir = path.join(DATA_DIR, id);
    const context = await chromium.launchPersistentContext(profileDir, {
      headless: true,
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"]
    });
    const pages = context.pages();
    const page = pages[0] || await context.newPage();
    const session = { id, context, activePage: page, sockets: new Set(), stream: null, closed: false };
    sessions.set(id, session);
    context.on("page", async page => { session.activePage = page; await broadcastTabs(session); });
    page.on("download", download => broadcast(session, { type: "download", filename: download.suggestedFilename() }));
    res.json({ id, websocket: "/ws/" + id, tabs: await tabList(session) });
  } catch (error) {
    res.status(500).json({ error: "Could not start Chromium: " + error.message });
  }
});
async function tabList(session) {
  return session.context.pages().map((p, index) => ({ index, url: p.url(), title: p.url() === "about:blank" ? "New tab" : p.url() }));
}
function broadcast(session, message) {
  const data = JSON.stringify(message);
  for (const ws of session.sockets) if (ws.readyState === WebSocket.OPEN) ws.send(data);
}
async function broadcastTabs(session) {
  broadcast(session, { type: "tabs", tabs: await tabList(session), active: session.context.pages().indexOf(session.activePage) });
}
async function activatePage(session, page) {
  session.activePage = page;
  await page.bringToFront();
  await broadcastTabs(session);
  await sendFrame(session);
}
async function sendFrame(session) {
  if (session.closed || !session.activePage || session.activePage.isClosed()) return;
  try {
    const page = session.activePage;
    const image = await page.screenshot({ type: "jpeg", quality: 65, timeout: 5000 });
    const meta = JSON.stringify({ type: "frame", width: page.viewportSize()?.width || 1440, height: page.viewportSize()?.height || 900 });
    for (const ws of session.sockets) if (ws.readyState === WebSocket.OPEN) {
      ws.send(meta);
      ws.send(image, { binary: true });
    }
  } catch {}
}
async function handleCommand(session, msg) {
  const page = session.activePage;
  switch (msg.action) {
    case "navigate": if (msg.url === "about:blank") { await page.goto("about:blank"); } else { await page.goto(safeUrl(msg.url), { waitUntil: "domcontentloaded", timeout: 45000 }); } break;
    case "back": await page.goBack({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {}); break;
    case "forward": await page.goForward({ waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {}); break;
    case "reload": await page.reload({ waitUntil: "domcontentloaded", timeout: 30000 }); break;
    case "newTab": { const p = await session.context.newPage(); await activatePage(session, p); break; }
    case "switchTab": { const p = session.context.pages()[Number(msg.index)]; if (p) await activatePage(session, p); break; }
    case "closeTab": { const pages = session.context.pages(); if (pages.length > 1) { const p = pages[Number(msg.index)]; if (p) await p.close(); session.activePage = session.context.pages()[Math.max(0, Number(msg.index) - 1)]; await activatePage(session, session.activePage); } break; }
    case "click": await page.mouse.click(Number(msg.x), Number(msg.y), { button: msg.button || "left" }); break;
    case "move": await page.mouse.move(Number(msg.x), Number(msg.y)); break;
    case "scroll": await page.mouse.wheel(Number(msg.dx || 0), Number(msg.dy || 0)); break;
    case "type": await page.keyboard.insertText(String(msg.text || "").slice(0, 5000)); break;
    case "key": await page.keyboard.press(String(msg.key || "Enter").slice(0, 30)); break;
    case "resize": await page.setViewportSize({ width: Math.max(320, Math.min(2560, Number(msg.width) || 1440)), height: Math.max(240, Math.min(1600, Number(msg.height) || 900)) }); break;
    case "tabs": await broadcastTabs(session); break;
    default: throw new Error("Unsupported browser action.");
  }
  await broadcastTabs(session);
  await sendFrame(session);
}
server.on("upgrade", async (req, socket, head) => {
  const origin = req.headers.origin;
  const url = new URL(req.url, "http://localhost");
  const id = url.pathname.split("/").pop();
  const key = url.searchParams.get("key") || "";
  if (!originAllowed(origin) || !API_KEY || key.length !== API_KEY.length || !crypto.timingSafeEqual(Buffer.from(key), Buffer.from(API_KEY))) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n"); socket.destroy(); return;
  }
  const session = sessions.get(id);
  if (!session) { socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => {
    session.sockets.add(ws);
    ws.on("message", async raw => {
      try { const msg = JSON.parse(raw.toString()); await handleCommand(session, msg); }
      catch (error) { ws.send(JSON.stringify({ type: "error", message: error.message })); }
    });
    ws.on("close", () => session.sockets.delete(ws));
    ws.send(JSON.stringify({ type: "connected", tabs: await tabList(session), active: session.context.pages().indexOf(session.activePage) }));
    sendFrame(session);
    if (!session.stream) session.stream = setInterval(() => sendFrame(session), 350);
  });
});
app.delete("/api/sessions/:id", requireAuth, async (req, res) => {
  const session = sessions.get(req.params.id);
  if (!session) return res.json({ ok: true });
  session.closed = true;
  if (session.stream) clearInterval(session.stream);
  for (const ws of session.sockets) ws.close();
  await session.context.close().catch(() => {});
  sessions.delete(req.params.id);
  res.json({ ok: true });
});
server.listen(PORT, "0.0.0.0", () => console.log("BrowseX browser engine listening on " + PORT));
