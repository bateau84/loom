import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { allSessionsPage } from "../src/all-sessions-page.js"
import { FakeDom, until } from "./helpers/fake-browser.js"

const { html, contentSecurityPolicy } = allSessionsPage
const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
const session = { handle: "opaque-root", title: "Same title", directory: "/a", child: false, archived: false, created: 1730123200123 }
const child = { ...session, handle: "opaque-child", child: true, archived: true, directory: "/b/Other" }
const record = { kind: "tool-finished", agent: "build", recorded_at: "2026-12-23T07:15:00.000Z" }
const fact = { ...record, fields: { tool: "subagent", status: "completed" }, entry: "opaque-entry" }
const sessions = (rows: typeof session[], next: string | null = null) => ({ status: "page", sessions: rows, next })
const history = (facts: typeof fact[], next: string | null = null) => ({ status: "page", facts, next })

// Run the shipped script. Mock the wire and supply just the native input,
// dialog and viewport behavior missing from the journal test DOM.
function tab(reply: (path: string, body: Record<string, unknown>) => unknown, hash = "") {
  const dom = new FakeDom(html)
  const input = (id: string, value: string) => Object.assign(dom.get(id), { value })
  for (const field of ["query", "level", "archive"]) input("catalog-" + field, "")
  const reset = () => {
    for (const field of ["query", "tool", "kind", "revision", "until"]) input("history-" + field, "")
  }
  reset()
  Object.assign(dom.get("history-filters"), { reset, reportValidity: () => true })
  const location = { hash, pathname: "/" }
  Object.assign(dom.window, {
    matchMedia: () => ({ matches: false }),
    location, history: { replaceState(state: unknown, title: string, url: string) {
      expect([state, title, url]).toEqual([null, "", "/"])
      location.hash = ""
    } },
  })
  Object.assign(dom.get("title"), { focus: () => {} })
  for (const dialog of [dom.get("inspector"), dom.get("older")]) {
    Object.assign(dialog, {
      showModal() { dialog.open = true },
      close() { dialog.open = false; dialog.dispatch("close") },
    })
  }
  const sent: { path: string; init: RequestInit; body: Record<string, unknown> }[] = []
  async function request(path: string, init: RequestInit) {
    const body = JSON.parse(String(init.body))
    sent.push({ path, init, body })
    return Response.json(await reply(path, body))
  }
  new Function("document", "window", "fetch", script)(dom.document, dom.window, request)
  return { dom, input, sent, location, list: dom.get("list"), events: dom.get("events") }
}

test("the cross-project shell accepts only its exact script and style and keeps all handles off the page", async () => {
  const style = /<style>([\s\S]*)<\/style>/.exec(html)![1]!
  for (const value of [script, style]) expect(contentSecurityPolicy).toContain("'sha256-" + createHash("sha256").update(value).digest("base64") + "'")
  expect(contentSecurityPolicy).toContain("connect-src 'self'")
  expect(script).not.toMatch(/innerHTML|localStorage|sessionStorage|location\.(?:search|href|assign)|eval\(|document\.cookie/)
  const title = "<button onclick=alert(1)>"
  const { dom, list, events, sent } = tab(path => {
    if (path === "/catalog/all") return sessions([{ ...session, title }])
    if (path === "/catalog/history") return history([fact])
    return { status: "ok", entry: { ...record, body: { ...fact.fields, elapsed_ms: 0, revision: 12, prompt: "private prompt" } } }
  })
  await until("sessions", () => list.children.length === 1)
  expect(list.textContent).toContain(title)
  expect(list.descendants().filter(node => node.tag === "button")).toHaveLength(1)
  list.children[0]!.click()
  await until("history", () => events.children.length === 1)
  events.children[0]!.click()
  await until("detail", () => dom.text("detail").includes("subagent"))
  expect(dom.text("detail")).toContain("Plan revision12")
  expect(dom.text("detail")).toContain("0 ms")
  expect(dom.root.descendants().flatMap(node => node.strings()).join(" ")).not.toMatch(/opaque-|private prompt/)
  expect(sent.map(({ path, body }) => [path, body])).toEqual([
    ["/catalog/all", {}],
    ["/catalog/history", { handle: session.handle }],
    ["/catalog/history/entry", { handle: session.handle, entry: fact.entry }],
  ])
  for (const call of sent) expect(call.init).toMatchObject({
    method: "POST", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json", "X-Loom-Catalog": "1" },
  })
})

test("search reaches archived children across catalog pages and sparse filters continue to a two-digit revision", async () => {
  const { dom, list, events, sent, input } = tab((path, body) => {
    if (path === "/catalog/all") return body.continuation ? sessions([child]) : sessions([session], "p2")
    if (body.revision) return history([], "sparse")
    if (body.continuation === "sparse") return history([fact])
    return history([])
  })
  await until("first page", () => list.children.length === 1)
  input("catalog-query", "other")
  input("catalog-level", "child")
  input("catalog-archive", "archived").dispatch("change")
  await until("archived child", () => list.textContent.includes("Other"))
  list.children[0]!.click()
  await until("empty", () => dom.text("history-status").includes("No eligible"))
  input("history-query", "build")
  input("history-tool", "subagent")
  input("history-kind", "tool-finished")
  input("history-revision", "12")
  input("history-until", "2026-12-23")
  dom.get("history-filters").dispatch("submit", { preventDefault() {} })
  await until("sparse continuation", () => events.children.length === 1)
  expect(sent.slice(-2).map(item => item.body)).toEqual([
    { handle: child.handle, kind: "tool-finished", tool: "subagent", agent: "build", revision: 12, until: "2026-12-23T23:59:59.999Z" },
    { handle: child.handle, continuation: "sparse" },
  ])
})

test("pasted OpenCode IDs preserve case and bypass text matching while keeping the level and archive filters", async () => {
  const id = "ses_8D19_z-AB"
  const { dom, list, input, sent } = tab((_path, body) => body.session === id ? sessions([child]) : sessions([session], "next"))
  await until("first page", () => list.children.length === 1)
  input("catalog-query", id).dispatch("input")
  input("catalog-level", "child")
  input("catalog-archive", "archived").dispatch("change")
  await until("child by exact ID", () => list.textContent.includes("Other"))
  expect(sent.map(call => call.body)).toEqual([{}, { session: id }])
  expect(dom.root.textContent).not.toContain(id)
  input("catalog-archive", "open").dispatch("change")
  await until("no matching state", () => dom.text("catalog-status").includes("No matching"))
  expect(list.children).toHaveLength(0)
})

test("newer restores the first window and scroll without rereading the head or appending rows", async () => {
  const { dom, list, events, sent } = tab((path, body) => {
    if (path === "/catalog/all") return sessions([session])
    if (body.continuation) return history([{ ...fact, fields: { tool: "bash", status: "completed" } }])
    return history(Array.from({ length: 100 }, (_, i) => ({ ...fact, entry: fact.entry + i })), "older")
  })
  await until("catalog", () => list.children.length === 1)
  list.children[0]!.click()
  await until("page one", () => events.children.length === 100)
  events.scrollTop = 578
  dom.get("history-next").click()
  await until("page two", () => events.textContent.includes("bash"))
  expect(events.children).toHaveLength(1)
  dom.get("history-prev").click()
  await until("restored", () => events.children.length === 100)
  expect(events.scrollTop).toBe(578)
  expect(sent).toHaveLength(3)
})

test("switching sessions suppresses late replies and distinguishes unavailable history from an empty page", async () => {
  let resolve!: (value: unknown) => void
  const delayed = new Promise(done => { resolve = done })
  const { dom, list, events, sent } = tab((path, body) => {
    if (path === "/catalog/all") return sessions([session, child])
    return body.handle === child.handle ? { status: "history-unavailable" } : delayed
  })
  await until("two sessions", () => list.children.length === 2)
  list.children[0]!.click()
  list.children[1]!.click()
  await until("unavailable", () => dom.text("history-status").includes("unavailable"))
  expect(sent[1]!.init.signal?.aborted).toBe(true)
  resolve(history([fact]))
  await Bun.sleep(10)
  expect(events.children).toHaveLength(0)
  expect(dom.text("history-status")).toContain("unavailable")
})

test("a sparse scan resumes at the interrupted cursor and discards a changed source", async () => {
  let interrupted = false
  const { dom, list, events, sent } = tab((path, body) => {
    if (path === "/catalog/all") return sessions([session])
    if (!body.continuation) return history([], "sparse")
    if (body.continuation === "older") return { status: "changed" }
    if (interrupted) return history([fact], "older")
    interrupted = true
    return new Promise(() => {})
  })
  await until("catalog", () => list.children.length === 1)
  list.children[0]!.click()
  await until("scan", () => interrupted)
  dom.get("history-stop").click()
  expect(sent.at(-1)!.init.signal?.aborted).toBe(true)
  expect(dom.text("history-retry")).toBe("Resume")
  dom.get("history-retry").click()
  await until("resumed", () => events.children.length === 1)
  expect(sent.slice(-2).map(item => item.body.continuation)).toEqual(["sparse", "sparse"])
  dom.get("history-next").click()
  await until("change notice", () => dom.text("history-status").includes("source changed"))
  expect(events.children).toHaveLength(0)
})

test("older records require explicit lookup and keep an unverified store separate from the verified session", async () => {
  const grant = "b".repeat(64)
  function reply(path: string, body: Record<string, unknown>) {
    if (path === "/catalog/all") return sessions([session])
    if (path === "/catalog/older") return { status: "page", stores: [{ label: "Store 2", handle: "opaque-store" }] }
    if (body.handle === session.handle) return body.tool ? history([fact]) : history([])
    if (path === "/catalog/history/entry") return { status: "ok", entry: { ...record, body: fact.fields } }
    return history([fact])
  }
  const plain = tab(reply)
  await until("unpaired catalog", () => plain.list.children.length === 1)
  plain.list.children[0]!.click()
  plain.dom.get("older-open").click()
  expect(plain.dom.text("older-status")).toContain("bun run history:open")
  expect(plain.sent.map(call => call.path)).not.toContain("/catalog/older")

  const { dom, input, list, events, sent, location } = tab(reply, "#stores=" + grant)
  expect(location.hash).toBe("")
  await until("catalog", () => list.children.length === 1)
  list.children[0]!.click()
  await until("verified history", () => dom.text("history-status").includes("No eligible"))
  expect(sent.map(call => call.path)).toEqual(["/catalog/all", "/catalog/history"])
  input("history-tool", "subagent")
  dom.get("history-filters").dispatch("submit", { preventDefault() {} })
  await until("verified filter", () => events.children.length === 1)
  events.scrollTop = 55
  dom.get("older-open").click()
  await until("stores", () => dom.get("stores").children.length === 1)
  dom.get("stores").children[0]!.click()
  await until("older facts", () => events.children.length === 1)
  expect(dom.text("title")).toBe("Unverified store records · Store 2")
  expect(dom.text("heading")).not.toContain(session.title)
  expect(dom.text("metadata")).toContain("session lifetime are unknown")
  expect(sent[3]!.body).toEqual({ grant, handle: session.handle })
  expect(sent[4]!.body).toEqual({ handle: "opaque-store" })
  events.children[0]!.click()
  await until("store entry", () => dom.text("detail").includes("subagent"))
  expect(dom.text("detail-source")).toBe("Unverified store records · Store 2")
  expect(sent[5]!.body).toEqual({ handle: "opaque-store", entry: fact.entry })
  dom.get("close").click()
  expect(dom.root.descendants().flatMap(node => node.strings()).join(" ")).not.toContain(grant)
  dom.get("verified").click()
  expect(dom.text("title")).toBe(session.title)
  expect(events.children).toHaveLength(0)
  await until("restored verified history", () => events.children.length === 1)
  expect(events.scrollTop).toBe(55)
  expect(sent[6]!.body).toEqual({ handle: session.handle, tool: "subagent" })
  expect(JSON.stringify(sent.filter(call => call.path !== "/catalog/older"))).not.toContain(grant)
})

test("a failed host binding surfaces the specific compatibility diagnosis on All sessions", async () => {
  const { dom, sent } = tab(path => path === "/dashboard/status"
    ? { state: "unsupported", reason: "unsupported-launch", host: { version: "2.6.6" } } : { status: "unavailable" })
  await until("diagnosis", () => dom.text("catalog-status").includes("unsupported-launch"))
  expect(dom.text("catalog-problem")).toContain("OpenCode 2.6.6")
  expect(dom.text("catalog-problem")).toContain("opencode --standalone")
  expect(sent[1]?.body).toEqual({})
})

const report = { status: "page", report: "opaque-report", coverage: { total: 4, counted: 3 },
  dispatch: { total: 1, new: 0, resume: 1, aborted: 1, unsuccessful: 0, unknown: 0, confirmed: 1, distinctChildren: 1, timed: 1, succeeded: 0, running: 0 },
  recipients: [{ name: "reviewer", total: 1, new: 0, resume: 1, aborted: 1, unsuccessful: 0, unknown: 0, succeeded: 0, running: 0 }],
  totals: { records: 2, started: 1, finished: 1, errors: 0, skills: 0, assessmentLoads: 0, qaLoads: 0, assessments: 0, qa: 0, failedReviews: 0 },
  agents: [], tools: [], skills: [], initiatives: [{ action: "opaque-action", title: "Review", revisions: [12, 10, 1] }] }

test("the family summary drills into a dispatch, its caller evidence and its child without rescanning", async () => {
  const call = { agent: "reviewer", caller: "build", mode: "resume", confirmed: true, started_at: fact.recorded_at,
    elapsed_ms: 8205, call_ms: 0, call_status: "completed", outcome: "aborted", reason: "interrupted",
    child, session: { ...session, handle: "opaque-caller" }, entry: "opaque-start" }
  const { dom, list, sent } = tab((path, body) => {
    if (path === "/catalog/all") return sessions([session])
    if (path === "/catalog/history") return history([])
    if (path === "/catalog/members") return { status: "page", total: 1, members: [{ ...child, records: 2 }] }
    if (path === "/catalog/family") return body.report ? report : { status: "reading", report: report.report, phase: "sessions", sessions: 50, records: 0 }
    if (path === "/catalog/dispatches") return { status: "page", total: 1, rows: [call] }
    return { status: "ok", entry: { ...record, kind: "tool-started", body: { tool: "subagent" } } }
  })
  const find = (label: string) => dom.get("report-content").descendants().find(x => x.tag === "button" && x.textContent === label)
  await until("catalog", () => list.children.length === 1)
  list.children[0]!.click()
  dom.get("view-family").click()
  await until("summary", () => !!find("reviewer"))
  expect(dom.text("report-status")).toContain("3 of 4")
  expect(dom.text("report-status")).toContain("Partial totals")
  find("reviewer")!.click()
  await until("dispatch", () => !!find("Evidence"))
  expect(sent.at(-1)?.body).toEqual({ handle: session.handle, report: report.report, agent: "reviewer", offset: 0 })
  for (const value of ["8.205s", "0 ms", "Resumed", "interrupted"]) expect(dom.text("report-content")).toContain(value)
  find("Evidence")!.click()
  await until("start", () => dom.text("detail").includes("subagent"))
  expect(sent.at(-1)?.body).toEqual({ handle: "opaque-caller", entry: "opaque-start" })
  dom.get("close").click()
  find("reviewer")!.click()
  expect(dom.text("metadata")).toContain("Child")
  dom.get("report-back").click()
  await until("restored", () => !!find("Evidence"))
  expect(sent.filter(x => x.path === "/catalog/family")).toHaveLength(2)
  expect(dom.get("report-content").descendants().flatMap(node => node.strings()).join(" ")).not.toContain("opaque-")
})

test("initiative narrowing uses the selected revision, walks sparse windows and opens contributor evidence", async () => {
  const { dom, list, sent } = tab((path, body) => {
    if (path === "/catalog/all") return sessions([session])
    if (path === "/catalog/history") return history([])
    if (path === "/catalog/family") return report
    if (path === "/catalog/ledger") return { status: "page", nodes: [{ id: "wave", kind: "wave", title: "Twelve" }],
      ...(body.node ? { withheld: 2, next: "opaque-older", facts: [] } : { withheld: 0, next: null,
        facts: [{ ...fact, session: child, node: "task", revision: 12 }] }) }
    return { status: "ok", entry: { ...record, body: fact.fields } }
  })
  const content = dom.get("report-content")
  const selectors = () => content.descendants().filter(x => x.tag === "select")
  const row = () => content.descendants().find(x => x.tag === "button" && x.textContent.includes("Tool finished"))
  await until("catalog", () => list.children.length === 1)
  list.children[0]!.click()
  dom.get("view-ledger").click()
  await until("ledger", () => !!row())
  Object.assign(selectors()[1]!, { value: "12" }).dispatch("change")
  await until("nodes", () => selectors().length === 3)
  Object.assign(selectors()[2]!, { value: "wave" }).dispatch("change")
  await until("narrowed", () => !!row() && content.textContent.includes("2 records withheld"))
  expect(sent.at(-2)?.body).toMatchObject({ action: "opaque-action", revision: 12, node: "wave" })
  expect(sent.at(-1)?.body).toMatchObject({ action: "opaque-action", continuation: "opaque-older" })
  row()!.click()
  await until("detail", () => dom.text("detail").includes("subagent"))
  expect(sent.at(-1)?.body).toEqual({ handle: child.handle, entry: fact.entry })
})
