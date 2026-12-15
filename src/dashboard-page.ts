import { createHash } from "node:crypto"

// The local pairing page. It is served by `dashboard-listener.ts` and talks only
// to that listener's pairing endpoints. It reads no Session, history or catalog
// data: at this slice the status endpoint answers "paired, catalog unavailable".
//
// Credential rules (ARD-021): the bearer lives in one closure variable of the
// page script. It is never written to the DOM, URL, cookies, Web Storage or
// history state, and every request carries it only in the Authorization header.

const style = String.raw`
*{box-sizing:border-box}
body{margin:0;background:#faf9f4;color:#172e39;font:16px/1.5 system-ui,sans-serif}
a{color:#146454;text-underline-offset:4px}
button{font:inherit;cursor:pointer}
:focus-visible{outline:3px solid #ac470c;outline-offset:3px}
header :focus-visible{outline-color:#fffdf4}
.skip{position:absolute;top:-120px;left:8px;background:#fff;color:#172e39;padding:10px;z-index:5}
.skip:focus{top:8px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px;padding:14px 3%;background:#142f3c;color:#fffdf4}
.logo{font:bold 29px Georgia,serif;letter-spacing:-1.3px;display:flex;align-items:center;gap:12px}
.logo svg{width:38px}
.descriptor{border-left:1px solid #78919a;padding-left:24px;font-size:14px}
.pairing{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-left:auto;font-size:14px}
[hidden]{display:none!important}
.pairing b{font-weight:700}
.pairing small{color:#f7d6a5;font-size:13px;max-width:34ch}
button{min-height:44px;min-width:44px;padding:8px 20px;border-radius:4px;border:2px solid #142f3c;background:#142f3c;color:#fffdf4;font-weight:650}
button:hover{background:#1e4456}
button.quiet{background:#faf9f4;color:#142f3c}
button.quiet:hover{background:#e2e6df}
header button{background:transparent;color:#fffdf4;border-color:#fffdf4}
header button:hover{background:#27495a}
button[aria-disabled=true]{background:#efefe7;color:#53656b;border-style:dashed;cursor:not-allowed}
main{max-width:760px;margin:0 auto;padding:34px clamp(20px,4vw,56px) 80px;overflow-wrap:anywhere}
h1,h2,p,dl,dd{margin:0}
h1{font:normal clamp(31px,3.2vw,44px)/1.16 Georgia,serif;letter-spacing:-.035em;margin:9px 0 14px}
h2{font:normal 24px/1.2 Georgia,serif;margin:0 0 10px}
.label,dt{font:bold 11px/1.6 ui-monospace,monospace;letter-spacing:1.5px;text-transform:uppercase;color:#53656b}
.intro{max-width:68ch;color:#41575c;margin-bottom:20px}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
.paper{border:1px solid #c6cec6;border-top:3px solid #316960;background:#fffef9;padding:20px 22px;margin:18px 0}
dl{display:grid;gap:14px;margin:14px 0}
dd{font:600 16px/1.4 ui-monospace,monospace}
#comparison{display:block;background:#f0f2eb;border-radius:4px;padding:10px 14px;font-size:clamp(16px,5.2vw,30px);letter-spacing:.08em;user-select:all}
#origin{display:block;background:#f0f2eb;border-radius:4px;padding:10px 14px}
.notice{padding:13px 16px;margin:0 0 22px;border-left:3px solid #728988;background:#eff0e9}
.notice.warn{border-color:#b35425;background:#faeee2;color:#973b17}
.notice.ok{border-color:#287660;background:#e7f0e8;color:#125941}
.note{color:#53656b;margin-top:10px}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media(max-width:760px){.descriptor{display:none}.logo{font-size:24px}.logo svg{width:29px}.pairing{margin-left:0}main{padding:22px 16px}.paper{padding:16px}}
@media(forced-colors:active){button{border:2px solid ButtonText}button[aria-disabled=true]{border-style:dashed}.notice{border:2px solid CanvasText}}
`

const script = String.raw`
;(() => {
"use strict"
const $ = id => document.getElementById(id)
const el = {
  bar: $("pairing-bar"), disconnect: $("disconnect"), notice: $("notice"), announce: $("announce"),
  unpaired: $("view-unpaired"), pair: $("pair"),
  waiting: $("view-waiting"), comparison: $("comparison"), origin: $("origin"), cancel: $("cancel"),
  paired: $("view-paired"), retry: $("retry"), catalogNote: $("catalog-note"),
  unverified: $("view-unverified"), retryUnverified: $("retry-unverified"), unverifiedNote: $("unverified-note"),
  label: $("pairing-label"),
}
const headings = { unpaired: $("h-unpaired"), waiting: $("h-waiting"), paired: $("h-paired"), unverified: $("h-unverified") }
const titles = { unpaired: "Pair this tab", waiting: "Check your desktop", paired: "Paired", unverified: "Pairing not confirmed" }
const retries = [el.retry, el.retryUnverified]
const reopen = "Reopen " + location.origin + "/ from this computer while Loom is running."

// "paired" is shown only while Loom's last answer confirmed this credential.
// "unverified" keeps the credential but claims nothing until a check succeeds.
let state = "unpaired" // unpaired | requesting | waiting | paired | unverified
let token = ""         // bearer credential: this closure only, never stored or displayed
let attempt = null     // the pairing request in flight, if any
let checking = ""      // token whose status check is in flight

// Every message is announced; quiet ones are not repeated on screen because the
// view itself already shows them.
function say(text, kind, quiet) {
  el.announce.textContent = text
  el.notice.textContent = quiet ? "" : text
  el.notice.className = "notice " + (kind || "")
  el.notice.hidden = quiet || !text
}

function viewOf(name) { return name === "requesting" ? "unpaired" : name }

// Focus goes where the caller says; failing that, a focus that sat inside the
// view being replaced moves to the new view's heading rather than being lost.
function show(next, focus) {
  const view = viewOf(next)
  const left = viewOf(state)
  const focusWasInside = view !== left && !!document.activeElement && el[left].contains(document.activeElement)
  state = next
  el.unpaired.hidden = view !== "unpaired"
  el.waiting.hidden = view !== "waiting"
  el.paired.hidden = view !== "paired"
  el.unverified.hidden = view !== "unverified"
  if (view !== "waiting") el.comparison.textContent = ""
  el.bar.hidden = view !== "paired" && view !== "unverified"
  el.label.textContent = view === "paired" ? "Paired" : "Pairing unconfirmed"
  el.pair.setAttribute("aria-disabled", String(next === "requesting"))
  document.title = titles[view] + " · Loom Ltd."
  if (focus) focus.focus()
  else if (focusWasInside) headings[view].focus()
}

// Resolves with { status, data, failure }. Status 0 means no HTTP answer:
// failure is "timeout" or "network" (an abort by this page is told apart by
// the caller, which has already moved on).
async function post(path, body, options) {
  const settings = options || {}
  const controller = settings.controller || new AbortController()
  const headers = { "Content-Type": "application/json", "X-Loom-Pairing": "1" }
  if (settings.bearer) headers.Authorization = "Bearer " + settings.bearer
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, settings.timeout || 10000)
  try {
    const response = await fetch(path, {
      method: "POST", headers, body: JSON.stringify(body), signal: controller.signal, keepalive: !!settings.keepalive,
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    })
    // A body that is not JSON is reported by the caller as an unexpected answer.
    const data = await response.json().catch(() => null)
    return { status: response.status, data, failure: "" }
  } catch (error) {
    return { status: 0, data: null, failure: timedOut ? "timeout" : "network" }
  } finally {
    clearTimeout(timer)
  }
}

const isHex = (value, min, max) => typeof value === "string" && value.length >= min && value.length <= max && /^[a-f0-9]+$/.test(value)
const noAnswer = result => (result.failure === "timeout" ? "Loom didn't answer in time. " : "Loom's local site couldn't be reached. ") + reopen

function setNote(text) {
  el.catalogNote.textContent = text
  el.unverifiedNote.textContent = text
}

function stopPairing() {
  const current = attempt
  attempt = null
  if (current) current.controller.abort()
}

function notPaired(reason) {
  stopPairing()
  show("unpaired", el.pair)
  say("This tab wasn't paired. " + reason, "warn")
}

async function pair() {
  if (state !== "unpaired") return
  const current = { controller: new AbortController() }
  attempt = current
  show("requesting")
  say("Requesting a comparison value…")
  const issued = await post("/pair/challenge", {}, { controller: current.controller })
  if (attempt !== current) return
  if (issued.status === 0) return notPaired(noAnswer(issued))
  if (issued.status === 503) return notPaired("Desktop confirmation isn't available on this installation, so Loom can't pair this tab. You can leave this page or try again once it is available.")
  if (issued.status === 429) return notPaired("Another pairing request is in progress or was just made. Wait a moment, then try again.")
  const challenge = issued.data && issued.data.challenge
  const comparison = issued.data && issued.data.comparison
  if (issued.status !== 200 || !isHex(challenge, 64, 64) || !isHex(comparison, 16, 64)) {
    return notPaired("Loom gave an unexpected answer (status " + issued.status + ").")
  }
  el.comparison.textContent = comparison
  el.origin.textContent = location.origin
  show("waiting", headings.waiting)
  say("Waiting for approval on this computer. Compare the value and address shown there with this page.", "", true)
  const confirmed = await post("/pair/confirm", { challenge }, { controller: current.controller, timeout: 90000 })
  if (attempt !== current) return
  if (confirmed.status === 0) return notPaired(noAnswer(confirmed))
  if (confirmed.status === 403) return notPaired("The desktop request was declined, cancelled, expired or didn't match.")
  if (confirmed.status === 429) return notPaired("Loom has too many active pairings. Disconnect another tab, then try again.")
  const bearer = confirmed.data && confirmed.data.token
  if (confirmed.status !== 200 || !isHex(bearer, 64, 64)) {
    return notPaired("The desktop confirmation could not be completed (status " + confirmed.status + "). If this computer can't show it, pairing isn't available.")
  }
  attempt = null
  token = bearer
  show("paired", headings.paired)
  await checkStatus()
}

function cancel() {
  if (state !== "waiting") return
  stopPairing()
  show("unpaired", el.pair)
  say("You cancelled the request. This tab wasn't paired.", "warn")
}

function ended(text) {
  token = ""
  stopPairing()
  show("unpaired", headings.unpaired)
  say(text, "warn")
}

async function checkStatus() {
  const used = token
  if (!used || checking === used) return
  checking = used
  for (const retry of retries) retry.setAttribute("aria-disabled", "true")
  setNote("Checking…")
  say("Checking the catalog…", "", true)
  const result = await post("/pair/status", {}, { bearer: used })
  if (checking === used) checking = ""
  if (token !== used) return
  for (const retry of retries) retry.setAttribute("aria-disabled", "false")
  if (result.status === 403) return ended("Pairing ended. Pair this tab again to continue.")
  if (result.status === 200 && result.data && result.data.paired === true && result.data.catalog === "unavailable") {
    setNote("Checked: still unavailable.")
    if (state !== "paired") show("paired")
    say("Paired. Catalog unavailable.", "ok", true)
    return
  }
  // Holding a credential is not the same as being paired: until Loom answers
  // again the tab says so, and only a definite 403 above ends the pairing.
  setNote("Last check failed.")
  if (state !== "unverified") show("unverified")
  say("Loom could not confirm this tab's pairing. " + (result.status === 0
    ? noAnswer(result)
    : "Loom gave an unexpected answer (status " + result.status + ").") + " Retry or disconnect.", "warn")
}

async function disconnect() {
  const used = token
  if (!used) return
  token = ""
  show("unpaired", headings.unpaired)
  say("Disconnecting…")
  const result = await post("/pair/disconnect", {}, { bearer: used })
  if (state !== "unpaired") return
  // 403 means Loom no longer holds this credential either.
  if (result.status === 200 || result.status === 403) say("Disconnected. This tab no longer holds a pairing.", "ok")
  else say("This tab discarded its pairing, but Loom could not confirm the disconnect. " + reopen, "warn")
}

// Best effort when the page goes away: revoke on the server too. The credential
// leaves with the page, so there is nobody left to report a failure to.
function leave() {
  const used = token
  token = ""
  stopPairing()
  if (used) void post("/pair/disconnect", {}, { bearer: used, keepalive: true })
}

el.pair.addEventListener("click", () => { void pair() })
el.cancel.addEventListener("click", cancel)
for (const retry of retries) retry.addEventListener("click", () => { void checkStatus() })
el.disconnect.addEventListener("click", () => { void disconnect() })
$("skip").addEventListener("click", event => { event.preventDefault(); $("main").focus() })
document.addEventListener("keydown", event => { if (event.key === "Escape") cancel() })
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && (state === "paired" || state === "unverified")) void checkStatus() })
window.addEventListener("pagehide", leave)
window.addEventListener("pageshow", event => {
  if (!event.persisted) return
  leave()
  show("unpaired", headings.unpaired)
  say("This page was restored from history, so its pairing ended. Pair this tab again to continue.", "warn")
})

show("unpaired")
say("")
})()
`

const mark = `<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="none" stroke="#a8d6bc" stroke-width="5" d="M4 4v21q0 10 10 10h21M13 4v19q0 3 4 3h18M22 4v13h13"/><path fill="none" stroke="#edaf77" stroke-width="5" d="M4 9h21q7 0 7 8v19M22 23v13M13 29v7"/></svg>`

const body = `<a class="skip" id="skip" href="#main">Skip to pairing</a>
<header>
<div class="logo">${mark}Loom Ltd.</div><span class="descriptor">Engineering journal</span>
<div class="pairing" id="pairing-bar" hidden><b id="pairing-label">Paired</b><button type="button" id="disconnect">Disconnect</button><small>Pairing belongs to this tab only. Reloading or opening another tab starts at Pair.</small></div>
</header>
<main id="main" tabindex="-1">
<p id="announce" class="sr" role="status"></p>
<p id="notice" class="notice" hidden></p>
<noscript><p class="notice warn">Pairing needs JavaScript. Turn it on for this page, then reload.</p></noscript>
<section id="view-unpaired" aria-labelledby="h-unpaired" hidden>
<p class="label">Local only</p>
<h1 id="h-unpaired" tabindex="-1">Pair this tab</h1>
<p class="intro">Pairing makes this browser tab your local reader for Loom's engineering journal on this computer. You confirm it in a separate request on the desktop. Pairing does not give the tab an agent's permissions, and it does not show any work by itself.</p>
<div class="actions"><button type="button" id="pair" aria-disabled="false">Pair</button></div>
</section>
<section id="view-waiting" aria-labelledby="h-waiting" hidden>
<p class="label">Waiting for approval</p>
<h1 id="h-waiting" tabindex="-1">Check your desktop</h1>
<p class="intro">A confirmation request should appear on this computer. Approve it only if it shows the same comparison value and address as below. If either differs, decline it. Approval happens only on the desktop. You don't need to type or remember anything, and the request expires in about a minute.</p>
<div class="paper"><dl><div><dt>Comparison value</dt><dd><code id="comparison"></code></dd></div><div><dt>Address</dt><dd><code id="origin"></code></dd></div></dl></div>
<div class="actions"><button type="button" id="cancel" class="quiet">Cancel</button></div>
</section>
<section id="view-paired" aria-labelledby="h-paired" hidden>
<p class="label">Paired</p>
<h1 id="h-paired" tabindex="-1">Paired</h1>
<div class="paper"><h2>Catalog unavailable</h2><p>This tab is paired, but Loom has no Sessions to show here. That does not mean there is no work.</p><p id="catalog-note" class="note"></p></div>
<div class="actions"><button type="button" id="retry" class="quiet" aria-disabled="false">Retry</button></div>
</section>
<section id="view-unverified" aria-labelledby="h-unverified" hidden>
<p class="label">Status unknown</p>
<h1 id="h-unverified" tabindex="-1">Pairing not confirmed</h1>
<div class="paper"><p>This tab still holds a pairing credential, but Loom did not confirm it just now. Loom may have stopped or restarted. Retry to check again. Disconnect discards this tab's credential; if Loom can't be reached it can't confirm that the pairing ended on its side.</p><p id="unverified-note" class="note"></p></div>
<div class="actions"><button type="button" id="retry-unverified" class="quiet" aria-disabled="false">Retry</button></div>
</section>
</main>`

const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`

// Exact-hash allowance for the one inline style and script block; nothing else
// may run, load or connect beyond this origin.
export const pairingPage = {
  html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Pair this tab · Loom Ltd.</title>
<style>${style}</style></head>
<body>
${body}
<script>${script}</script>
</body></html>`,
  contentSecurityPolicy: [
    "default-src 'none'",
    `script-src ${hash(script)}`,
    `style-src ${hash(style)}`,
    "connect-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; "),
} as const
