import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9333;
const OUT = "C:/Users/RAWLS/OneDrive/Desktop/Drips Work/StagePay/submission-assets/video/work";
const PROFILE = path.join(OUT, "chrome-capture-profile");
const URL = "http://localhost:63731/";

const DISCOVERY =
  '{"version":1,"contractId":"CBX3GWSTSKUXKVY4T3BWBTJJ637U7FS2X2PKGNXLOA6QTA2VQRA5UDKB","networkPassphrase":"Test SDF Network ; September 2015","agreements":[{"id":"2","source":"manual","discoveredAt":"2026-12-27T22:25:53.680Z"}],"lastScannedLedger":null,"updatedAt":"2026-12-27T22:25:53.680Z"}';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForJson(url, tries = 60) {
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
    "about:blank",
  ],
  { stdio: "ignore" },
);

await waitForJson(`http://127.0.0.1:${PORT}/json/version`);

const target = await (
  await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, {
    method: "PUT",
  })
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
  if (res.exceptionDetails) {
    throw new Error("Eval failed: " + JSON.stringify(res.exceptionDetails));
  }
  return res.result?.value;
}
async function cleanOverlays() {
  await evaluate(`document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()); 'ok'`);
}
async function shot(name, clip) {
  await cleanOverlays();
  const params = { format: "png", captureBeyondViewport: false };
  if (clip) params.clip = clip;
  const res = await send("Page.captureScreenshot", params);
  writeFileSync(path.join(OUT, name), Buffer.from(res.data, "base64"));
  console.log("wrote", name);
}
async function waitForText(text, tries = 80) {
  for (let i = 0; i < tries; i++) {
    const has = await evaluate(
      `document.body && document.body.innerText.includes(${JSON.stringify(text)})`,
    );
    if (has) return true;
    await sleep(250);
  }
  throw new Error("Timed out waiting for text: " + text);
}

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", {
  width: 1920,
  height: 1080,
  deviceScaleFactor: 1,
  mobile: false,
});

await send("Page.navigate", { url: URL });
await sleep(4000);
await evaluate(
  `localStorage.setItem('stagepay:agreement-discovery:v1', ${JSON.stringify(
    DISCOVERY,
  )}); 'stored'`,
);
await send("Page.reload", { ignoreCache: true });
await sleep(5000);
await waitForText("Agreement workspace");

// Select Agreement #2 in the list so the detail panel loads.
await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('button')];
  const item = buttons.find((b) => b.innerText.includes('No summary stored') || b.innerText.includes('Imported'));
  if (item) { item.click(); return 'clicked'; }
  return 'not-found';
})()`);
await waitForText("GCDF77...I33R", 120);
await sleep(1200);

// Scene: overview (top)
await evaluate(`window.scrollTo(0, 0); 'ok'`);
await sleep(800);
await shot("ui-overview.png");

// Scene: create agreement (section top)
await evaluate(`(() => {
  const el = document.getElementById('create-agreement');
  if (!el) return 'no-el';
  const y = el.getBoundingClientRect().top + window.scrollY - 24;
  window.scrollTo(0, y);
  return 'ok';
})()`);
await sleep(800);
await shot("ui-create.png");
await shot("ui-create-zoom.png", { x: 520, y: 110, width: 1200, height: 675, scale: 1.6 });

// Scene: create agreement form fields (a little lower)
await evaluate(`window.scrollBy(0, 360); 'ok'`);
await sleep(800);
await shot("ui-create-fields.png");

// Scene: agreements workspace
await evaluate(`(() => {
  const el = document.getElementById('agreements');
  if (!el) return 'no-el';
  const y = el.getBoundingClientRect().top + window.scrollY - 24;
  window.scrollTo(0, y);
  return 'ok';
})()`);
await sleep(900);
await shot("ui-agreements.png");

// Scene: agreements workspace detail (a little lower)
await evaluate(`window.scrollBy(0, 320); 'ok'`);
await sleep(800);
await shot("ui-agreements-detail.png");

// Scene: milestone details
const foundMilestone = await evaluate(`(() => {
  const nodes = [...document.querySelectorAll('h2, h3, p, div')];
  const heading = nodes.find((n) => n.children.length === 0 && n.textContent.trim() === 'Milestones');
  if (!heading) return 'not-found';
  const card = heading.closest('section, .rounded-card, div');
  const y = heading.getBoundingClientRect().top + window.scrollY - 140;
  window.scrollTo(0, y);
  return 'ok:' + (card ? card.tagName : 'none');
})()`);
console.log("milestone:", foundMilestone);
await sleep(900);
await shot("ui-milestone.png");
// ui-milestone-zoom.png is cropped from ui-milestone.png with ffmpeg afterward.

console.log("capture complete");
ws.close();
chrome.kill();
