import { spawn } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PORT = 9334;
const ROOT = "C:/Users/RAWLS/OneDrive/Desktop/Drips Work/StagePay/submission-assets";
const OUT = path.join(ROOT, "screenshots-final");
const PROFILE = path.join(os.tmpdir(), "stagepay-clean-capture-profile");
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

const ONLY_DETAILS = process.env.ONLY_DETAILS === "1";
if (existsSync(OUT) && !ONLY_DETAILS) {
  throw new Error("Refusing to reuse existing output folder: " + OUT);
}
mkdirSync(OUT, { recursive: true });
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
  // Remove only the Next.js development indicator. Freebuff badge is absent
  // in direct headless Chrome. Keep the real Install Freighter control.
  await evaluate(
    `document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()); 'ok'`,
  );
}
async function shot(name) {
  await cleanOverlays();
  await evaluate(`document.fonts.ready.then(() => 'ok')`);
  const res = await send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  const p = path.join(OUT, name);
  writeFileSync(p, Buffer.from(res.data, "base64"));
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
async function scrollToId(id, offset) {
  return await evaluate(`(() => {
    const el = document.getElementById(${JSON.stringify(id)});
    if (!el) return 'no-el';
    const y = el.getBoundingClientRect().top + window.scrollY - ${offset};
    window.scrollTo(0, Math.max(0, y));
    return 'ok';
  })()`);
}
async function inViewport(text) {
  return await evaluate(`(() => {
    const nodes = [...document.querySelectorAll('*')].filter(
      (n) => n.children.length === 0 && n.textContent && n.textContent.trim() === ${JSON.stringify(text)}
    );
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    return nodes.some((n) => {
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw;
    });
  })()`);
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

// Select Agreement #2 so genuine contract data loads.
await evaluate(`(() => {
  const buttons = [...document.querySelectorAll('button')];
  const item = buttons.find((b) => b.innerText.includes('No summary stored') || b.innerText.includes('Imported'));
  if (item) { item.click(); return 'clicked'; }
  return 'not-found';
})()`);
await waitForText("GCDF77...I33R", 120);
await sleep(1400);

if (!ONLY_DETAILS) {
  // 1. Dashboard with illustrative sample-data disclaimer visible.
  await scrollToId("overview", 0);
  await sleep(800);
  console.log("dashboard checks", {
    badge: await inViewport("Illustrative sample data"),
    previewOnly: await inViewport("Preview only"),
  });
  await shot("01-dashboard.png");

  // 2. Create Agreement with Freighter requirement visible.
  await scrollToId("create-agreement", 24);
  await sleep(800);
  console.log("create checks", {
    walletRequired: await inViewport("Wallet required"),
    freighterNotice: await inViewport("Connect a Freighter wallet before creating an agreement."),
  });
  await shot("02-create-agreement.png");

  // 3. Agreements workspace with genuine Agreement #2 data.
  await scrollToId("agreements", 24);
  await sleep(900);
  console.log("workspace checks", {
    agreementHeader: await inViewport("Agreement 2"),
    status: await inViewport("Created"),
    resolver: await inViewport("GA6PHN...MFIJ"),
    milestone: await inViewport("Milestone 1"),
  });
  await shot("03-agreements-workspace.png");
}

// 4. Agreement #2 details: agreement summary, escrow accounting, and cancellation.
await send("Emulation.setDeviceMetricsOverride", {
  width: 1811,
  height: 1019,
  deviceScaleFactor: 1.06,
  mobile: false,
});
await sleep(1000);
console.log("details scroll", await evaluate(`(() => {
  const nodes = [...document.querySelectorAll('h2, h3, p, div')];
  const heading = nodes.find((n) => n.children.length === 0 && n.textContent.trim() === 'Escrow accounting');
  if (!heading) return 'not-found';
  const y = heading.getBoundingClientRect().top + window.scrollY - 130;
  window.scrollTo(0, y);
  return { headingTop: Math.round(heading.getBoundingClientRect().top), scrollY: Math.round(window.scrollY) };
})()`));
await sleep(900);
const detailLayout = await evaluate(`(() => {
  const create = document.getElementById('create-agreement');
  const agreements = document.getElementById('agreements');
  const overview = document.getElementById('overview');
  const cr = create.getBoundingClientRect();
  const ar = agreements.getBoundingClientRect();
  const or = overview.getBoundingClientRect();
  const text = document.body.innerText;
  return {
    overviewBottom: Math.round(or.bottom),
    agreementsTop: Math.round(ar.top),
    agreementsBottom: Math.round(ar.bottom),
    createTop: Math.round(cr.top),
    viewportHeight: window.innerHeight,
    viewportWidth: window.innerWidth,
    devicePixelRatio: window.devicePixelRatio,
    previousSectionAboveViewport: or.bottom <= 0,
    fullAgreementsInView: ar.top >= 0 && ar.bottom <= window.innerHeight,
    createBelowFold: cr.top >= window.innerHeight,
    hasResolver: text.includes('GA6PHN...MFIJ'),
    hasMilestone: text.includes('Milestone 1'),
    hasHash: text.includes('9f86d08188...b0f00a08'),
    hasInstallFreighter: text.includes('Install Freighter'),
    nextJsPortal: document.querySelectorAll('nextjs-portal').length,
  };
})()`);
console.log("detail checks", detailLayout);
await shot("04-agreement-details.png");

// 5. Lifecycle section: accounting, cancellation, and milestone details.
const lifecycleScroll = await evaluate(`(() => {
  const nodes = [...document.querySelectorAll('h2, h3, p, div')];
  const heading = nodes.find((n) => n.children.length === 0 && n.textContent.trim() === 'Milestones');
  if (!heading) return 'not-found';
  const y = heading.getBoundingClientRect().top + window.scrollY - 130;
  window.scrollTo(0, y);
  return 'ok';
})()`);
console.log("lifecycle scroll", lifecycleScroll);
await sleep(900);
const lifecycleChecks = await evaluate(`(() => {
  const text = document.body.innerText;
  return {
    hasAccounting: text.includes('Escrow accounting'),
    hasCancellation: text.includes('Cancellation'),
    hasMilestones: text.includes('Milestone 1'),
    hasRevisionFields: text.includes('Revision requested'),
    hasDisputeCopy: text.includes('Open a dispute'),
  };
})()`);
console.log("lifecycle checks", lifecycleChecks);
await shot("05-lifecycle-and-accounting.png");

console.log("capture complete");
ws.close();
chrome.kill();
await sleep(600);
try {
  rmSync(PROFILE, { recursive: true, force: true });
} catch {}
process.exit(0);
