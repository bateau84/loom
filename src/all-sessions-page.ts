import { investigationScript, investigationStyle, investigationViews } from "./command-center-page.js"
import { createHash } from "node:crypto"

// The cross-project reader is independent of the project journal's family and Plan routes.
// Only the released session metadata and journal fields are rendered. Handles stay in memory.
const style = String.raw`
:root{color-scheme:dark;--bg:#101216;--panel:#15181d;--rail:#13161a;--ink:#edf0f5;--muted:#a1a9b5;--line:#2a2f37;--strong:#3b4350;--hover:#20252d;--green:#6be2be;--red:#ff979b;--blue:#9dc3ff;
font:15px/1.45 system-ui,sans-serif;color:var(--ink);background:var(--bg);scrollbar-color:var(--strong) transparent}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
body,h1,h2,p,dl,dd{margin:0}
body{height:100dvh;min-height:32rem;display:grid;grid-template-rows:auto 1fr;overflow-wrap:anywhere}
h1,h2,strong{font-weight:600}
h1{font-size:1.5rem;letter-spacing:-.03em;line-height:1.25}
h2{font-size:1.12rem;letter-spacing:-.02em}
p,small,dt,.muted{color:var(--muted)}
a{color:var(--green);text-underline-offset:4px}
button,input,select{font:inherit;font-size:.91rem;color:inherit;background:var(--panel);border:1px solid var(--strong);border-radius:5px;padding:7px 10px}
button,select{cursor:pointer}
input{background:var(--bg)}
input::placeholder{opacity:1;color:var(--muted)}
button:hover:enabled,select:hover{background:var(--hover);border-color:var(--muted)}
button:disabled{opacity:.48;cursor:default}
:focus-visible{outline:2px solid var(--green);outline-offset:2px}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.push{margin-left:auto}
header.bar{background:var(--rail);border-bottom:1px solid var(--line);padding:12px 20px;gap:18px}
.brand{font-size:1.35rem;font-weight:650;letter-spacing:-.045em}
header a{font-size:.91rem}
#layout{display:grid;grid-template-columns:clamp(310px,25vw,410px) minmax(0,1fr);min-height:0}
aside,main{display:flex;flex-direction:column;min-height:0;overflow:auto}
aside{background:var(--rail);border-right:1px solid var(--line)}
aside,.controls{padding:18px 16px 12px;gap:10px}
.controls{display:flex;flex-direction:column}
.filters select{flex:1;min-width:min(8rem,100%)}
#history-kind{max-width:14rem}
#history-query,#history-tool{flex:1;min-width:min(100%,9.25rem)}
#history-revision{width:8rem;flex:none}
#history-filters label{font-size:.86rem;color:var(--muted)}
#history-until{color:var(--ink);margin-left:5px}
#history-filters{margin:0}
.pager{font-size:.85rem}
.pager p{flex:1}
.pager button{padding:6px 9px}
.notice{font-size:.9rem;color:#f4c78f}
#list,#events{overflow:auto;min-height:7rem;flex:1;padding:4px}
#list{margin:0 -6px}
.row{width:100%;text-align:left;border:1px solid transparent;padding:10px;background:transparent}
.row bdi{white-space:pre-wrap}
.session{display:grid;gap:3px}
.session small{font-size:.86rem}
.session[aria-current=true]{background:#182e2c;border-color:#285048;color:var(--green)}
.mono,time{font: .83rem/1.55 ui-monospace,monospace}
.session .mono{color:var(--muted)}
main{padding:22px clamp(16px,2.5vw,42px);gap:14px}
#intro{max-width:42rem;margin:auto;display:grid;gap:12px}
.eyebrow{color:var(--green);text-transform:uppercase;letter-spacing:.08em}
#heading{max-height:24vh;overflow:auto;flex:none}
#heading p{margin-top:5px;font-size:.92rem}
#title:focus{outline:none}
#timeline{display:flex;flex-direction:column;flex:1;min-height:15rem;gap:11px}
#timeline .controls{padding:0}
#events{border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.event{display:grid;gap:14px;align-items:center;grid-template-columns:8.5rem minmax(7rem,1fr) minmax(6rem,1fr) minmax(0,2fr) .8rem;padding:10px 12px;border-radius:3px}
.event+.event{border-top-color:var(--line)}
.event:after{content:"";height:6px;width:6px;border:solid var(--muted);border-width:1px 1px 0 0;transform:rotate(45deg)}
.event:focus-visible,.session:focus-visible{outline-offset:-2px}
time{white-space:pre-line;color:var(--muted)}
.kind{color:var(--blue)}
.observation{color:var(--green)}
.issue{color:var(--red)}
dialog{position:fixed;inset:0 0 0 auto;margin:0;background:var(--panel);color:var(--ink);height:100%;max-height:none;width:min(36rem,100%);max-width:none;border:0;border-left:1px solid var(--strong);padding:0 22px 22px}
dialog::backdrop{background:#0008}
dialog .bar{padding:18px 0;background:var(--panel);position:sticky;top:0;border-bottom:1px solid var(--line)}
dialog p{margin:12px 0}
#stores{display:grid;gap:8px}
dt{font-size:.86rem;margin:16px 0 4px}
dd{white-space:pre-wrap;unicode-bidi:plaintext}
#layout.closed{grid-template-columns:1fr}
.closed main{display:flex}
.closed aside,#return{display:none}
@media(max-width:1050px){
 .event{grid-template-columns:8.5rem minmax(7rem,1fr) minmax(0,1fr);gap:2px 8px}
 .event .summary{grid-column:2/-1}
 .event:after{display:none}
 time{grid-row:1/3}
}
@media(max-width:760px){
 #layout{grid-template-columns:1fr}
 #toggle,main{display:none}
 #return{display:block}
 .closed main{display:flex}
 main{padding:12px;gap:10px}
 #heading h1{font-size:1.25rem}
 #history-query,#history-tool{flex-basis:35%}
 header.bar{padding:10px 14px;gap:12px}
 input,select{font-size:1rem}
}
@media(max-width:490px){
 .event{grid-template-columns:1fr 1fr;gap:5px}
 time,.event .summary{grid-column:1/-1;grid-row:auto}
 time{white-space:normal}
}
${investigationStyle}
`

const body = `
<header class="bar">
  <strong class="brand">Loom</strong>
  <button id="toggle" type="button" aria-controls="rail" aria-expanded="true">Hide sessions</button>
  <a class="push" href="/journal">Project journal</a>
</header>
<noscript>Enable JavaScript to read sessions.</noscript>
<div id="layout">
  <aside id="rail" aria-label="All sessions">
    <div class="bar"><h2>All sessions</h2><button type="button" id="catalog-refresh" class="push">Refresh</button></div>
    <p class="muted">Across projects in this OpenCode profile</p>
    <input type="search" aria-label="Search title, directory or exact session ID" placeholder="Title, directory or ses_…" id="catalog-query" autocomplete="off" spellcheck="false" autocapitalize="off">
    <div class="bar filters">
      <select id="catalog-level" aria-label="Session level"><option value="">All levels</option><option value="root">Roots</option><option value="child">Children</option></select>
      <select id="catalog-archive" aria-label="Archive status"><option value="">All states</option><option value="open">Unarchived</option><option value="archived">Archived</option></select>
    </div>
    <div class="bar pager">
      <p id="catalog-status" role="status"></p>
      <button type="button" id="catalog-retry" hidden>Retry</button>
      <button type="button" id="catalog-stop" hidden>Stop</button>
      <button type="button" id="catalog-prev" aria-label="Previous sessions">Prev</button>
      <button type="button" id="catalog-next" aria-label="Next sessions">Next</button>
    </div>
    <div id="list"></div>
  </aside>
  <main>
    <button type="button" id="return">← All sessions</button>
    <section id="intro">
      <div class="mono eyebrow">Session history</div>
      <p id="catalog-problem" role="status" hidden></p>
      <h1>Choose a session to inspect its timeline</h1>
      <p>Search by title or working directory, or paste an exact OpenCode session ID. Results include archived sessions and children, even when their parent is on another page.</p>
      <p>Open a record to inspect the evidence Loom retained. A listed session can have no verified Loom history.</p>
    </section>
    <div id="heading" hidden>
      <h1 id="title" tabindex="-1" dir="auto"></h1>
      <p id="directory" dir="auto"></p>
      <p id="metadata"></p>
    </div>
    ${investigationViews}
    <section id="timeline" hidden aria-label="Timeline">
      <div class="controls">
        <div class="bar"><h2>Timeline</h2><small>Newest recorded first · UTC</small>
          <button type="button" class="push" id="older-open">Open older records</button>
          <button type="button" class="push" id="verified" hidden>Back to verified history</button>
          <button type="button" id="history-refresh">Refresh</button>
        </div>
        <small id="coverage">Only this session’s records verified by Loom since the upgrade are included. Earlier activity may be missing.</small>
        <form id="history-filters" class="bar filters" autocomplete="off">
          <select id="history-kind" aria-label="Event type"><option value="">All events</option></select>
          <input type="search" id="history-query" spellcheck="false" autocapitalize="off" maxlength="64" pattern="[A-Za-z0-9](?:[A-Za-z0-9._]|-){0,63}" aria-label="Exact agent name" placeholder="Exact agent" title="Use the exact agent name shown on a record.">
          <input type="search" id="history-tool" spellcheck="false" autocapitalize="off" maxlength="200" aria-label="Exact tool name" placeholder="Exact tool" title="For example, subagent, bash or skill">
          <input type="number" id="history-revision" min="1" max="9007199254740991" step="1" aria-label="Plan revision" placeholder="Plan revision">
          <label>Through (UTC)<input type="date" id="history-until" min="0001-01-01" max="9999-12-31"></label>
          <button type="submit">Apply</button>
          <button type="button" id="history-clear">Clear</button>
        </form>
        <div class="bar pager">
          <p id="history-index" role="status" hidden></p>
          <p id="history-status" role="status"></p>
          <button type="button" id="history-retry" hidden>Retry</button>
          <button type="button" id="history-stop" hidden>Stop</button>
          <button type="button" id="history-prev">Newer</button>
          <button type="button" id="history-next">Older</button>
        </div>
      </div>
      <div id="events"></div>
    </section>
  </main>
</div>
<dialog id="older" aria-labelledby="older-heading">
  <div class="bar"><h2 id="older-heading">Older records</h2><button type="button" id="older-close" class="push">Close</button></div>
  <p>Earlier records can share a session ID across OpenCode profiles. Inspect each store separately.</p>
  <p id="older-status" role="status"></p>
  <div id="stores"></div>
</dialog>
<dialog id="inspector" aria-labelledby="detail-title">
  <div class="bar"><h2 id="detail-title">Record</h2><button type="button" id="close" class="push">Close</button></div>
  <p id="detail-source" class="notice" hidden></p>
  <p id="detail-status" role="status"></p>
  <dl id="detail"></dl>
</dialog>`

const script = String.raw`
"use strict"
// Consume the local CLI grant once per tab. No token appears in a link or in
// the requests for verified history, including after returning from a store.
function takeGrant() {
  const match = /^#stores=([0-9a-f]{64})$/.exec(window.location.hash)
  if (window.location.hash) window.history.replaceState(null, "", window.location.pathname)
  return match?.[1]
}
let grant = takeGrant()
window.addEventListener("hashchange", () => {
  grant = takeGrant()
  if (older.open) older.close()
})
const get = id => document.getElementById(id)
const element = (tag, value, className = "") => {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = value
  return node
}
const string = value => typeof value === "string"
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)
const kinds = new Map([
  ["tool-started", "Tool started"], ["tool-finished", "Tool finished"],
  ["skill-loaded", "Skill loaded"], ["review-lens-loaded", "Review lens loaded"],
  ["claim", "Claim"], ["result", "Result"], ["concern", "Concern"],
  ["assessment", "Assessment"], ["qa", "QA"], ["completion-reported", "Completion reported"],
  ["reopened", "Reopened"], ["question", "Question"], ["answer", "Answer"],
])
for (const [value, label] of kinds) {
  const option = element("option", label)
  option.value = value
  get("history-kind").appendChild(option)
}

async function post(path, body, signal) {
  const timeout = AbortSignal.timeout(30000)
  try {
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Loom-Catalog": "1" },
      body: JSON.stringify(body), signal: AbortSignal.any([signal, timeout]),
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    })
    if (!response.ok) return { status: "unavailable" }
    const data = await response.json()
    if (object(data)) return data
  } catch {
    if (timeout.aborted) return { status: "timeout" }
  }
  return { status: "unavailable" }
}
function failure(status) {
  switch (status) {
    case "changed": return "The source changed. Refresh the session list and reopen the session."
    case "unmatched": return "No verified Loom history was linked to this OpenCode session."
    case "history-unavailable": return "Loom history is unavailable here. The project journal may have more."
    case "timeout": return "The request timed out."
    default: return "This read is unavailable. Try again."
  }
}
const sessionValid = item => object(item) && string(item.handle) && item.handle &&
  (item.title === null || string(item.title)) && (item.directory === null || string(item.directory)) &&
  typeof item.archived === "boolean" && typeof item.child === "boolean" && Number.isFinite(item.created) &&
  Number.isFinite(new Date(item.created).getTime())
const recordValid = item => object(item) && kinds.has(item.kind) && string(item.agent) &&
  string(item.recorded_at) && Number.isFinite(Date.parse(item.recorded_at))
const factValid = item => recordValid(item) && object(item.fields) && string(item.entry) && item.entry
const timestamp = value => new Date(value).toISOString().replace("T", " ").slice(0, -1)
const title = session => session.title || "Title unavailable"
const directory = session => session.directory || "Unknown working directory"
const metadata = session => (session.child ? "Child" : "Root") + (session.archived ? " · Archived" : "")
let selected = null, nativeSession = null, verifiedPlace = null
const sessionButtons = new WeakMap()
function sessionRow(session) {
  const button = element("button", "", "row session")
  button.type = "button"
  sessionButtons.set(button, session.handle)
  if (session.handle === selected?.handle) button.setAttribute("aria-current", "true")
  button.appendChild(element("bdi", title(session)))
  button.appendChild(element("small", "", "muted")).appendChild(element("bdi", directory(session)))
  button.appendChild(element("span", timestamp(session.created).slice(0, 16) + " · " + metadata(session), "mono"))
  button.addEventListener("click", () => openSession(session))
  return button
}
function factRow(fact) {
  const button = element("button", "", "row event")
  button.type = "button"
  const fields = fact.fields
  const issue = fields.status === "error" || fields.verdict === "fail" || fact.kind === "concern"
  const observation = fields.tool || fields.skill
  const notes = [fields.tool, fields.skill, fields.lens, fields.status, fields.verdict, fields.excerpt].filter(string)
  const at = element("time", timestamp(fact.recorded_at).replace(" ", "\n"))
  at.dateTime = fact.recorded_at
  button.appendChild(at)
  button.appendChild(element("span", kinds.get(fact.kind), issue ? "issue" : observation ? "observation" : "kind"))
  button.appendChild(element("bdi", fact.agent))
  button.appendChild(element("bdi", notes.join(" · ") + (fields.truncated === true ? "…" : ""), "summary muted"))
  button.addEventListener("click", () => inspect(fact))
  return button
}

// The server may return no visible records in a bounded scan. Advance to the next
// match, preserving a resumable cursor. Keep just the current rows and the first
// matching page, since fetching page one again would establish a *new* boundary.
function reader(prefix, region, path, key, valid, makeRow, filters, noResults) {
  const control = name => get(prefix + "-" + name)
  const status = control("status"), retry = control("retry"), stop = control("stop")
  const prev = control("prev"), next = control("next")
  const trail = []
  let active, paused, current, first, query
  function controls(message, warning = false) {
    status.textContent = message
    status.className = warning ? "notice" : ""
    stop.hidden = !active
    retry.hidden = Boolean(active) || !paused
    prev.disabled = Boolean(active) || !trail.length
    next.disabled = Boolean(active) || !current?.next
    region.setAttribute("aria-busy", String(Boolean(active)))
  }
  function cancel() {
    active?.abort()
    active = paused = null
  }
  function clear() {
    cancel()
    current = first = null
    trail.length = 0
    region.replaceChildren()
    controls("")
  }
  function show(end = false) {
    const count = current.rows.length
    const message = count ? "Page " + current.page + " · " + count + " shown" + (!current.next ? " · End" : "") : noResults(query)
    controls(message)
    if (end) return
    region.replaceChildren(...current.rows.map(makeRow))
    region.scrollTop = current.scroll
  }
  async function read(target, direction) {
    cancel()
    active = new AbortController()
    const signal = active.signal
    if (prefix === "catalog") get("catalog-problem").hidden = true
    for (;;) {
      const { page, cursor, scroll } = target
      paused = () => read(target, direction)
      controls((page === 1 ? "Reading" : "Scanning") + " page " + page + "…")
      let result = first && page === first.page ? first : null
      if (!result) {
        const request = cursor ? { ...query.base, continuation: cursor } : { ...query.base, ...query.initial }
        const data = await post(path, request, signal)
        if (signal.aborted) return
        if (data.status !== "page" || !Array.isArray(data[key]) || !data[key].every(valid) ||
            !(data.next === null || (string(data.next) && data.next && data.next !== cursor))) {
          let message = failure(data.status)
          if (prefix === "catalog" && data.status === "unavailable") {
            const host = await post("/dashboard/status", {}, signal)
            if (signal.aborted) return
            if (string(host.reason) && /^[a-z-]{1,80}$/.test(host.reason)) {
              const version = string(host.host?.version) ? " " + host.host.version : ""
              message = "OpenCode" + version + " · " + host.reason
              const problem = get("catalog-problem")
              problem.textContent = message + ". " + (host.reason === "unsupported-launch"
                ? "This launch mode is unavailable. Restart OpenCode with the updated Loom plugin, or use opencode --standalone."
                : "Open the project journal for compatibility details, then refresh the session list.")
              problem.hidden = false
            }
          }
          active = null
          if (data.status === "changed" || data.status === "unmatched" || data.status === "history-unavailable") clear()
          retry.textContent = "Retry"
          controls(message, true)
          return
        }
        result = { page, cursor, rows: data[key].filter(query.accept), next: data.next }
      }
      if (!result.rows.length && result.next) {
        target = { page: page + 1, cursor: result.next, scroll: 0 }
        continue
      }
      active = paused = null
      if (direction === "next") {
        if (!result.rows.length) {
          current.next = null
          show(true)
          return
        }
        trail.push({ page: current.page, cursor: current.cursor, scroll: region.scrollTop })
      }
      if (direction === "prev") trail.pop()
      first ??= result
      current = { ...result, scroll }
      show()
      return
    }
  }
  function refresh() {
    clear()
    query = filters()
    read({ page: 1, cursor: null, scroll: 0 }, "start")
  }
  stop.addEventListener("click", () => {
    const resume = paused
    cancel()
    paused = resume
    retry.textContent = "Resume"
    controls("Read paused.")
  })
  retry.addEventListener("click", () => paused?.())
  prev.addEventListener("click", () => read(trail.at(-1), "prev"))
  next.addEventListener("click", () => read({ page: current.page + 1, cursor: current.next, scroll: 0 }, "next"))
  control("refresh").addEventListener("click", () => {
    if (prefix === "catalog" || get("history-filters").reportValidity()) refresh()
  })
  // Store inspection is a separate read. Remember where to resume the verified
  // timeline and re-check its cursor before showing the current page again.
  function place() {
    if (!current) return null
    return { query, trail: trail.slice(), first: trail.length ? first : null,
      target: { page: current.page, cursor: current.cursor, scroll: region.scrollTop } }
  }
  function restore(place) {
    clear()
    query = place.query
    first = place.first
    trail.push(...place.trail)
    read(place.target, "restore")
  }
  return { refresh, clear, place, restore }
}

function catalogFilters() {
  const value = get("catalog-query").value.trim()
  const exact = /^ses_[A-Za-z0-9_-]+$/.test(value)
  const text = value.toLowerCase()
  const level = get("catalog-level").value, archive = get("catalog-archive").value
  return {
    base: {}, initial: exact ? { session: value } : {}, filtered: Boolean(text || level || archive),
    accept: row => (!level || row.child === (level === "child")) &&
      (!archive || row.archived === (archive === "archived")) &&
      (exact || !text || [row.title, row.directory].some(value => value?.toLowerCase().includes(text))),
  }
}
function historyFilters() {
  const initial = {}
  const agent = get("history-query").value.trim(), kind = get("history-kind").value
  const tool = get("history-tool").value.trim()
  const date = get("history-until").value, revision = get("history-revision").value
  if (agent) initial.agent = agent
  if (tool) initial.tool = tool
  if (kind) initial.kind = kind
  if (date) initial.until = date + "T23:59:59.999Z"
  if (revision) initial.revision = Number(revision)
  return { base: { handle: selected.handle }, initial, accept: () => true }
}
const catalog = reader("catalog", get("list"), "/catalog/all", "sessions", sessionValid, sessionRow, catalogFilters,
  query => query.filtered ? "No matching sessions." : "No sessions found in this profile.")
const timeline = reader("history", get("events"), "/catalog/history", "facts", factValid, factRow, historyFilters,
  query => Object.keys(query.initial).length ? "No matching records." : "No eligible records in this source.")
function rail(show) {
  get("layout").classList.toggle("closed", !show)
  get("toggle").textContent = show ? "Hide sessions" : "Show sessions"
  get("toggle").setAttribute("aria-expanded", String(show))
}
let indexWatch
function watchIndex(session) {
  indexWatch?.abort()
  const controller = indexWatch = new AbortController()
  const message = get("history-index")
  message.hidden = true
  async function poll() {
    if (controller.signal.aborted) return
    const data = await post("/catalog/index", { handle: session.handle }, controller.signal)
    if (controller.signal.aborted) return
    if (!data.index || data.index.state === "ready") { message.hidden = true; return }
    message.hidden = false
    if (data.index.state === "unavailable") { message.textContent = "Index unavailable · reading originals"; return }
    message.textContent = data.index.state === "rebuilding" ? "Rebuilding history index" : "Indexing history · " + data.index.percent + "%"
    setTimeout(poll, 1500)
  }
  setTimeout(poll, 500)
}
function openSession(session, store = false) {
  if (window.matchMedia("(max-width:760px)").matches) rail(false)
  if (session.handle !== selected?.handle) {
    selected = session
    watchIndex(session)
    investigations.reset()
    const resume = !store && session.handle === nativeSession?.handle && verifiedPlace
    verifiedPlace = store ? timeline.place() : null
    if (!store) nativeSession = session
    for (const row of get("list").children) {
      if (sessionButtons.get(row) === session.handle) row.setAttribute("aria-current", "true")
      else row.removeAttribute("aria-current")
    }
    get("intro").hidden = true
    get("heading").hidden = get("timeline").hidden = false
    get("coverage").hidden = get("older-open").hidden = get("directory").hidden = store
    get("verified").hidden = !store
    get("title").textContent = store ? "Unverified store records · " + session.label : title(session)
    get("directory").textContent = store ? "" : directory(session)
    get("metadata").classList.toggle("notice", store)
    get("metadata").textContent = store
      ? "This store has records under the same session ID. Their original OpenCode profile and session lifetime are unknown."
      : metadata(session) + " · Created " + timestamp(session.created) + " UTC"
    get("history-filters").reset()
    if (resume) {
      const { agent, tool, kind, revision, until } = resume.query.initial
      get("history-query").value = agent ?? ""
      get("history-tool").value = tool ?? ""
      get("history-kind").value = kind ?? ""
      get("history-revision").value = revision ?? ""
      get("history-until").value = until?.slice(0, 10) ?? ""
      timeline.restore(resume)
    } else timeline.refresh()
  }
  get("title").focus()
}
get("toggle").addEventListener("click", () => rail(get("layout").classList.contains("closed")))
get("return").addEventListener("click", () => {
  rail(true)
  get("catalog-query").focus({ preventScroll: true })
})
let debounce
function findSessions() {
  clearTimeout(debounce)
  debounce = null
  catalog.refresh()
}
get("catalog-query").addEventListener("input", () => {
  clearTimeout(debounce)
  catalog.clear()
  debounce = setTimeout(findSessions, 250)
})
get("catalog-query").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.isComposing && debounce) findSessions()
})
for (const id of ["catalog-level", "catalog-archive"]) get(id).addEventListener("change", findSessions)
get("history-filters").addEventListener("submit", event => {
  event.preventDefault()
  timeline.refresh()
})
get("history-clear").addEventListener("click", () => {
  get("history-filters").reset()
  timeline.refresh()
})

const older = get("older"), stores = get("stores")
let discovery
get("verified").addEventListener("click", () => openSession(nativeSession))
get("older-close").addEventListener("click", () => older.close())
older.addEventListener("close", () => {
  if (older.open) return
  discovery?.abort()
  stores.replaceChildren()
})
get("older-open").addEventListener("click", async () => {
  const status = get("older-status")
  discovery?.abort()
  stores.replaceChildren()
  older.showModal()
  const guidance = "Run bun run history:open in the Loom checkout and open the printed local link."
  if (!grant) {
    status.textContent = guidance
    return
  }
  status.textContent = "Looking for older records…"
  discovery = new AbortController()
  const signal = discovery.signal
  const data = await post("/catalog/older", { handle: nativeSession.handle, grant }, signal)
  if (signal.aborted || !older.open) return
  if (data.status !== "page" || !Array.isArray(data.stores) ||
      !data.stores.every(store => object(store) && string(store.label) && string(store.handle) && store.handle)) {
    status.textContent = "Store lookup unavailable. " + guidance
    return
  }
  status.textContent = data.stores.length ? "Choose a store to inspect its unverified records." :
    "No unverified records for this session ID in the indexed stores."
  for (const store of data.stores) {
    const button = element("button", store.label)
    button.type = "button"
    button.addEventListener("click", () => {
      older.close()
      openSession(store, true)
    })
    stores.appendChild(button)
  }
})

const dialog = get("inspector")
let inspection
get("close").addEventListener("click", () => dialog.close())
dialog.addEventListener("close", () => {
  if (dialog.open) return
  inspection?.abort()
  get("detail").replaceChildren()
})
async function inspect(fact) {
  inspection?.abort()
  inspection = new AbortController()
  const signal = inspection.signal
  const detail = get("detail"), status = get("detail-status")
  detail.replaceChildren()
  get("detail-title").textContent = kinds.get(fact.kind)
  const source = [selected === nativeSession ? null : get("title").textContent, fact.session ? title(fact.session) : null].filter(Boolean)
  get("detail-source").hidden = !source.length
  get("detail-source").textContent = source.join(" · ")
  status.textContent = "Reading record…"
  dialog.showModal()
  const data = await post("/catalog/history/entry", { handle: fact.session?.handle ?? selected.handle, entry: fact.entry }, signal)
  if (signal.aborted) return
  const entry = data.entry
  if (data.status !== "ok" || !recordValid(entry) || !object(entry.body) ||
      entry.kind !== fact.kind || entry.agent !== fact.agent || entry.recorded_at !== fact.recorded_at) {
    status.textContent = failure(data.status)
    return
  }
  status.textContent = ""
  function field(label, value) {
    if (!string(value) || !value) return
    detail.appendChild(element("dt", label))
    detail.appendChild(element("dd", value))
  }
  const body = entry.body
  field("Recorded (UTC)", timestamp(entry.recorded_at))
  field("Agent", entry.agent)
  field("Tool", body.tool)
  field("Host status", body.status)
  if (entry.kind === "tool-finished") {
    field("Observed elapsed", Number.isFinite(body.elapsed_ms) && body.elapsed_ms >= 0 ? body.elapsed_ms + " ms" : "Unavailable")
  }
  field("Skill", body.skill)
  if (string(body.content_check)) field("Skill content check", body.content_check.replaceAll("-", " "))
  field("Review lens", body.lens)
  field("Verdict", body.verdict)
  if (Number.isSafeInteger(body.revision) && body.revision > 0) field("Plan revision", String(body.revision))
  field("Record", body.text)
}
${investigationScript}
catalog.refresh()
`

const hash = (value: string) => `'sha256-${createHash("sha256").update(value).digest("base64")}'`

export const allSessionsPage = {
  html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>All sessions · Loom</title>
<style>${style}</style></head><body>${body}
<script>${script}</script></body></html>`,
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
