import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9335;
const OUT = "C:/Users/RAWLS/OneDrive/Desktop/Drips Work/StagePay/submission-assets/video/work";
const PROFILE = path.join(OUT, "chrome-render-profile");
const HTML = path.join(OUT, "video.html");
const FPS = 30;
const DURATION = 20.0;
const TOTAL = Math.round(FPS * DURATION); // 600

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(250);
  }
  throw new Error("Chrome did not start: " + url);
}

rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    "--window-size=1920,1080",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--allow-file-access-from-files",
    "about:blank",
  ],
  { stdio: "ignore" },
);

await waitForJson(`http://127.0.0.1:${PORT}/json/version`);

const target = await (
  await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })
).json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});
await new Promise((resolve, reject) => {
  ws.addEventListener("open", resolve);
  ws.addEventListener("error", reject);
});
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const res = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) throw new Error("Eval failed: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
async function captureJpeg() {
  const res = await send("Page.captureScreenshot", {
    format: "jpeg",
    quality: 93,
    optimizeForSpeed: true,
    captureBeyondViewport: false,
  });
  return Buffer.from(res.data, "base64");
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1920,
  height: 1080,
  deviceScaleFactor: 1,
  mobile: false,
});

await send("Page.navigate", { url: pathToFileURL(HTML).href });

// wait for ready
let ready = false;
for (let i = 0; i < 120; i++) {
  try {
    ready = await evaluate("window.__ready === true");
  } catch {}
  if (ready) break;
  await sleep(250);
}
if (!ready) {
  const err = await evaluate("window.__error || 'not ready'");
  throw new Error("Video page not ready: " + err);
}
console.log("video page ready");

const stillsMode = process.argv.includes("--stills");

if (stillsMode) {
  const dir = path.join(OUT, "stills");
  mkdirSync(dir, { recursive: true });
  const times = [0.7, 2.2, 4.2, 6.8, 8.6, 9.8, 11.8, 12.5, 14.4, 15.5, 17.4, 18.8];
  for (const t of times) {
    await evaluate(`window.__setTime(${t})`);
    await sleep(60);
    const buf = await captureJpeg();
    const name = `still_${t.toFixed(1).padStart(4, "0")}.jpg`;
    writeFileSync(path.join(dir, name), buf);
    console.log("wrote", name, buf.length);
  }
  ws.close();
  chrome.kill();
  process.exit(0);
}

const framesDir = path.join(OUT, "frames");
rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

const started = Date.now();
for (let f = 0; f < TOTAL; f++) {
  const t = f / FPS;
  await evaluate(`window.__setTime(${t})`);
  const buf = await captureJpeg();
  const name = `frame_${String(f).padStart(4, "0")}.jpg`;
  writeFileSync(path.join(framesDir, name), buf);
  if (f % 50 === 0) console.log(`frame ${f}/${TOTAL} t=${t.toFixed(2)} ${buf.length}b elapsed=${((Date.now() - started) / 1000).toFixed(1)}s`);
}
console.log("frames complete:", TOTAL, "in", ((Date.now() - started) / 1000).toFixed(1), "s");
ws.close();
chrome.kill();
