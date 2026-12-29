import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9337;
const OUT = path.join(os.tmpdir(), "stagepay-v2", "shots");
const PROFILE = path.join(os.tmpdir(), "stagepay-v2-exp-profile");
const RELEASE_TX = "281c8db08934dd9d648df7749ca64ea8f69ff6f17ff83a4ee1a40a18ca13fd2f";
const CONTRACT = "CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(url); if (res.ok) return await res.json(); } catch {}
    await sleep(250);
  }
  throw new Error("Chrome did not start");
}
mkdirSync(OUT, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });
const chrome = spawn(CHROME, ["--headless=new","--disable-gpu","--hide-scrollbars","--force-device-scale-factor=1","--window-size=1920,1080",`--remote-debugging-port=${PORT}`,`--user-data-dir=${PROFILE}`,"--no-first-run","--no-default-browser-check","--disable-extensions","about:blank"], { stdio: "ignore" });
await waitForJson(`http://127.0.0.1:${PORT}/json/version`);
const target = await (await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: "PUT" })).json();
const ws = new WebSocket(target.webSocketDebuggerUrl);
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (event) => { const msg = JSON.parse(event.data); if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result); } });
await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
function send(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) { const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (res.exceptionDetails) throw new Error("Eval failed: " + JSON.stringify(res.exceptionDetails)); return res.result?.value; }
async function shot(name) { await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); writeFileSync(path.join(OUT, name), Buffer.from(res.data, "base64")); console.log("wrote", name); }
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

await send("Page.navigate", { url: `https://stellar.expert/explorer/testnet/tx/${RELEASE_TX}` });
await sleep(11000);
console.log("headings", await evaluate(`(() => [...document.querySelectorAll('h1,h2,h3,h4,div')].filter(n => n.children.length === 0 && n.textContent.trim().length > 2 && n.textContent.trim().length < 40).map(n => n.textContent.trim()).filter((v, i, a) => a.indexOf(v) === i).slice(0, 80).join(' | '))()`));
console.log("scroll", await evaluate(`(() => { const n = [...document.querySelectorAll('*')].find((x) => x.children.length === 0 && /event/i.test(x.textContent.trim()) && x.textContent.trim().length < 30); if (!n) return 'no-events'; window.scrollTo(0, Math.max(0, n.getBoundingClientRect().top + window.scrollY - 80)); return n.textContent.trim(); })()`));
await sleep(1200);
await shot("07-stellar-expert-release-events.png");

await send("Page.navigate", { url: `https://stellar.expert/explorer/testnet/contract/${CONTRACT}` });
await sleep(12000);
console.log("contract text", await evaluate(`document.body.innerText.replace(/\\n+/g, ' | ').slice(0, 900)`));
await shot("08-stellar-expert-contract.png");

ws.close(); chrome.kill();
await sleep(500);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
process.exit(0);
