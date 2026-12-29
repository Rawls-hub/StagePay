import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9338;
const WORK = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(WORK, "video-v2.html");
const FRAMES = path.join(os.tmpdir(), "stagepay-v2", "frames");
const PROFILE = path.join(os.tmpdir(), "stagepay-v2-render-profile");
const FPS = 30;
const DURATION = 88.2;
const TOTAL = Math.round(FPS * DURATION);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(url); if (res.ok) return await res.json(); } catch {}
    await sleep(250);
  }
  throw new Error("Chrome did not start: " + url);
}

rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
  "--window-size=1920,1080", `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  "--no-first-run", "--no-default-browser-check", "--disable-extensions",
  "--allow-file-access-from-files", "about:blank",
], { stdio: "ignore" });

await waitForJson(`http://127.0.0.1:${PORT}/json/version`);
const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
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
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
function send(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
}
async function evaluate(expression) {
  const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error("Eval failed: " + JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}
async function captureJpeg() {
  const res = await send("Page.captureScreenshot", { format: "jpeg", quality: 94, optimizeForSpeed: true, captureBeyondViewport: false });
  return Buffer.from(res.data, "base64");
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: pathToFileURL(HTML).href });

let ready = false;
for (let i = 0; i < 120; i++) {
  try { ready = await evaluate("window.__ready === true"); } catch {}
  if (ready) break;
  await sleep(250);
}
if (!ready) throw new Error("Video page not ready");
const imgCheck = await evaluate(`[...document.querySelectorAll('img')].map((i) => [i.id, i.complete && i.naturalWidth > 0])`);
console.log("images", JSON.stringify(imgCheck));

const stills = process.argv.includes("--stills");
if (stills) {
  const dir = path.join(os.tmpdir(), "stagepay-v2", "v2-stills");
  mkdirSync(dir, { recursive: true });
  const times = [0.5, 5.0, 12.0, 19.0, 24.0, 31.0, 38.0, 47.0, 54.0, 62.0, 70.0, 74.5, 79.0, 83.0, 86.5];
  for (const t of times) {
    await evaluate(`window.__setTime(${t})`);
    await sleep(70);
    const buf = await captureJpeg();
    writeFileSync(path.join(dir, `still_${t.toFixed(1)}.jpg`), buf);
    console.log("still", t, buf.length);
  }
  ws.close(); chrome.kill();
  process.exit(0);
}

const started = Date.now();
for (let f = 0; f < TOTAL; f++) {
  const t = f / FPS;
  await evaluate(`window.__setTime(${t})`);
  const buf = await captureJpeg();
  writeFileSync(path.join(FRAMES, `frame_${String(f).padStart(4, "0")}.jpg`), buf);
  if (f % 150 === 0) console.log(`frame ${f}/${TOTAL} t=${t.toFixed(2)} elapsed=${((Date.now() - started) / 1000).toFixed(1)}s`);
}
console.log("frames complete", TOTAL, "in", ((Date.now() - started) / 1000).toFixed(1), "s");
ws.close(); chrome.kill();
await sleep(500);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
process.exit(0);
