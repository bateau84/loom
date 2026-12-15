import { createHash } from "node:crypto"

// The local Session catalog page (ADR-004, DS-004, DESIGN.md). It is served by
// `dashboard-listener.ts` and reads only that listener's two catalog routes.
// It shows neutral "Session N" labels and honest limits; no title, path, time,
// history or Action ever reaches it. Every label and handle is set with
// textContent and never interpreted as markup. Navigation state lives in
// history.state; the address stays "/" and carries no handle.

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
[hidden]{display:none!important}
.shell{display:grid;grid-template-columns:260px minmax(0,1fr);max-width:1650px;margin:0 auto;min-height:calc(100vh - 66px)}
.rail{background:#efefe7;border-right:1px solid #d8dcd4;padding:22px 16px 40px;position:sticky;top:0;align-self:start;max-height:100vh;overflow-y:auto}
.browse{display:none}
h1,h2,p,dl,dd,ul{margin:0}
ul{padding:0;list-style:none}
.label{font:bold 11px/1.6 ui-monospace,monospace;letter-spacing:1.5px;text-transform:uppercase;color:#53656b;margin-bottom:6px}
.rail a{display:block;min-height:44px;padding:9px 12px;border-left:4px solid transparent;text-decoration:none;font-size:15px}
.rail a:hover{background:#e3e7de}
.rail a.sel,.rail a[aria-current]{border-left-color:#146454;background:#d9e7dc;font-weight:700;text-decoration:underline;text-decoration-thickness:2px}
.rail h2{font:bold 14px/1.4 system-ui,sans-serif;margin:20px 0 4px;padding-left:16px}
.rail .note{padding-left:16px;margin:0 0 10px}
.rail ul[aria-busy=true]{opacity:.55}
.pager{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0 16px}
button{min-height:44px;min-width:44px;padding:8px 18px;border-radius:4px;border:2px solid #142f3c;background:#142f3c;color:#fffdf4;font-weight:650}
button:hover{background:#1e4456}
button.quiet{background:#faf9f4;color:#142f3c}
button.quiet:hover{background:#e2e6df}
button[aria-disabled=true]{background:#efefe7;color:#53656b;border-style:dashed;cursor:not-allowed}
main{padding:34px clamp(20px,4vw,56px) 80px;max-width:820px;overflow-wrap:anywhere}
h1{font:normal clamp(31px,3.2vw,44px)/1.16 Georgia,serif;letter-spacing:-.035em;margin:9px 0 14px}
h2.doc{font:normal 24px/1.2 Georgia,serif;margin:0 0 10px}
.intro{max-width:68ch;color:#41575c;margin-bottom:16px}
.note{color:#53656b;font-size:14px}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
.paper{border:1px solid #c6cec6;border-top:3px solid #316960;background:#fffef9;padding:20px 22px;margin:18px 0}
.paper p+p{margin-top:10px}
.notice{padding:13px 16px;margin:0 0 22px;border-left:3px solid #728988;background:#eff0e9}
.notice.warn{border-color:#b35425;background:#faeee2;color:#973b17}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
@media(max-width:1100px){.shell{grid-template-columns:220px minmax(0,1fr)}}
@media(max-width:760px){
.descriptor{display:none}.logo{font-size:24px}.logo svg{width:29px}
.shell{display:block}
.rail{border-right:0;border-bottom:1px solid #d8dcd4;padding:14px 16px;position:static;max-height:none;overflow:visible}
.browse{display:inline-block}
.rail.collapsed .rail-body{display:none}
.rail-body{margin-top:12px}
main{padding:22px 16px}.paper{padding:16px}
}
@media(forced-colors:active){button{border:2px solid ButtonText}button[aria-disabled=true]{border-style:dashed}.notice{border:2px solid CanvasText}.rail a.sel,.rail a[aria-current]{border-left:4px solid CanvasText}}
`

const script = String.raw`
;(() => {
"use strict"
const $ = id => document.getElementById(id)
const el = {
  rail: $("rail"), browse: $("browse"), project: $("project"), list: $("sessions"),
  prev: $("prev"), next: $("next"), coverage: $("coverage"), announce: $("announce"), main: $("main"),
  status: $("list-status"), back: $("back"), restart: $("restart"), retryDown: $("retry-unavailable"),
  sessionHeading: $("h-session"), downText: $("down-text"), changedText: $("changed-text"),
}
const views = {
  list: [$("view-list"), $("h-list"), "Sessions"],
  session: [$("view-session"), $("h-session"), ""],
  changed: [$("view-changed"), $("h-changed"), "This view changed"],
  down: [$("view-unavailable"), $("h-unavailable"), "Catalog unavailable"],
}
const HANDLE = /^[a-f0-9]{64}$/
const LABEL = /^Session [1-9][0-9]{0,8}$/
const COVERAGE = ["end-reached", "more-available", "scan-incomplete"]
const MAX_ROWS = 200
const reopen = "Reopen " + location.origin + "/ from this computer while Loom is running."

const epoch = (() => {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
})()
let nav = 0          // bumped by every navigation; answers for an older one are dropped
let current = null   // history state of the entry on screen
let model = { rows: [], continuation: null, coverage: "end-reached" }
let links = new Map()
let selected = ""
let busy = false

function say(text) {
  el.announce.textContent = ""
  el.announce.textContent = text
}

function listState(n, cont, trail, focus) {
  return { app: "loom-catalog", epoch, n, view: "list", cont, trail, focus: focus || "" }
}
function validState(state) {
  return !!state && state.app === "loom-catalog" && state.epoch === epoch && typeof state.n === "number" &&
    (state.view === "list" || state.view === "session")
}
function position(state) { return state.view === "session" ? state.list : state }

function show(name, focus) {
  for (const key of Object.keys(views)) views[key][0].hidden = key !== name
  document.title = (name === "session" ? el.sessionHeading.textContent : views[name][2]) + " · Loom Ltd."
  if (focus) focus.focus()
}

// At narrow widths the Sessions rail sits behind "Browse Sessions". Open state
// and the button's aria-expanded always change together, so a destination that
// focuses a Session link must open the rail first: a hidden link cannot take focus.
function setRail(open) {
  el.rail.classList.toggle("collapsed", !open)
  el.browse.setAttribute("aria-expanded", String(open))
}

function setBusy(on) {
  busy = on
  el.list.setAttribute("aria-busy", String(on))
  for (const button of [el.prev, el.next, el.retryDown, el.restart]) button.setAttribute("aria-disabled", String(on))
}

async function post(path, body) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 15000)
  try {
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Loom-Catalog": "1" },
      body: JSON.stringify(body), signal: controller.signal,
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    })
    const data = await response.json().catch(() => null)
    return { status: response.status, data, failure: "" }
  } catch (error) {
    return { status: 0, data: null, failure: timedOut ? "timeout" : "network" }
  } finally {
    clearTimeout(timer)
  }
}

const noAnswer = result => (result.failure === "timeout" ? "Loom didn't answer in time. " : "Loom's local site couldn't be reached. ") + reopen

function readPage(result) {
  const data = result.data
  if (result.status !== 200 || !data || typeof data !== "object") return null
  if (data.status === "unavailable") return { unavailable: true }
  if (data.status !== "ok" || !Array.isArray(data.rows) || data.rows.length > MAX_ROWS) return null
  if (!COVERAGE.includes(data.coverage)) return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && HANDLE.test(data.continuation))) return null
  const rows = []
  for (const row of data.rows) {
    if (!row || typeof row.handle !== "string" || typeof row.label !== "string" || !HANDLE.test(row.handle) || !LABEL.test(row.label)) return null
    rows.push({ handle: row.handle, label: row.label })
  }
  return { rows, continuation: data.continuation, coverage: data.coverage }
}

// A named problem state. The old rail is cleared: stale Sessions must not sit
// beside a message that says the view can't be trusted.
function problem(name, text) {
  setBusy(false)
  model = { rows: [], continuation: null, coverage: "end-reached" }
  selected = ""
  renderRows()
  el.prev.hidden = true
  el.next.hidden = true
  el.coverage.textContent = ""
  if (name === "down") el.downText.textContent = text
  else el.changedText.textContent = text
  say(views[name][2] + ". " + text)
  show(name, views[name][1])
}
const changed = () => problem("changed", "Sessions can come and go while Loom runs, so this page can no longer be trusted. Start again to read the current list.")

function renderRows() {
  links = new Map()
  el.list.replaceChildren()
  for (const row of model.rows) {
    const item = document.createElement("li")
    const link = document.createElement("a")
    link.href = "/"
    link.textContent = row.label
    if (row.handle === selected) { link.className = "sel"; link.setAttribute("aria-current", "true") }
    link.addEventListener("click", event => { event.preventDefault(); void openSession(row) })
    item.appendChild(link)
    el.list.appendChild(item)
    links.set(row.handle, link)
  }
}

function describe(page, state) {
  const count = page.rows.length
  const first = state.trail.length === 0
  const shown = count === 1 ? "1 Session" : count + " Sessions"
  if (page.coverage === "end-reached") {
    if (count === 0) return first ? "No Sessions found in this project. Loom read the list to its end." : "No more Sessions. Loom read the list to its end."
    return "Showing " + shown + ". Loom read the list to its end, but Sessions can change while it runs."
  }
  if (page.coverage === "more-available") return "Showing " + shown + ". More Sessions are available. This list is partial."
  return page.continuation
    ? (count === 0 ? "Loom read part of the list and found no Sessions yet. That does not mean this project has none. " : "Showing " + shown + ". ") +
      "Loom stopped reading before the end of the list. More Sessions may exist."
    : "Showing " + shown + ". Loom reached its limit for this list, so later Sessions can't be shown."
}

// Resolves true when the list is on screen. Any other outcome has already
// replaced the view with a named state; nothing is ever shown as empty unless
// Loom read the list to its end.
async function loadList(state, focus, move) {
  const mine = ++nav
  setBusy(true)
  el.status.hidden = false
  el.status.className = "notice"
  el.status.textContent = "Loading Sessions…"
  say("Loading Sessions…")
  const result = await post("/catalog/sessions", state.cont ? { continuation: state.cont } : {})
  if (mine !== nav) return false
  setBusy(false)
  if (result.status === 0) { problem("down", noAnswer(result)); return false }
  const page = readPage(result)
  if (!page) { problem("down", "Loom gave an unexpected answer (status " + result.status + ")."); return false }
  if (page.unavailable) {
    if (state.cont || state.trail.length) changed()
    else problem("down", "This OpenCode instance isn't providing its Session catalog right now. That does not mean there are no Sessions. Retry, or reopen this page after Loom has restarted.")
    return false
  }
  model = page
  renderRows()
  const text = describe(page, state)
  el.status.hidden = true
  el.coverage.textContent = text
  el.prev.hidden = state.trail.length === 0
  el.next.hidden = !page.continuation
  show("list")
  // Opening the site leaves focus at the top (skip link first); a reader's own
  // navigation moves it to where they were, or to the heading. The list is the
  // rail, so it is shown (not left collapsed from a Session view) before focus.
  if (move) {
    setRail(true)
    ;((focus && links.get(focus)) || views.list[1]).focus()
  }
  say(text)
  return true
}

async function openSession(row) {
  if (busy || !validState(current)) return
  const base = position(current)
  const mine = ++nav
  say("Opening " + row.label + "…")
  const result = await post("/catalog/session", { handle: row.handle })
  if (mine !== nav) return
  const data = result.data
  if (result.status === 0) { show("list"); el.status.hidden = false; el.status.className = "notice warn"; el.status.textContent = "Couldn't open " + row.label + ". " + noAnswer(result); links.get(row.handle).focus(); return }
  if (result.status !== 200 || !data || (data.status !== "ok" && data.status !== "unavailable") ||
      (data.status === "ok" && !(typeof data.label === "string" && data.label === row.label))) {
    problem("down", "Loom gave an unexpected answer (status " + result.status + ").")
    return
  }
  if (data.status === "unavailable") { changed(); return }
  // Remember which link opened the Session so Back can return focus to it.
  if (current.view === "list") history.replaceState({ ...current, focus: row.handle }, "")
  // "from" says what the previous history entry is, so Back to Sessions knows
  // whether the browser's own Back already reaches the list.
  current = { app: "loom-catalog", epoch, n: current.n + 1, view: "session", handle: row.handle, from: current.view, list: { cont: base.cont, trail: base.trail } }
  history.pushState(current, "")
  enterSession(row)
}

function enterSession(row) {
  selected = row.handle
  for (const [handle, link] of links) {
    link.className = handle === selected ? "sel" : ""
    if (handle === selected) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current")
  }
  el.sessionHeading.textContent = row.label
  setRail(false)
  show("session", el.sessionHeading)
  say(row.label + ". History isn't available for this Session yet.")
}

async function turn(direction) {
  if (busy || !validState(current)) return
  const base = position(current)
  const target = direction === "next"
    ? { cont: model.continuation, trail: [...base.trail, base.cont] }
    : { cont: base.trail[base.trail.length - 1], trail: base.trail.slice(0, -1) }
  if (target.cont === undefined) return
  const state = listState(current.n + 1, target.cont, target.trail, "")
  selected = ""
  if (!await loadList(state, "", true)) return
  current = state
  history.pushState(state, "")
  // A new page of Sessions: put focus on its first Session, not on the old control.
  const first = model.rows[0]
  if (first) links.get(first.handle).focus()
}

async function restart() {
  if (busy) return
  const state = listState((validState(current) ? current.n : 0) + 1, null, [], "")
  selected = ""
  if (!await loadList(state, "", true)) return
  current = state
  history.pushState(state, "")
}

// Back, Forward and restored pages: every destination is read again, so
// eligibility is rechecked before anything is redisplayed.
async function restore(state) {
  nav++
  if (!validState(state)) { changed(); return }
  current = state
  const base = position(state)
  const handle = state.view === "session" ? state.handle : ""
  selected = handle
  const ok = await loadList(listState(state.n, base.cont, base.trail, state.focus), handle ? "" : state.focus, true)
  if (!ok || !handle) return
  const row = model.rows.find(candidate => candidate.handle === handle)
  if (!row) { changed(); return }
  const mine = ++nav
  const result = await post("/catalog/session", { handle })
  if (mine !== nav) return
  if (result.status === 200 && result.data && result.data.status === "ok" && result.data.label === row.label) enterSession(row)
  else changed()
}

// "Back to Sessions" always lands on the Session list. When the previous history
// entry is that list, the browser's own Back is exactly that and keeps history
// tidy. When the reader moved between Sessions through the rail, the previous
// entry is another Session, so the list becomes a new destination instead and
// the browser's Back and Forward keep their ordinary order.
async function goBack() {
  if (busy || !validState(current) || current.view !== "session") return
  if (current.from === "list") { history.back(); return }
  const base = position(current)
  const state = listState(current.n + 1, base.cont, base.trail, current.handle)
  selected = ""
  if (!await loadList(state, current.handle, true)) return
  current = state
  history.pushState(state, "")
}

el.project.addEventListener("click", event => { event.preventDefault(); void restart() })
el.next.addEventListener("click", () => { void turn("next") })
el.prev.addEventListener("click", () => { void turn("previous") })
el.retryDown.addEventListener("click", () => { void restart() })
el.restart.addEventListener("click", () => { void restart() })
el.back.addEventListener("click", event => { event.preventDefault(); void goBack() })
el.browse.addEventListener("click", () => { setRail(el.rail.classList.contains("collapsed")) })
$("skip").addEventListener("click", event => { event.preventDefault(); el.main.focus() })
window.addEventListener("popstate", event => { void restore(event.state) })
window.addEventListener("pageshow", event => { if (event.persisted) void restore(history.state) })

current = listState(0, null, [], "")
history.replaceState(current, "")
void loadList(current, "", false)
})()
`

const mark = `<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="none" stroke="#a8d6bc" stroke-width="5" d="M4 4v21q0 10 10 10h21M13 4v19q0 3 4 3h18M22 4v13h13"/><path fill="none" stroke="#edaf77" stroke-width="5" d="M4 9h21q7 0 7 8v19M22 23v13M13 29v7"/></svg>`

const scope = "Sessions from the OpenCode instance serving this page; other open instances aren't included."

const body = `<a class="skip" id="skip" href="#main">Skip to Sessions</a>
<header>
<div class="logo">${mark}Loom Ltd.</div><span class="descriptor">Engineering journal</span>
</header>
<div class="shell">
<nav class="rail" id="rail" aria-label="Project and Sessions">
<button type="button" class="browse quiet" id="browse" aria-expanded="true" aria-controls="rail-body">Browse Sessions</button>
<div class="rail-body" id="rail-body">
<p class="label">Project</p>
<ul><li><a href="/" id="project" aria-current="page">Current project</a></li></ul>
<h2 id="group-heading">Unknown working directory</h2>
<p class="note">Loom can't tell where each Session ran, so none are grouped by directory.</p>
<ul id="sessions" aria-labelledby="group-heading" aria-busy="true"></ul>
<div class="pager"><button type="button" class="quiet" id="prev" aria-disabled="false" hidden>Previous Sessions</button><button type="button" class="quiet" id="next" aria-disabled="false" hidden>More Sessions</button></div>
</div>
</nav>
<main id="main" tabindex="-1">
<p id="announce" class="sr" role="status"></p>
<noscript><p class="notice warn">The Session list needs JavaScript. Turn it on for this page, then reload.</p></noscript>
<section id="view-list" aria-labelledby="h-list">
<p class="label">Local only · read-only</p>
<h1 id="h-list" tabindex="-1">Sessions</h1>
<p class="intro">Choose a Session from the list. ${scope}</p>
<p id="list-status" class="notice">Loading Sessions…</p>
<p id="coverage" class="note"></p>
</section>
<section id="view-session" aria-labelledby="h-session" hidden>
<p class="label">Session</p>
<h1 id="h-session" tabindex="-1"></h1>
<p class="note">${scope}</p>
<div class="paper"><h2 class="doc">History isn't available for this Session yet</h2><p>This version of the local site lists Sessions by neutral name only. That is not a statement that this Session has no recorded work, and nothing here changes it.</p></div>
<div class="actions"><a href="/" id="back">Back to Sessions</a></div>
</section>
<section id="view-changed" aria-labelledby="h-changed" hidden>
<p class="label">Status</p>
<h1 id="h-changed" tabindex="-1">This view changed</h1>
<p class="intro" id="changed-text"></p>
<div class="actions"><button type="button" class="quiet" id="restart" aria-disabled="false">Start again</button></div>
</section>
<section id="view-unavailable" aria-labelledby="h-unavailable" hidden>
<p class="label">Status</p>
<h1 id="h-unavailable" tabindex="-1">Catalog unavailable</h1>
<p class="intro" id="down-text"></p>
<div class="actions"><button type="button" class="quiet" id="retry-unavailable" aria-disabled="false">Retry</button></div>
</section>
</main>
</div>`

const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`

// Exact-hash allowance for the one inline style and script block; nothing else
// may run, load or connect beyond this origin.
export const catalogPage = {
  html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Sessions · Loom Ltd.</title>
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
