import { createHash } from "node:crypto"

// The local Session catalog and journal page (ADR-004, ADR-005 section B, DS-004,
// DESIGN.md). It is served by `dashboard-listener.ts` and reads only that
// listener's catalog and timeline routes. It shows neutral "Session N" labels,
// the closed facts of one Session (fixed kind, recorded time, configured agent ID),
// its Parent and Child Session links and honest limits; no title, path, record ID,
// tool or skill name, text or Action ever reaches it. Every label, handle and
// agent is set with textContent and never interpreted as markup. Navigation state
// lives in history.state; the address stays "/" and carries no handle.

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
.family{margin:0 0 18px}
.family p{margin:0 0 6px}
.family ul{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.family a{display:inline-block;min-height:44px;padding:9px 14px;border:1px solid #c6cec6;background:#fffef9}
.day{font:normal 22px/1.25 Georgia,serif;margin:26px 0 6px;padding-top:12px;border-top:3px solid #142f3c}
.events{margin:0 0 8px;padding:0;list-style:none}
.events li{display:grid;grid-template-columns:7.5em minmax(0,1fr);gap:2px 14px;padding:12px 4px;border-bottom:1px solid #d8dcd4}
.events time{font:13px ui-monospace,monospace;color:#53656b;padding-top:3px}
.events .kind{font:700 12px ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#3c6262}
.events .qual{display:block;color:#53656b;font-size:13px}
.events li.tie{border-left:3px solid #b35425;padding-left:10px}
.events .tie.qual{color:#973b17}
.more{margin:14px 0 0}
@media(max-width:1100px){.shell{grid-template-columns:220px minmax(0,1fr)}}
@media(max-width:760px){
.descriptor{display:none}.logo{font-size:24px}.logo svg{width:29px}
.shell{display:block}
.rail{border-right:0;border-bottom:1px solid #d8dcd4;padding:14px 16px;position:static;max-height:none;overflow:visible}
.browse{display:inline-block}
.rail.collapsed .rail-body{display:none}
.rail-body{margin-top:12px}
main{padding:22px 16px}.paper{padding:16px}
.events li{grid-template-columns:minmax(0,1fr)}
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
  openStatus: $("open-status"), family: $("family"), parentRow: $("parent-row"), parent: $("parent"),
  childrenRow: $("children-row"), children: $("children"), journalView: $("journal-view"), reading: $("reading-note"),
  journal: $("journal"), empty: $("journal-empty"), more: $("more"), noHistory: $("journal-unavailable"), ret: $("return"),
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
const MAX_FACTS = 50
const MAX_CHILDREN = 50
const AGENT = /^(?:Agent|[A-Za-z0-9][A-Za-z0-9._-]{0,63})$/
const WHEN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/
// The closed fact kinds (ADR-005). "observed" rows are recorded by Loom when the host runs
// a tool or loads a skill; "reported" rows are written by the agent and not independently checked.
const KINDS = new Map([
  ["tool-started", ["Tool started", "observed"]], ["tool-finished", ["Tool finished", "observed"]],
  ["skill-loaded", ["Skill loaded", "observed"]], ["review-lens-loaded", ["Review lens loaded", "observed"]],
  ["claim", ["Claim", "reported"]], ["result", ["Result", "reported"]], ["concern", ["Concern", "reported"]],
  ["assessment", ["Assessment", "reported"]], ["qa", ["QA", "reported"]],
  ["completion-reported", ["Completion reported", "reported"]], ["reopened", ["Reopened", "reported"]],
  ["question", ["Question", "reported"]], ["answer", ["Answer", "reported"]],
])
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
const zone = (() => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "your time zone" } catch (error) { return "your time zone" } })()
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
let reading = null   // the Session journal on screen: { target, facts, continuation, loading }
let familyLinks = new Map()

function say(text) {
  el.announce.textContent = ""
  el.announce.textContent = text
}

let ids = 0          // every history entry this page makes gets its own id, never reused
function listState(n, cont, trail, focus) {
  return { app: "loom-catalog", epoch, id: ++ids, n, view: "list", cont, trail, focus: focus || "" }
}
function validState(state) {
  if (!state || state.app !== "loom-catalog" || state.epoch !== epoch || typeof state.n !== "number") return false
  if (state.view === "list") return true
  return state.view === "session" && typeof state.handle === "string" && HANDLE.test(state.handle) &&
    typeof state.label === "string" && LABEL.test(state.label) && !!state.list
}
function position(state) { return state.view === "session" ? state.list : state }
// How far into a Session's journal the reader had read when this history entry was left: the recorded time of the
// last entry shown and how many entries shown carry exactly that time (a plain time and a count, never an
// identifier). The count matters: a group of entries with one recorded time can be split across pages, so the time
// alone cannot say whether the reader had read all of it. Returning re-reads until the time is passed, or reached
// with at least that many entries of it.
const horizonOf = state => typeof state.through === "string" && WHEN.test(state.through) ? state.through : ""
const tiesOf = state => Number.isInteger(state.ties) && state.ties >= 1 && state.ties <= 50000 ? state.ties : 1
const lastTime = facts => facts.length ? facts[facts.length - 1].at : ""
const countAt = (facts, at) => facts.reduce((count, fact) => count + (fact.at === at ? 1 : 0), 0)
const markOf = facts => ({ through: lastTime(facts), ties: Math.max(1, countAt(facts, lastTime(facts))) })
const covered = (facts, horizon, ties) => { const last = lastTime(facts); return last > horizon || (last === horizon && countAt(facts, horizon) >= ties) }
const MAX_PAGES = 1000

// Where the reader was in a journal when a history entry was left: the entry at the top of the viewport (its place in
// the list, its recorded time and its offset), kept in memory for this page's life and keyed by the entry's own id.
// An entry, not a pixel count, so it still means something if the layout changed; separate from where focus goes.
const positions = new Map()
function savePosition() {
  if (!current || current.view !== "session" || !current.id || !reading || views.session[0].hidden || el.journalView.hidden) return
  const items = reading.items || []
  const index = items.findIndex(item => item.getBoundingClientRect().bottom > 0)
  positions.set(current.id, index < 0 ? { y: window.scrollY } : { y: window.scrollY, index, time: reading.facts[index].at, offset: items[index].getBoundingClientRect().top })
}
// After the journal is on screen again: bring the same entry back to the same place; if it is gone, the nearest later one.
function restoreReading(saved) {
  if (!saved || !reading) return
  const items = reading.items || []
  if (!items.length || saved.index === undefined) { window.scrollTo(0, saved.y || 0); return }
  let index = reading.facts[saved.index] && reading.facts[saved.index].at === saved.time ? saved.index : reading.facts.findIndex(fact => fact.at === saved.time)
  if (index < 0) index = reading.facts.findIndex(fact => fact.at > saved.time)
  if (index < 0) index = items.length - 1
  window.scrollTo(0, Math.max(0, items[index].getBoundingClientRect().top + window.scrollY - saved.offset))
}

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

const isLink = value => !!value && typeof value === "object" && Object.keys(value).sort().join() === "handle,label" &&
  typeof value.handle === "string" && HANDLE.test(value.handle) && typeof value.label === "string" && LABEL.test(value.label)

// The exact timeline answer of ADR-005 section B, or null for anything else. The
// answer for every kind of unavailability carries no other field.
function readJournal(result) {
  const data = result.data
  if (result.status !== 200 || !data || typeof data !== "object" || Array.isArray(data)) return null
  if (data.status === "unavailable") return { unavailable: true }
  if (Object.keys(data).sort().join() !== "children,continuation,facts,parent,session") return null
  if (!isLink(data.session) || !(data.parent === null || isLink(data.parent))) return null
  if (!Array.isArray(data.children) || data.children.length > MAX_CHILDREN || !data.children.every(isLink)) return null
  if (!Array.isArray(data.facts) || data.facts.length > MAX_FACTS) return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && HANDLE.test(data.continuation))) return null
  const facts = []
  for (const fact of data.facts) {
    if (!fact || typeof fact !== "object" || Object.keys(fact).sort().join() !== "agent,kind,recorded_at") return null
    if (typeof fact.kind !== "string" || !KINDS.has(fact.kind) || typeof fact.agent !== "string" || !AGENT.test(fact.agent) ||
        typeof fact.recorded_at !== "string" || !WHEN.test(fact.recorded_at) || Number.isNaN(Date.parse(fact.recorded_at))) return null
    // Oldest recorded time first: a list that goes backwards would split dates and contradict the tie notes.
    if (facts.length && facts[facts.length - 1].at > fact.recorded_at) return null
    facts.push({ kind: fact.kind, agent: fact.agent, at: fact.recorded_at })
  }
  return { session: data.session, parent: data.parent, children: data.children, facts, continuation: data.continuation }
}

// A named problem state. The old rail is cleared: stale Sessions must not sit
// beside a message that says the view can't be trusted.
function problem(name, text) {
  setBusy(false)
  model = { rows: [], continuation: null, coverage: "end-reached" }
  selected = ""
  // The Session on screen is no longer trusted either: nothing of it stays in the page.
  reading = null
  familyLinks = new Map()
  el.journal.replaceChildren()
  el.parent.replaceChildren()
  el.children.replaceChildren()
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
    link.addEventListener("click", event => { event.preventDefault(); void openJournal(row, null, "") })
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

// One request opens a Session: its journal is read for the handle the owner issued,
// never through the catalog's select, so a Session that has since changed in
// OpenCode keeps the facts this instance recorded for it.
// "key" names the control that opened it (a family link), so Back can focus it again.
async function openJournal(target, via, key) {
  if (busy || !validState(current)) return
  const base = position(current)
  const mine = ++nav
  say("Opening " + target.label + "…")
  const result = await post("/catalog/session/timeline", { handle: target.handle })
  if (mine !== nav) return
  if (result.status === 0) {
    const text = "Couldn't open " + target.label + ". " + noAnswer(result)
    if (current.view === "list") {
      show("list"); el.status.hidden = false; el.status.className = "notice warn"; el.status.textContent = text
      const link = links.get(target.handle); if (link) link.focus()
    } else {
      el.openStatus.textContent = text; el.openStatus.hidden = false
      const link = familyLinks.get(key); if (link) link.focus()
    }
    say(text)
    return
  }
  const page = readJournal(result)
  if (!page || (!page.unavailable && (page.session.handle !== target.handle || page.session.label !== target.label))) {
    problem("down", "Loom gave an unexpected answer (status " + result.status + ").")
    return
  }
  // The departing entry remembers which control opened this Session (focus), and this Session entry remembers
  // which entry opened it (openedFrom). Only a traversal from this entry back to that one is a return that puts focus
  // on the invoking control; any other way into the departing entry (from the list, a Forward) is ordinary. Where the
  // reader was in the departing journal is saved separately.
  savePosition()
  history.replaceState({ ...current, focus: current.view === "list" ? target.handle : key }, "")
  // "from" says what the previous history entry is, so Back to Sessions knows
  // whether the browser's own Back already reaches the list.
  current = { app: "loom-catalog", epoch, n: current.n + 1, view: "session", handle: target.handle, label: target.label,
    from: current.view, via, list: { cont: base.cont, trail: base.trail }, focus: "", id: ++ids, openedFrom: current.id,
    ...(page.unavailable ? {} : markOf(page.facts)) }
  history.pushState(current, "")
  enterSession(target, via, page, "")
}

function familyLink(link, key, via) {
  const anchor = document.createElement("a")
  anchor.href = "/"
  anchor.textContent = link.label
  anchor.addEventListener("click", event => { event.preventDefault(); void openJournal(link, via, key) })
  familyLinks.set(key, anchor)
  return anchor
}

function renderFacts(from) {
  el.journal.replaceChildren()
  reading.items = []
  let list = null, last = ""
  let focus = null
  reading.facts.forEach((fact, index) => {
    const when = new Date(fact.at)
    const heading = day.format(when)
    if (heading !== last) {
      last = heading
      const title = document.createElement("h2")
      title.className = "day"
      title.textContent = heading
      list = document.createElement("ol")
      list.className = "events"
      el.journal.appendChild(title)
      el.journal.appendChild(list)
    }
    const [name, basis] = KINDS.get(fact.kind)
    const item = document.createElement("li")
    item.setAttribute("tabindex", "-1")
    const time = document.createElement("time")
    time.setAttribute("datetime", fact.at)
    time.textContent = clock.format(when)
    const body = document.createElement("div")
    const kind = document.createElement("span")
    kind.className = "kind"
    kind.textContent = name
    const by = document.createElement("span")
    by.textContent = " · " + fact.agent
    const note = document.createElement("span")
    note.className = "qual"
    note.textContent = basis === "observed" ? "Observed by Loom" : "Reported by the agent, not independently checked"
    body.appendChild(kind); body.appendChild(by); body.appendChild(note)
    // Equal recorded times are never separated by the server except inside one group longer than a page, so a
    // neighbour with the same time (before or after, even across an appended page) is the whole test.
    const neighbours = [reading.facts[index - 1], reading.facts[index + 1]]
    if (neighbours.some(other => other && other.at === fact.at)) {
      const tie = document.createElement("span")
      tie.className = "qual tie"
      tie.textContent = "Relative order unknown: another entry has the same recorded time."
      body.appendChild(tie)
      item.className = "tie"
    }
    item.appendChild(time); item.appendChild(body)
    list.appendChild(item)
    reading.items.push(item)
    if (index === from) focus = item
  })
  el.empty.hidden = reading.facts.length > 0
  el.more.hidden = reading.continuation === null
  el.more.setAttribute("aria-disabled", "false")
  return focus
}

function enterSession(target, via, page, focusKey, saved) {
  selected = target.handle
  for (const [handle, link] of links) {
    link.className = handle === selected ? "sel" : ""
    if (handle === selected) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current")
  }
  el.sessionHeading.textContent = target.label
  el.openStatus.hidden = true
  familyLinks = new Map()
  el.parent.replaceChildren()
  el.children.replaceChildren()
  reading = null
  if (page.unavailable) {
    el.family.hidden = true
    el.journalView.hidden = true
    el.noHistory.hidden = false
  } else {
    el.noHistory.hidden = true
    el.journalView.hidden = false
    reading = { target, facts: page.facts, continuation: page.continuation, loading: false }
    el.reading.textContent = "Times are when this OpenCode instance recorded each entry, shown in your time zone (" + zone + "), oldest first. " +
      "Entries with the same recorded time are marked: their relative order is unknown. " +
      "Observed entries are recorded by Loom when a tool or skill runs; reported entries are written by the agent. The name is the configured agent that ran the step."
    const here = { handle: target.handle, label: target.label }
    el.parentRow.hidden = page.parent === null
    if (page.parent) {
      const item = document.createElement("li")
      item.appendChild(familyLink(page.parent, "parent", here))
      el.parent.appendChild(item)
    }
    for (const child of page.children) {
      const item = document.createElement("li")
      item.appendChild(familyLink(child, "child:" + child.handle, here))
      el.children.appendChild(item)
    }
    el.childrenRow.hidden = page.children.length === 0
    el.family.hidden = page.parent === null && page.children.length === 0
    renderFacts(-1)
  }
  el.ret.hidden = !via
  if (via) el.ret.textContent = "Back to " + via.label
  setRail(false)
  // Reading position and focus are separate. The view is shown, the position is restored, then focus goes to the
  // invoking link (brought into view, so it is never hidden) or to the heading without moving the restored position.
  const invoker = focusKey && familyLinks.get(focusKey)
  show("session", null)
  restoreReading(saved)
  if (invoker) invoker.focus()
  else el.sessionHeading.focus(saved ? { preventScroll: true } : undefined)
  say(target.label + ". " + (page.unavailable ? "History isn't available for this Session right now."
    : page.facts.length === 0 ? "No verified activity to show."
    : (page.facts.length === 1 ? "1 entry" : page.facts.length + " entries") + " shown." + (page.continuation ? " More activity is available." : "")))
}

async function more() {
  if (!reading || reading.loading || reading.continuation === null || !validState(current)) return
  const target = reading.target
  const mine = ++nav
  reading.loading = true
  el.more.setAttribute("aria-disabled", "true")
  say("Loading later activity…")
  const result = await post("/catalog/session/timeline", { handle: target.handle, continuation: reading.continuation })
  if (mine !== nav) return
  reading.loading = false
  el.more.setAttribute("aria-disabled", "false")
  if (result.status === 0) {
    el.openStatus.textContent = "Couldn't load later activity. " + noAnswer(result); el.openStatus.hidden = false
    say(el.openStatus.textContent)
    el.more.focus()
    return
  }
  const page = readJournal(result)
  if (!page) { problem("down", "Loom gave an unexpected answer (status " + result.status + ")."); return }
  if (page.unavailable || page.session.handle !== target.handle || page.session.label !== target.label) { changed(); return }
  // Later pages continue the same oldest-first sequence; one that starts earlier than what is shown cannot be spliced in.
  const shown = reading.facts[reading.facts.length - 1]
  if (shown && page.facts.length && page.facts[0].at < shown.at) { changed(); return }
  el.openStatus.hidden = true
  const start = reading.facts.length
  reading.facts = reading.facts.concat(page.facts)
  reading.continuation = page.continuation
  // Remember how far this destination has been read, so Back or a named return can bring the same range back.
  current = { ...current, ...markOf(reading.facts) }
  history.replaceState(current, "")
  const first = renderFacts(start)
  // The new entries are appended after the old ones; focus goes to the first of them, not the top.
  if (first) first.focus(); else if (reading.continuation !== null) el.more.focus(); else el.sessionHeading.focus()
  say((page.facts.length === 1 ? "1 later entry" : page.facts.length + " later entries") + " added." + (reading.continuation ? " More activity is available." : ""))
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
  // Navigation intent: this is a RETURN (the invoking control is focused) only when the entry being left is the one this
  // entry opened. Arriving from the Sessions list or by a Forward is ordinary: the reading position decides, not focus.
  const departing = current
  const returning = !!departing && departing.view === "session" && !!state.id && departing.openedFrom === state.id
  current = state
  const base = position(state)
  const handle = state.view === "session" ? state.handle : ""
  selected = handle
  const ok = await loadList(listState(state.n, base.cont, base.trail, state.focus), handle ? "" : state.focus, true)
  if (!ok || !handle) return
  const mine = ++nav
  const sameSession = page => !!page && !page.unavailable && page.session.handle === handle && page.session.label === state.label
  let page = readJournal(await post("/catalog/session/timeline", { handle }))
  if (mine !== nav) return
  if (!sameSession(page)) { changed(); return }
  // Bring back the range the reader had read here: re-read pages until the last time they had reached is covered
  // again. It is a fresh read, so work committed into that range meanwhile appears in place with its ties marked;
  // every continuation is also checked by the owner against what this read has consumed, so nothing is skipped or
  // spliced. A range that cannot be reached again (the journal ends before it) is the changed view.
  const horizon = horizonOf(state), ties = tiesOf(state)
  for (let read = 1; horizon && !covered(page.facts, horizon, ties); read++) {
    if (page.continuation === null || read >= MAX_PAGES) { changed(); return }
    const next = readJournal(await post("/catalog/session/timeline", { handle, continuation: page.continuation }))
    if (mine !== nav) return
    const last = page.facts[page.facts.length - 1]
    if (!sameSession(next) || (last && next.facts.length && next.facts[0].at < last.at)) { changed(); return }
    page = { ...page, facts: page.facts.concat(next.facts), continuation: next.continuation }
  }
  enterSession({ handle, label: state.label }, state.via || null, page, returning ? state.focus : "", positions.get(state.id))
}

// "Back to Sessions" always lands on the Session list. When the previous history
// entry is that list, the browser's own Back is exactly that and keeps history
// tidy. When the reader moved between Sessions through the rail, the previous
// entry is another Session, so the list becomes a new destination instead and
// the browser's Back and Forward keep their ordinary order.
async function goBack() {
  if (busy || !validState(current) || current.view !== "session") return
  savePosition()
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
// Only offered when this Session was opened from another one, whose entry is the previous destination.
el.ret.addEventListener("click", event => { event.preventDefault(); if (validState(current) && current.view === "session" && current.via) history.back() })
el.more.addEventListener("click", () => { void more() })
el.browse.addEventListener("click", () => { setRail(el.rail.classList.contains("collapsed")) })
$("skip").addEventListener("click", event => { event.preventDefault(); el.main.focus() })
// The departing entry is still on screen when the browser reports a Back or Forward, so its reading position is saved first.
window.addEventListener("popstate", event => { savePosition(); void restore(event.state) })
window.addEventListener("pageshow", event => { if (event.persisted) void restore(history.state) })

// The page restores the reading position itself, from the entry it saved; the browser's own guess is not applied.
try { history.scrollRestoration = "manual" } catch (error) { /* Older browsers keep their own restoration. */ }
current = listState(0, null, [], "")
history.replaceState(current, "")
void loadList(current, "", false)
})()
`

const mark = `<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="none" stroke="#a8d6bc" stroke-width="5" d="M4 4v21q0 10 10 10h21M13 4v19q0 3 4 3h18M22 4v13h13"/><path fill="none" stroke="#edaf77" stroke-width="5" d="M4 9h21q7 0 7 8v19M22 23v13M13 29v7"/></svg>`

const scope = "Sessions from the OpenCode instance serving this page; other open instances aren't included."
// ADR-005 section B: the one fixed coverage note, identical for every Session.
const coverage = "Shows only activity this OpenCode instance recorded and could verify. Earlier work, other instances and some later activity may be missing."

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
<p id="open-status" class="notice warn" role="status" hidden></p>
<nav id="family" class="family" aria-label="Related Sessions" hidden>
<div id="parent-row" hidden><p>Parent Session</p><ul id="parent"></ul></div>
<div id="children-row" hidden><p>Child Sessions</p><ul id="children"></ul></div>
</nav>
<div id="journal-view" hidden>
<p class="note">${coverage}</p>
<p class="note" id="reading-note"></p>
<div id="journal"></div>
<div class="paper" id="journal-empty" hidden><h2 class="doc">No verified activity to show</h2><p>This OpenCode instance has no activity it could verify for this Session. That is not a statement that nothing happened here.</p></div>
<p class="more"><button type="button" class="quiet" id="more" aria-disabled="false" hidden>Show later activity</button></p>
</div>
<div class="paper" id="journal-unavailable" hidden><h2 class="doc">History isn't available for this Session right now</h2><p>Loom can't show this Session's activity. That is not a statement that nothing was recorded, and nothing here changes it.</p></div>
<div class="actions"><a href="/" id="return" hidden></a><a href="/" id="back">Back to Sessions</a></div>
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
