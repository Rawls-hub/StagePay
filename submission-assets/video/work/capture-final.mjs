import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9339;
const OUT = "C:/Users/RAWLS/OneDrive/Desktop/Drips Work/StagePay/submission-assets/screenshots-final";
const PROFILE = path.join(os.tmpdir(), "stagepay-final-profile");
const URL = "http://127.0.0.1:63731/";
const M2_RELEASE_TX = "337d70505a2887120637ccefb4b7401d8d20b3a96c2cc09ce953acab8b0e6897";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitForJson(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try { const res = await fetch(url); if (res.ok) return await res.json(); } catch {}
    await sleep(250);
  }
  throw new Error("Chrome did not start: " + url);
}
mkdirSync(OUT, { recursive: true });
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });

const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--hide-scrollbars",
  "--force-device-scale-factor=1", "--window-size=1920,1080",
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  "--no-first-run", "--no-default-browser-check", "--disable-extensions",
  "about:blank",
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
async function shot(name) {
  await evaluate(`document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()); document.fonts.ready.then(() => 'ok')`);
  const res = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  writeFileSync(path.join(OUT, name), Buffer.from(res.data, "base64"));
  console.log("wrote", name);
}
async function waitForText(text, tries = 100) {
  for (let i = 0; i < tries; i++) {
    const has = await evaluate(`document.body && document.body.innerText.includes(${JSON.stringify(text)})`);
    if (has) return true;
    await sleep(250);
  }
  throw new Error("Timed out waiting for text: " + text);
}
async function scrollToId(id, offset) {
  return await evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); if (!el) return 'no-el'; window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - ${offset})); return 'ok'; })()`);
}
async function scrollToText(text, offset) {
  return await evaluate(`(() => { const n = [...document.querySelectorAll('h2,h3,p,div')].find((x) => x.children.length === 0 && x.textContent.trim() === ${JSON.stringify(text)}); if (!n) return 'no-el'; window.scrollTo(0, Math.max(0, n.getBoundingClientRect().top + window.scrollY - ${offset})); return 'ok'; })()`);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });

await send("Page.navigate", { url: URL });
await sleep(5000);
await waitForText("Agreement workspace");
await evaluate(`localStorage.removeItem('stagepay:agreement-discovery:v1'); 'cleared'`);
await send("Page.reload", { ignoreCache: true });
await sleep(4000);
await waitForText("Agreement workspace");
await waitForText("No agreements yet");

await evaluate(`(() => {
  const input = document.getElementById('import-agreement-id');
  if (!input) return 'no-input';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, '3');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed';
})()`);
await sleep(300);
await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.innerText.trim() === 'Import'); if (b) { b.click(); return 'clicked'; } return 'no-btn'; })()`);
await waitForText("Agreement 3", 100);
await sleep(1200);
await evaluate(`(() => { const b = [...document.querySelectorAll('#agreements button')].find((x) => x.innerText.includes('Imported') || x.innerText.includes('Discovered')); if (b) { b.click(); return 'selected'; } return 'no-item'; })()`);
await waitForText("Escrow accounting", 120);
await waitForText("Milestone 1", 120);
await sleep(1500);

console.log("state checks", await evaluate(`(() => { const t = document.body.innerText; return { completed: t.includes('Completed'), released: t.includes('Released'), pending: t.includes('Pending'), zeroEscrow: t.includes('0 XLM') || t.includes('0.0000000 XLM'), client: t.includes('GCDF77...I33R') }; })()`));

await scrollToId("overview", 0);
await sleep(900);
await shot("01-overview.png");

await scrollToId("create-agreement", 24);
await sleep(900);
await shot("02-create-agreement.png");

await scrollToId("agreements", 24);
await sleep(1000);
await shot("03-workspace-agreement-3.png");

await scrollToText("Escrow accounting", 130);
await sleep(900);
await shot("04-agreement-3-accounting.png");

await scrollToText("Milestones", 130);
await sleep(900);
await shot("05-agreement-3-milestones.png");

// Stellar Expert page for the Milestone 2 release transaction.
await send("Page.navigate", { url: `https://stellar.expert/explorer/testnet/tx/${M2_RELEASE_TX}` });
await sleep(12000);
await shot("08-stellar-expert-release-tx-milestone-2.png");

// Stellar Expert contract page with final 0 XLM balance.
await send("Page.navigate", { url: `https://stellar.expert/explorer/testnet/contract/CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB` });
await sleep(12000);
await shot("07-stellar-expert-contract.png");

ws.close();
chrome.kill();
await sleep(500);
try { rmSync(PROFILE, { recursive: true, force: true }); } catch {}
process.exit(0);
EOF