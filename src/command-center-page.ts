// Shares the catalog's CSP, request wrapper, record drawer and session selection.
export const investigationViews = `
<nav class="bar" id="views" aria-label="Session views" hidden>
  <button id="view-timeline" aria-pressed="true">Timeline</button>
  <button id="view-family" aria-pressed="false">Family</button>
  <button id="view-dispatches" aria-pressed="false">Dispatches</button>
  <button id="view-ledger" aria-pressed="false">Initiatives</button>
  <button class="push" id="report-back" hidden>← Back to report</button>
</nav>
<section id="report" hidden aria-label="Session investigation">
  <div class="bar"><small id="report-status" role="status"></small>
    <button id="report-stop" class="push" hidden>Stop</button>
    <button id="report-refresh" class="push">Refresh report</button>
  </div>
  <div id="report-content"></div>
</section>`

export const investigationStyle = String.raw`
#views{border-bottom:1px solid var(--line);gap:3px}
#views button{background:none;border:0;border-bottom:2px solid transparent;border-radius:0;padding:9px;color:var(--muted)}
#views button[aria-pressed=true]{color:var(--green);border-color:currentColor;font-weight:600}
#views button:hover{color:var(--ink);background:var(--hover)}
#report{display:flex;flex:1;min-height:16rem;flex-direction:column;gap:12px}
#report-content,.report-block{display:grid;gap:12px;align-content:start}
#report-content{overflow:auto;padding:3px 5px 1rem 1px;gap:22px}
#report-status{flex:1}
#report h2{font-size:1.06rem}
#report p{font-size:.9rem}
.measurements{display:grid;grid-template-columns:repeat(auto-fit,minmax(8.2rem,1fr));gap:1px;border:1px solid var(--line);background:var(--line)}
.measurements div,.measurements button{padding:12px;background:var(--panel);border:0;border-radius:0;text-align:left;color:var(--muted);font-size:.85rem}
.measurements button:hover{background:var(--hover)}
.measurements strong{display:block;font-size:1.45rem;font-variant-numeric:tabular-nums;color:var(--ink)}
.measurements button strong{color:var(--green)}
.grid-scroll{overflow:auto;max-width:100%}
#report table{border-collapse:collapse;text-align:right;font-size:.9rem;font-variant-numeric:tabular-nums;width:100%}
#report td,#report th{padding:8px;vertical-align:top;border-bottom:1px solid var(--line);min-width:4.2rem;overflow-wrap:normal}
#report th{color:var(--muted);font-weight:500;font-size:.83rem;white-space:nowrap;background:var(--panel)}
#report td:first-child,#report th:first-child{text-align:left;min-width:9rem;overflow-wrap:anywhere}
#report tr:hover{background:var(--panel)}
#report .link{background:none;color:var(--green);padding:0;border:none;font-size:inherit;text-align:left;text-decoration:underline;text-underline-offset:3px;overflow-wrap:anywhere}
#report .link:hover{color:var(--ink)}
#report select{max-width:100%}
#report .filters label{display:grid;gap:4px;flex:1;min-width:min(100%,9rem);color:var(--muted);font-size:.88rem}
#report .filters :is(select,input){font-size:.92rem;color:var(--ink);width:100%;max-width:100%}
#report .filters{align-items:end}
#report .filters .wide{flex:2;min-width:min(100%,14rem)}
#report .dispatches{text-align:left;min-width:52rem}
#report .dispatches small{display:block;color:var(--muted)}
#report .dispatches td:nth-child(2){width:21%;min-width:9rem;overflow-wrap:anywhere}
#report .dispatches td:nth-child(4){width:22%;min-width:9rem}
#report svg{display:block;width:100%;height:5px;margin-top:6px;background:var(--line);color:var(--green)}
#report .ledger-source{padding:8px 12px 0;color:var(--muted);font-size:.85rem}
#report .ledger-source+.event{border-bottom:1px solid var(--line)}
#report .event{font-size:.92rem}
#catalog-problem{max-width:40rem;color:#f4c78f}
@media(max-width:760px){
 #views button{padding:8px 5px;font-size:.83rem}
 #report .dispatches{min-width:0}
 #report .dispatches thead{position:absolute;clip-path:inset(50%);width:1px;overflow:hidden}
 #report .dispatches tr{display:grid;grid-template-columns:1fr 1fr;gap:7px 14px;padding:11px 0;border-bottom:1px solid var(--line)}
 #report .dispatches tr td:nth-child(n){width:auto;min-width:0;border:none;padding:0}
 #report .dispatches td:first-child{grid-column:1/-1}
 #report .dispatches td:nth-child(4):before,#report .dispatches td:nth-child(6):before{display:block;color:var(--muted);font-size:.83rem;content:"Dispatch time"}
 #report .dispatches td:nth-child(6):before{content:"Tool call"}
 #report .dispatches time{white-space:normal}
}
`

export const investigationScript = String.raw`
const investigations = (() => {
  const output = get("report-content"), status = get("report-status"), back = get("report-back")
  const views = ["timeline", "family", "dispatches", "ledger"]
  const blank = () => ({ view: "timeline", members: 0, calls: 0, filter: {}, initiative: 0, trail: [], work: {} })
  let state = blank(), task, previous
  const n = value => value.toLocaleString("en-US")
  const duration = ms => {
    if (!Number.isSafeInteger(ms) || ms < 0) return "Unknown"
    if (ms < 1000) return ms + " ms"
    const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60
    return (h ? h + "h " : "") + (h || m ? m + "m " : "") + (ms % 60000 / 1000).toFixed(3) + "s"
  }
  function button(label, run, style = "") {
    const b = element("button", label, style)
    b.type = "button"
    b.addEventListener("click", run)
    return b
  }
  function group(heading) {
    const block = output.appendChild(element("section", "", "report-block"))
    if (heading) block.appendChild(element("h2", heading))
    return block
  }
  const help = (block, message, style) => block.appendChild(element("p", message, style))
  function measures(block, entries) {
    const row = block.appendChild(element("div", "", "measurements"))
    for (const [label, value, click] of entries) {
      const item = click ? button(label, click) : element("div", label)
      item.appendChild(element("strong", n(value)))
      row.appendChild(item)
    }
  }
  function table(block, headers, rows, style = "") {
    const grid = block.appendChild(element("div", "", "grid-scroll")).appendChild(element("table", "", style))
    const head = grid.appendChild(element("thead", "")).appendChild(element("tr", ""))
    for (const text of headers) head.appendChild(element("th", text)).setAttribute("scope", "col")
    const body = grid.appendChild(element("tbody", ""))
    for (const row of rows) {
      const tr = body.appendChild(element("tr", ""))
      for (const cell of row) {
        const td = tr.appendChild(element("td", ""))
        if (object(cell)) td.appendChild(cell)
        else td.textContent = typeof cell === "number" ? n(cell) : cell
      }
    }
  }
  function pager(block, label, prev, next) {
    const bar = block.appendChild(element("div", "", "bar pager"))
    help(bar, label)
    bar.appendChild(button("Previous", () => prev())).disabled = !prev
    bar.appendChild(button("Next", () => next())).disabled = !next
  }
  function pages(block, offset, total, run) {
    if (total <= 50) return
    pager(block, n(offset + 1) + "–" + n(Math.min(total, offset + 50)) + " of " + n(total),
      offset ? () => run(offset - 50) : null, offset + 50 < total ? () => run(offset + 50) : null)
  }
  function breakdown(heading, columns, rows, cells) {
    if (!rows.length) return
    const block = group(heading), content = block.appendChild(element("div", "", "report-block"))
    function render(offset) {
      content.replaceChildren()
      pages(content, offset, rows.length, render)
      table(content, columns, rows.slice(offset, offset + 50).map(cells))
    }
    render(0)
  }
  function choice(bar, label, options, value, select, wide = false) {
    const field = bar.appendChild(element("label", label, wide ? "wide" : ""))
    const input = field.appendChild(element("select", ""))
    input.setAttribute("aria-label", label)
    for (const [code, text] of options) input.appendChild(element("option", text)).value = code
    input.value = value
    input.addEventListener("change", () => select(input.value))
  }
  function jump(filter) {
    state.filter = filter
    state.calls = 0
    show("dispatches")
  }
  function related(session) {
    const source = { selected, nativeSession, verifiedPlace, state, scroll: output.scrollTop }
    openSession(session, !!session.verified)
    if (session.verified) { nativeSession = session.verified; verifiedPlace = null }
    previous = source
    back.hidden = false
  }
  back.addEventListener("click", () => {
    const restore = previous
    if (!restore) return
    openSession(restore.selected, restore.selected !== restore.nativeSession)
    nativeSession = restore.nativeSession
    verifiedPlace = restore.verifiedPlace
    state = restore.state
    show(state.view, restore.scroll)
  })
  function dispatchTotals(block, d) {
    measures(block, [
      ["Attempts", d.total, () => jump({})], ["New dispatches", d.new, () => jump({ mode: "new" })],
      ["Resumed", d.resume, () => jump({ mode: "resume" })], ["Aborted", d.aborted, () => jump({ outcome: "aborted" })],
      ["Unsuccessful", d.unsuccessful, () => jump({ outcome: "unsuccessful" })],
      ["Unknown outcome", d.unknown, () => jump({ outcome: "unknown" })],
    ])
    help(block, n(d.confirmed) + (d.confirmed === 1 ? " confirmed delivery to " : " confirmed deliveries to ") +
      n(d.distinctChildren) + (d.distinctChildren === 1 ? " child session · " : " child sessions · ") +
      n(d.succeeded) + " finished normally · " + n(d.running) + " running · " + n(d.timed) + " with dispatch time")
  }
  async function family(report, load) {
    const { totals: t, first, last } = report
    const summary = group("Recorded activity")
    if (first) help(summary, timestamp(first) + " – " + timestamp(last) + " UTC")
    if (!t.records) help(summary, "No eligible records in this selection. Counts are unavailable. Check older records from Timeline.", "notice")
    else {
      measures(summary, [["Records", t.records], ["Calls started", t.started], ["Calls finished", t.finished], ["Call errors", t.errors],
        ["Skill loads", t.skills], ["Assessment loads", t.assessmentLoads], ["QA loads", t.qaLoads]])
      help(summary, n(t.assessments) + " assessment reports · " + n(t.qa) + " QA reports · " + n(t.failedReviews) + " failed verdicts")
      dispatchTotals(group("Dispatches by recipient"), report.dispatch)
      breakdown("", ["Recipient", "Attempts", "New", "Resumed", "Aborted", "Unsuccessful", "Normal", "Running", "Unknown"],
        report.recipients, a => [button(a.name, () => jump({ agent: a.name }), "link"), a.total, a.new, a.resume, a.aborted, a.unsuccessful, a.succeeded, a.running, a.unknown])
      breakdown("Activity by agent", ["Agent", "Records", "Started", "Finished", "Errors", "Skills", "Assessment loads", "QA loads", "Assessments", "QA"],
        report.agents, a => [a.name, a.records, a.started, a.finished, a.errors, a.skills, a.assessmentLoads, a.qaLoads, a.assessments, a.qa])
      breakdown("Tool calls", ["Tool", "Started", "Finished", "Errors"], report.tools, a => [a.name, a.started, a.finished, a.errors])
      breakdown("Skills and review lenses", ["Skill", "Skill loads", "Assessment loads", "QA loads"],
        report.skills, a => [a.name, a.skills, a.assessmentLoads, a.qaLoads])
    }
    const block = group("Sessions in this family")
    const result = await load("members", { offset: state.members })
    pages(block, state.members, result.total, offset => { state.members = offset; show("family", output.scrollTop) })
    table(block, ["Session", "Created (UTC)", "Level", "Records"], result.members.map(m => [
      button(title(m), () => related(m), "link"), timestamp(m.created), metadata(m), m.records ?? "Unavailable"]))
  }

  function meter(call, start, span) {
    const label = element("div", duration(call.elapsed_ms))
    if (call.elapsed_ms === null) return label
    const svg = name => document.createElementNS("http://www.w3.org/2000/svg", name)
    const track = label.appendChild(svg("svg"))
    track.setAttribute("viewBox", "0 0 1000 5")
    track.setAttribute("preserveAspectRatio", "none")
    track.setAttribute("aria-hidden", "true")
    const rect = track.appendChild(svg("rect"))
    rect.setAttribute("x", String(Math.min(992, (Date.parse(call.started_at) - start) / span * 1000)))
    rect.setAttribute("width", String(Math.max(8, call.elapsed_ms / span * 1000)))
    rect.setAttribute("height", "5")
    rect.setAttribute("fill", "currentColor")
    return label
  }
  async function dispatches(report, load) {
    const block = group("Dispatch timeline")
    if (!report.totals.records) return help(block, "No records were available for this family. Check older records from Timeline.", "notice")
    dispatchTotals(block, report.dispatch)
    const bar = block.appendChild(element("div", "", "bar filters")), f = state.filter
    const change = key => value => jump({ ...f, [key]: value || undefined })
    choice(bar, "Recipient", [["", "All agents"], ...report.recipients.map(a => [a.name, a.name])], f.agent || "", change("agent"))
    choice(bar, "Delivery", [["", "All attempts"], ["new", "New"], ["resume", "Resumed"], ["unconfirmed", "Unconfirmed"]], f.mode || "", change("mode"))
    choice(bar, "Outcome", [["", "All outcomes"], ["succeeded", "Normal finish"], ["running", "Running"], ["aborted", "Aborted"],
      ["unsuccessful", "Unsuccessful"], ["unknown", "Unknown"]], f.outcome || "", change("outcome"))
    const date = bar.appendChild(element("label", "Through (UTC)")).appendChild(element("input", ""))
    date.type = "date"
    date.value = f.until || ""
    date.addEventListener("change", () => change("until")(date.value))
    bar.appendChild(button("Clear", () => jump({})))
    const { rows, total } = await load("dispatches", { ...f, offset: state.calls })
    if (!total) return help(block, "No matching dispatch attempts.")
    const start = Math.min(...rows.map(c => Date.parse(c.started_at)))
    const end = Math.max(...rows.map(c => Date.parse(c.finished_at || c.started_at)))
    help(block, n(total) + " matching · Bars span " + timestamp(start) + " – " + timestamp(end) + " UTC. Dispatch time runs from call start to child stop. A normal finish does not establish task success.")
    const move = offset => { state.calls = offset; show("dispatches") }
    pages(block, state.calls, total, move)
    table(block, ["Start (UTC)", "Caller → recipient", "Delivery", "Dispatch time", "Outcome", "Tool call"], rows.map(c => {
      const recipient = element("div", "")
      recipient.appendChild(element("small", c.caller + " →"))
      const agent = c.agent || "Unknown agent"
      recipient.appendChild(c.child ? button(agent, () => related(c.child), "link") : element("strong", agent))
      if (c.child) recipient.appendChild(element("small", title(c.child)))
      const outcome = element("div", c.outcome === "succeeded" ? "Normal finish" : c.outcome,
        ["aborted", "unsuccessful"].includes(c.outcome) ? "issue" : c.outcome === "unknown" ? "notice" : "")
      if (c.reason) outcome.appendChild(element("small", c.reason))
      const timing = meter(c, start, Math.max(1, end - start))
      if (c.finished_at) timing.appendChild(element("small", "End " + timestamp(c.finished_at)))
      const tool = element("div", duration(c.call_ms))
      tool.appendChild(element("small", c.call_status || "No finish"))
      tool.appendChild(button("Evidence", () => inspect({ entry: c.entry, session: c.session, kind: "tool-started",
        agent: c.caller, recorded_at: c.started_at }), "link"))
      return [element("time", timestamp(c.started_at).replace(" ", "\n")), recipient,
        c.confirmed ? (c.mode === "resume" ? "Resumed" : "New")
          : c.mode === "resume" ? "Resume unconfirmed" : c.mode === "new" ? "New unconfirmed" : "Unconfirmed", timing, outcome, tool]
    }), "dispatches")
    pages(block, state.calls, total, move)
  }
  async function ledger(report, load) {
    const block = group("Initiative ledger")
    const list = report.initiatives
    if (!list.length) return help(block, "No initiative has an eligible record in this family.")
    help(block, "All eligible contributions to the selected initiative, including other sessions in its store. Select a revision to narrow the ledger to a wave or task.")
    const bar = block.appendChild(element("div", "", "bar filters"))
    const reset = work => { state.work = work; state.trail = []; show("ledger") }
    choice(bar, "Initiative", list.map((a, i) => [String(i), (i + 1) + ". " + a.title]), String(state.initiative),
      value => { state.initiative = Number(value); reset({}) }, true)
    const { action, revisions } = list[state.initiative], { revision, node } = state.work
    choice(bar, "Plan", [["", "All revisions"], ...revisions.map(i => [String(i), "Revision " + i]), ["none", "No proven revision"]],
      revision === null ? "none" : String(revision ?? ""), v => reset(v === "" ? {} : { revision: v === "none" ? null : Number(v) }))
    let cursor = state.trail.at(-1), data, withheld = 0
    do {
      data = await load("ledger", cursor ? { action, continuation: cursor } : { action, ...state.work })
      withheld += data.withheld
      cursor = data.next
    } while (!data.facts.length && cursor)
    if (revision) {
      const nodes = new Map(data.nodes.map(m => [m.id, m]))
      const describe = m => (m.parent && nodes.has(m.parent) ? nodes.get(m.parent).title + " / " : "") + m.kind + " · " + m.title
      choice(bar, "Scope", [["", "Entire plan"], ...data.nodes.map(m => [m.id, describe(m)])], node || "",
        v => reset({ revision, node: v || undefined }), true)
    }
    if (withheld) help(block, n(withheld) + " records withheld in this scan because their source could not be verified.", "notice")
    const move = () => pager(block, "Page " + (state.trail.length + 1) + " · Newest recorded first · UTC",
      state.trail.length ? () => { state.trail.pop(); show("ledger") } : null,
      cursor ? () => { state.trail.push(cursor); show("ledger") } : null)
    move()
    const rows = block.appendChild(element("div", ""))
    for (const fact of data.facts) {
      const scope = [fact.revision ? "R" + fact.revision : "No proven revision", fact.node, title(fact.session)].filter(Boolean)
      rows.appendChild(element("div", scope.join(" · "), "ledger-source"))
      rows.appendChild(factRow(fact))
    }
    if (!data.facts.length) help(block, state.trail.length ? "No further visible records." : "No visible records for this selection.")
    if (data.facts.length > 8) move()
  }
  function cancel() {
    task?.abort()
    task = null
    get("report-stop").hidden = true
    output.setAttribute("aria-busy", "false")
  }
  async function show(view, scroll = 0) {
    cancel()
    state.view = view
    for (const name of views) get("view-" + name).setAttribute("aria-pressed", String(view === name))
    get("timeline").hidden = view !== "timeline"
    get("report").hidden = view === "timeline"
    output.replaceChildren()
    if (view === "timeline") return
    task = new AbortController()
    const signal = task.signal, handle = selected.handle
    get("report-stop").hidden = false
    output.setAttribute("aria-busy", "true")
    status.className = ""
    status.textContent = "Reading session family…"
    async function load(path, request) {
      const data = await post("/catalog/" + path, { handle, report: state.token, ...request }, signal)
      signal.throwIfAborted()
      if (data.status !== "page" && !(path === "family" && data.status === "reading")) throw new Error(failure(data.status))
      return data
    }
    try {
      while (!state.report) {
        const data = await load("family", {})
        signal.throwIfAborted()
        state.token = data.report
        if (data.status === "page") state.report = data
        else status.textContent = "Reading " + data.phase + " · " + n(data.sessions) + " sessions checked · " + n(data.records) + " records" + (data.attempts ? " · " + n(data.attempts) + " attempts" : "")
      }
      const { coverage: c, older } = state.report
      const partial = c.counted < c.total
      status.className = older || partial ? "notice" : ""
      status.textContent = (older ? "Unverified store · " : "") + "Selected session and descendants · " +
        n(c.counted) + " of " + n(c.total) + " sessions with eligible records" + (partial ? " · Partial totals" : "") + " · Snapshot"
      await ({ family, dispatches, ledger })[view](state.report, load)
      if (!signal.aborted) output.scrollTop = scroll
    } catch (e) {
      if (signal.aborted) return
      output.replaceChildren()
      status.className = "notice"
      status.textContent = "Could not read this report. Refresh the report or reopen the session."
    } finally {
      if (!signal.aborted) cancel()
    }
  }
  for (const v of views) get("view-" + v).addEventListener("click", () => show(v))
  get("report-refresh").addEventListener("click", () => {
    const view = state.view
    state = blank()
    show(view)
  })
  get("report-stop").addEventListener("click", () => {
    cancel()
    status.textContent = "Read stopped. Select the view again to continue."
  })
  return { reset() {
    previous = null
    back.hidden = true
    state = blank()
    get("views").hidden = false
    show("timeline")
  } }
})()
`
