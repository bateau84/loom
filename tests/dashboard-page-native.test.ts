import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import { hostile, nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"

// These tests serve the real page from the real listener, backed by the real
// catalog over a fake native inventory, and run the page's own inline script
// against it. Only the browser is simulated: a small DOM built from the served
// markup (it refuses focus on hidden elements, as browsers do) and a history
// that fires popstate. The real-browser check is separate (installed review).

type Handler = (event: any) => void
class Events {
  private handlers = new Map<string, Handler[]>()
  addEventListener(type: string, handler: Handler) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]) }
  dispatch(type: string, event: object = {}) { for (const handler of this.handlers.get(type) ?? []) handler({ type, ...event }) }
}

class FakeNode extends Events {
  readonly attributes = new Map<string, string>()
  children: FakeNode[] = []
  parent?: FakeNode
  text = ""
  constructor(readonly tag: string, private dom: FakeDom) { super() }
  get id() { return this.attributes.get("id") ?? "" }
  get hidden() { return this.attributes.has("hidden") }
  set hidden(value: boolean) { if (value) this.attributes.set("hidden", ""); else this.attributes.delete("hidden") }
  get className() { return this.attributes.get("class") ?? "" }
  set className(value: string) { this.attributes.set("class", value) }
  set href(value: string) { this.attributes.set("href", value) }
  get href() { return this.attributes.get("href") ?? "" }
  get classList() {
    const node = this
    return {
      toggle(name: string, force?: boolean) {
        const names = node.className.split(/\s+/).filter(Boolean)
        const has = names.includes(name)
        const want = force ?? !has
        node.className = (want ? [...new Set([...names, name])] : names.filter(value => value !== name)).join(" ")
        return want
      },
      add(name: string) { const names = node.className.split(/\s+/).filter(Boolean); node.className = [...new Set([...names, name])].join(" ") },
      contains(name: string) { return node.className.split(/\s+/).includes(name) },
    }
  }
  get textContent(): string { return this.tag === "#text" ? this.text : this.text + this.children.map(child => child.textContent).join("") }
  set textContent(value: string) { this.children = []; this.text = String(value) }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)) }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  removeAttribute(name: string) { this.attributes.delete(name) }
  appendChild(child: FakeNode) { child.parent = this; this.children.push(child); return child }
  replaceChildren(...nodes: FakeNode[]) { this.children = []; this.text = ""; for (const node of nodes) this.appendChild(node) }
  focus() { if (this.dom.rendered(this)) this.dom.active = this }
  contains(other: FakeNode | undefined): boolean { return !!other && (other === this || this.contains(other.parent)) }
  click() { if (this.dom.rendered(this)) this.dispatch("click", { preventDefault() {} }) }
  descendants(): FakeNode[] { return this.children.flatMap(child => [child, ...child.descendants()]) }
  strings() { return [this.tag === "#text" ? this.text : this.text, ...this.attributes.values()] }
}

// The page's own stylesheet decides what is visible, so the fake reads it:
// `display` declarations of simple selectors (tag, .class, #id, descendant
// combinator), including rules inside @media (max-width) blocks that apply at
// the viewport width. Later rules win; specificity, pseudo-classes and other
// properties are not modelled, so a selector this does not understand is
// ignored rather than guessed. A hidden Session link must not take focus.
type DisplayRule = { selector: string[][]; display: string }
function displayRules(css: string, viewport: number): DisplayRule[] {
  const rules: DisplayRule[] = []
  const walk = (text: string) => {
    let rest = text
    while (rest.trim()) {
      const open = rest.indexOf("{")
      const header = rest.slice(0, open).trim()
      let depth = 0, close = open
      for (let i = open; i < rest.length; i++) {
        if (rest[i] === "{") depth++
        else if (rest[i] === "}" && --depth === 0) { close = i; break }
      }
      const inner = rest.slice(open + 1, close)
      rest = rest.slice(close + 1)
      if (header.startsWith("@media")) {
        const width = /\(max-width:(\d+)px\)/.exec(header)
        if (width && viewport <= Number(width[1])) walk(inner)
        continue
      }
      const display = /(?:^|;)display:([a-z-]+)/.exec(inner)?.[1]
      if (!display) continue
      for (const selector of header.split(",")) {
        if (/[:\[>+~*]/.test(selector)) continue
        rules.push({ selector: selector.trim().split(/\s+/).map(part => part.match(/[.#]?[a-zA-Z0-9_-]+/g) ?? []), display })
      }
    }
  }
  walk(css)
  return rules
}

class FakeDom {
  readonly byId = new Map<string, FakeNode>()
  readonly root: FakeNode
  readonly rules: DisplayRule[]
  active: FakeNode | undefined
  title = ""
  readonly document: Events & { getElementById(id: string): FakeNode | null; createElement(tag: string): FakeNode; title: string; visibilityState: string; activeElement: FakeNode | null }
  readonly window = new Events()
  constructor(html: string, viewport = 1280) {
    this.root = new FakeNode("#root", this)
    this.rules = displayRules(/<style>([\s\S]*?)<\/style>/.exec(html)![1]!.replace(/\n/g, ""), viewport)
    const markup = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<script>[\s\S]*?<\/script>/, "")
    const stack: FakeNode[] = [this.root]
    const voidTags = new Set(["meta", "br", "hr", "img", "link", "input", "path"])
    for (const [, close, tag, attributes, selfClose, text] of markup.matchAll(/<!doctype[^>]*>|<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>|([^<]+)/gi)) {
      if (text !== undefined) {
        if (text.trim()) { const node = new FakeNode("#text", this); node.text = text; stack.at(-1)!.appendChild(node) }
        continue
      }
      if (!tag) continue
      const name = tag.toLowerCase()
      if (close) {
        while (stack.length > 1 && stack.pop()!.tag !== name);
        continue
      }
      const node = new FakeNode(name, this)
      for (const [, key, value] of attributes!.matchAll(/([a-zA-Z-]+)(?:="([^"]*)")?/g)) node.attributes.set(key!, value ?? "")
      if (name === "noscript") node.hidden = true
      stack.at(-1)!.appendChild(node)
      if (node.id) this.byId.set(node.id, node)
      if (!selfClose && !voidTags.has(name)) stack.push(node)
    }
    const dom = this
    const events = new Events()
    this.document = Object.defineProperties(events, {
      getElementById: { value: (id: string) => this.byId.get(id) ?? null },
      createElement: { value: (tag: string) => new FakeNode(tag, dom) },
      title: { get: () => dom.title, set: (value: string) => { dom.title = value } },
      visibilityState: { get: () => "visible" },
      activeElement: { get: () => dom.active ?? null },
    }) as FakeDom["document"]
  }
  get(id: string) {
    const node = this.byId.get(id)
    if (!node) throw new Error(`no element ${id}`)
    return node
  }
  private matches(node: FakeNode, selector: string[][]): boolean {
    const compound = (target: FakeNode, parts: string[]) => parts.every(part =>
      part[0] === "." ? target.className.split(/\s+/).includes(part.slice(1)) : part[0] === "#" ? target.id === part.slice(1) : target.tag === part)
    let at: FakeNode | undefined = node
    for (let i = selector.length - 1; i >= 0; i--) {
      if (i === selector.length - 1) { if (!compound(at!, selector[i]!)) return false; at = at!.parent; continue }
      while (at && !compound(at, selector[i]!)) at = at.parent
      if (!at) return false
      at = at.parent
    }
    return true
  }
  /** Not rendered when hidden, or when the stylesheet's last matching rule says display:none, for it or an ancestor. */
  rendered(node: FakeNode | undefined): boolean {
    if (!node) return false
    if (node.tag === "#root") return true
    if (node.hidden) return false
    const matching = this.rules.filter(rule => this.matches(node, rule.selector))
    if (matching.at(-1)?.display === "none") return false
    return this.rendered(node.parent)
  }
  views() { return ["list", "session", "changed", "unavailable"].filter(name => this.rendered(this.get(name === "unavailable" ? "view-unavailable" : `view-${name}`))) }
  text(id: string) { return this.get(id).textContent }
  links() { return this.get("sessions").descendants().filter(node => node.tag === "a") }
  labels() { return this.links().map(node => node.textContent) }
  visible(id: string) { return this.rendered(this.get(id)) }
  all() { return [...this.root.descendants()].flatMap(node => node.strings()).concat(this.title) }
}

class FakeHistory {
  entries: unknown[] = [null]
  index = 0
  constructor(private window: Events) {}
  get state() { return this.entries[this.index] }
  pushState(state: unknown, _title: string, url?: unknown) {
    if (url !== undefined) throw new Error("the page must never change its address")
    this.entries = [...this.entries.slice(0, this.index + 1), structuredClone(state)]
    this.index++
  }
  replaceState(state: unknown, _title: string, url?: unknown) {
    if (url !== undefined) throw new Error("the page must never change its address")
    this.entries[this.index] = structuredClone(state)
  }
  go(delta: number) {
    const target = this.index + delta
    if (target < 0 || target >= this.entries.length) return
    this.index = target
    setTimeout(() => this.window.dispatch("popstate", { state: this.state }), 0)
  }
  back() { this.go(-1) }
  forward() { this.go(1) }
}

type Sent = { path: string; headers: Record<string, string>; body: string; init: RequestInit }

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function until(label: string, ready: () => boolean) {
  for (let attempt = 0; attempt < 600; attempt++) {
    if (ready()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

type Intercept = (path: string, body: string) => Promise<Response> | Response | void

// Opens the site the way a tab would: GET the root, then run its inline script.
// Browsers add Origin to same-origin POSTs; Bun's fetch does not, so add it here.
async function openTab(origin: string, intercept?: Intercept, viewport = 1280) {
  const page = await fetch(`${origin}/`)
  expect(page.status).toBe(200)
  const html = await page.text()
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
  const dom = new FakeDom(html, viewport)
  const history = new FakeHistory(dom.window)
  const sent: Sent[] = []
  let fail = false
  const tabFetch = (path: string, init: RequestInit & { headers: Record<string, string> }) => {
    const body = String(init.body ?? "")
    sent.push({ path, headers: { ...init.headers }, body, init })
    if (fail) return Promise.reject(new TypeError("Failed to fetch"))
    const injected = intercept?.(path, body)
    if (injected) return Promise.resolve(injected)
    return fetch(`${origin}${path}`, { ...init, headers: { ...init.headers, Origin: origin } })
  }
  new Function("document", "window", "location", "history", "fetch", "AbortController", "setTimeout", "clearTimeout", "crypto", script)(
    dom.document, dom.window, { origin }, history, tabFetch, AbortController, setTimeout, clearTimeout, crypto)
  return {
    html, script, dom, history, sent,
    count: (path: string) => sent.filter(request => request.path === path).length,
    active: () => dom.active?.id || dom.active?.textContent,
    click: (id: string) => dom.get(id).click(),
    open: (label: string) => dom.links().find(node => node.textContent === label)!.click(),
    setNetwork: (up: boolean) => { fail = !up },
  }
}

const rowsOf = (count: number, extra: Partial<NativeRow> = {}): NativeRow[] => Array.from({ length: count }, (_, i) => ({ id: `ses_${i}`, ...extra }))

async function withSite<T>(inventory: ReturnType<typeof nativeInventory> | undefined, body: (origin: string) => Promise<T>) {
  const port = await freePort()
  const listener = await startDashboardListener(port, { catalog: inventory?.catalog })
  try { return await body(`http://127.0.0.1:${port}`) } finally { await listener?.close(); inventory?.dispose() }
}

test("the served page is inert, self-contained and allowed only by exact content hashes", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const response = await fetch(`${origin}/`)
    const html = await response.text()
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
    const style = /<style>([\s\S]*)<\/style>/.exec(html)![1]!
    const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`
    const policy = response.headers.get("content-security-policy")!
    expect(policy).toContain(`script-src ${hash(script)};`)
    expect(policy).toContain(`style-src ${hash(style)};`)
    for (const directive of ["default-src 'none'", "connect-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"]) expect(policy).toContain(directive)
    expect(policy).not.toContain("unsafe")
    expect(response.headers.get("cache-control")).toBe("no-store")
    // Everything outside the one script and style block is markup that cannot load or run anything.
    const markup = html.replace(script, "").replace(style, "")
    expect(markup).not.toMatch(/\son[a-z]+=|\ssrc=|\sstyle=|javascript:|https?:\/\/(?!www\.w3\.org)/i)
    // Server text can only become text; nothing is stored beyond history.state, and the address never changes.
    expect(script).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\b|location\.(hash|search|href|assign|replace)|innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|WebSocket|EventSource|sendBeacon|postMessage|console\.|Authorization|Bearer/)
    expect([...new Set([...script.matchAll(/history\.(\w+)/g)].map(match => match[1]))].sort()).toEqual(["back", "pushState", "replaceState", "state"])
    for (const call of script.matchAll(/history\.(?:push|replace)State\(([^)]*)\)/g)) expect(call[1]!.split(",").pop()!.trim()).toBe('""')
    expect(html.toLowerCase()).not.toContain("pair")
    const tab = await openTab(origin)
    await until("first read", () => tab.dom.visible("view-list") && tab.dom.labels().length === 2)
  })
})

test("every control is a native button or link in reading order, with no web approval or credential field", async () => {
  await withSite(undefined, async origin => {
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    const buttons = [...markup.matchAll(/<button\b[^>]*>/g)].map(([tag]) => ({ id: /\bid="([^"]*)"/.exec(tag)![1], type: /\btype="([^"]*)"/.exec(tag)?.[1] }))
    expect(buttons).toEqual(["browse", "prev", "next", "restart", "retry-unavailable"].map(id => ({ id, type: "button" })))
    expect([...markup.matchAll(/<a\b[^>]*\bid="([^"]*)"/g)].map(match => match[1])).toEqual(["skip", "project", "back"])
    expect([...markup.matchAll(/\btabindex="([^"]*)"/g)].every(([, value]) => value === "-1")).toBe(true)
    expect(markup).not.toMatch(/<(input|select|textarea|form|details)\b|\brole="(?!status")/)
    expect(markup.indexOf('id="skip"')).toBeLessThan(markup.indexOf("<header>"))
    expect(markup).toContain('aria-label="Project and Sessions"')
  })
})

test("opening the site goes straight to the neutral Session list with no pairing step", async () => {
  const inventory = nativeInventory([
    { id: hostile.id, title: hostile.title, archived: true },
    { id: "ses_child", title: "child", parentID: hostile.id },
    { id: "ses_unlinked", title: "unlinked" },
    { id: "ses_foreign", title: "foreign", local: false },
  ])
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    expect(tab.dom.labels()).toEqual(["Session 1", "Session 2", "Session 3"])
    expect(tab.sent.map(request => request.path)).toEqual(["/catalog/sessions"])
    expect(tab.sent[0]!.body).toBe("{}")
    expect(tab.sent[0]!.headers).toEqual({ "Content-Type": "application/json", "X-Loom-Catalog": "1" })
    expect(tab.sent[0]!.init).toMatchObject({ method: "POST", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" })
    expect(tab.dom.views()).toEqual(["list"])
    expect(tab.dom.text("group-heading")).toBe("Unknown working directory")
    expect(tab.dom.get("sessions").getAttribute("aria-busy")).toBe("false")
    expect(tab.dom.title).toBe("Sessions · Loom Ltd.")
    expect(tab.dom.text("list-status")).toBe("Loading Sessions…")
    expect(tab.dom.visible("list-status")).toBe(false)
    expect(tab.dom.text("coverage")).toContain("Showing 3 Sessions")
    expect(tab.dom.text("announce")).toBe(tab.dom.text("coverage"))
    expect(tab.dom.text("main")).toContain("other open instances aren't included")
    // Opening the site does not steal focus from the skip link, and no hostile or native text is present.
    expect(tab.dom.active).toBeUndefined()
    const text = tab.dom.all().join("\n")
    for (const leaked of [hostile.id, "onerror", "passwd", "ses_child", "ses_unlinked", "ses_foreign", "unlinked", "foreign"]) expect(text).not.toContain(leaked)
    expect(text).not.toMatch(/pair|disconnect|token|approve/i)
    expect(tab.dom.get("prev").hidden).toBe(true)
    expect(tab.dom.get("next").hidden).toBe(true)
  })
})

test("selecting a Session says history is unavailable; Back returns to the same link by keyboard-operable controls", async () => {
  const inventory = nativeInventory(rowsOf(4, { title: "secret title" }))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 3")
    await until("session view", () => tab.dom.views()[0] === "session")
    expect(tab.dom.text("h-session")).toBe("Session 3")
    expect(tab.dom.title).toBe("Session 3 · Loom Ltd.")
    expect(tab.active()).toBe("h-session")
    expect(tab.dom.text("view-session")).toContain("History isn't available for this Session yet")
    expect(tab.dom.text("view-session")).toContain("other open instances aren't included")
    expect(JSON.parse(tab.sent.at(-1)!.body)).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(tab.dom.links().map(link => link.getAttribute("aria-current"))).toEqual([null, null, "true", null])
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("false")
    // The address never changes; state holds only opaque handles.
    const state = tab.history.state as Record<string, unknown>
    expect(state).toMatchObject({ view: "session", n: 1 })
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_|secret/)
    // Back to Sessions, via the page's own control, restores the list with focus on the link that opened it.
    tab.click("back")
    await until("restored list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 4 && tab.active() === "Session 3")
    expect(tab.count("/catalog/sessions")).toBe(2)
    expect(tab.dom.links()[2]!.getAttribute("aria-current")).toBeNull()
    // The list is the rail: it is open again, and its aria-expanded agrees.
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(false)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // Forward restores the Session, rechecked with a fresh read.
    tab.history.forward()
    await until("forward session", () => tab.dom.views()[0] === "session" && tab.active() === "h-session")
    expect(tab.count("/catalog/session")).toBe(2)
    expect(tab.dom.text("h-session")).toBe("Session 3")
    // Choosing another Session from the rail adds a destination and keeps one return path.
    tab.open("Session 1")
    await until("second session", () => tab.dom.text("h-session") === "Session 1")
    expect(tab.history.index).toBe(2)
    tab.history.back()
    await until("back to session 3", () => tab.dom.text("h-session") === "Session 3")
  })
})

test("the fake browser honours the page's own stylesheet: a collapsed rail hides its Sessions at 320 px only", async () => {
  for (const [viewport, hidden] of [[320, true], [760, true], [761, false], [1280, false]] as const) {
    await withSite(nativeInventory(rowsOf(2)), async origin => {
      const tab = await openTab(origin, undefined, viewport)
      await until("list", () => tab.dom.labels().length === 2)
      expect(tab.dom.visible("browse")).toBe(viewport <= 760)
      tab.open("Session 1")
      await until("session", () => tab.dom.views()[0] === "session")
      expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
      expect(tab.dom.rendered(tab.dom.links()[0])).toBe(!hidden)
      // A hidden link cannot take focus, as in a real browser.
      tab.dom.links()[0]!.focus()
      expect(tab.dom.active === tab.dom.links()[0]).toBe(!hidden)
    })
  }
})

test("at 320 px Back to Sessions, browser Back and Forward reopen the rail and focus the Session that was opened", async () => {
  await withSite(nativeInventory(rowsOf(4)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 3")
    await until("session", () => tab.dom.views()[0] === "session")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    // The page's own control.
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list" && tab.active() === "Session 3")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(false)
    // Forward restores the detail and collapses; browser Back returns the same way.
    tab.history.forward()
    await until("forward", () => tab.dom.views()[0] === "session" && tab.active() === "h-session")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    tab.history.back()
    await until("browser back", () => tab.dom.views()[0] === "list" && tab.active() === "Session 3")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // A reader who closed the list by hand still gets it back on return.
    tab.click("browse")
    expect(tab.dom.rendered(tab.dom.links()[2])).toBe(false)
    tab.open("Session 3")
  })
})

test("at 320 px a Session reached by browsing the rail still returns to the list with its link focused", async () => {
  await withSite(nativeInventory(rowsOf(3)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("first", () => tab.dom.text("h-session") === "Session 1")
    tab.click("browse")
    expect(tab.dom.rendered(tab.dom.links()[1])).toBe(true)
    tab.open("Session 2")
    await until("second", () => tab.dom.text("h-session") === "Session 2")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 2")
    expect(tab.dom.rendered(tab.dom.links()[1])).toBe(true)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
  })
})

test("Back to Sessions after moving between Sessions lands on the list and leaves browser Back and Forward in order", async () => {
  await withSite(nativeInventory(rowsOf(60)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    tab.click("next")
    await until("second page", () => tab.dom.labels()[0] === "Session 51")
    tab.open("Session 52")
    await until("detail one", () => tab.dom.text("h-session") === "Session 52")
    tab.open("Session 55")
    await until("detail two", () => tab.dom.text("h-session") === "Session 55")
    const entries = tab.history.entries.length
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels()[0] === "Session 51")
    // The list the Session came from, not the previous detail, and its link has focus.
    expect(tab.dom.views()).toEqual(["list"])
    expect(tab.active()).toBe("Session 55")
    expect(tab.dom.get("prev").hidden).toBe(false)
    expect(tab.history.entries.length).toBe(entries + 1)
    expect(tab.history.index).toBe(entries)
    // Ordinary browser Back keeps its destinations: detail two, detail one, then the list.
    tab.history.back()
    await until("back to two", () => tab.dom.views()[0] === "session" && tab.dom.text("h-session") === "Session 55")
    tab.history.back()
    await until("back to one", () => tab.dom.views()[0] === "session" && tab.dom.text("h-session") === "Session 52")
    tab.history.back()
    await until("back to list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 52")
    // Forward walks the same way, including the new list entry.
    for (const label of ["Session 52", "Session 55"]) {
      tab.history.forward()
      await until("forward to " + label, () => tab.dom.views()[0] === "session" && tab.dom.text("h-session") === label)
    }
    tab.history.forward()
    await until("forward to list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 55")
    // From a detail that was reached straight from the list, Back to Sessions is the browser's own Back.
    tab.open("Session 54")
    await until("detail", () => tab.dom.text("h-session") === "Session 54")
    const before = tab.history.entries.length
    tab.click("back")
    await until("plain back", () => tab.dom.views()[0] === "list" && tab.active() === "Session 54")
    expect(tab.history.entries.length).toBe(before)
  })
})

test("browse control opens and closes the rail without changing the view (narrow layouts only)", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 2)
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    tab.click("browse")
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("false")
    expect(tab.dom.get("rail").classList.contains("collapsed")).toBe(true)
    tab.click("browse")
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    expect(tab.dom.views()).toEqual(["list"])
  })
})

test("a partial list offers More Sessions and Previous Sessions, and says it is partial", async () => {
  const inventory = nativeInventory(rowsOf(60))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    expect(tab.dom.text("coverage")).toContain("More Sessions are available. This list is partial.")
    expect(tab.dom.get("next").hidden).toBe(false)
    expect(tab.dom.get("prev").hidden).toBe(true)
    tab.click("next")
    await until("second page", () => tab.dom.labels().length === 10 && tab.dom.labels()[0] === "Session 51")
    expect(tab.dom.text("coverage")).toContain("read the list to its end")
    expect(tab.dom.get("next").hidden).toBe(true)
    expect(tab.dom.get("prev").hidden).toBe(false)
    expect(tab.active()).toBe("Session 51")
    // Previous Sessions returns to the first page by its private continuation trail.
    tab.click("prev")
    await until("first again", () => tab.dom.labels().length === 50 && tab.dom.labels()[0] === "Session 1")
    expect(tab.dom.get("prev").hidden).toBe(true)
    // Back and Forward re-read the same destinations.
    tab.history.back()
    await until("back to second page", () => tab.dom.labels()[0] === "Session 51")
    tab.history.back()
    await until("back to first page", () => tab.dom.labels()[0] === "Session 1" && tab.dom.labels().length === 50)
    expect(inventory.requests.filter(cursor => cursor === undefined).length).toBeGreaterThanOrEqual(3)
  })
})

test("a final page of the pinned host still has a next cursor; an empty trailing page is not reported as an empty project", async () => {
  await withSite(nativeInventory(rowsOf(30)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 30)
    expect(tab.dom.get("next").hidden).toBe(false)
    tab.click("next")
    await until("empty trailing page", () => tab.dom.text("coverage").startsWith("No more Sessions"))
    expect(tab.dom.labels()).toEqual([])
    expect(tab.dom.text("coverage")).not.toContain("No Sessions found in this project")
    expect(tab.dom.get("prev").hidden).toBe(false)
  })
})

test("sparse pages are not an empty project: zero rows with more to read says so and can continue", async () => {
  const rows: NativeRow[] = [...rowsOf(6 * 50, { local: false }).map((row, i) => ({ ...row, id: `ses_foreign_${i}` })), { id: "ses_found" }]
  await withSite(nativeInventory(rows), async origin => {
    const tab = await openTab(origin)
    await until("sparse answer", () => tab.dom.text("coverage").includes("found no Sessions yet"))
    expect(tab.dom.labels()).toEqual([])
    expect(tab.dom.text("coverage")).toContain("does not mean this project has none")
    expect(tab.dom.text("coverage")).not.toContain("No Sessions found in this project")
    expect(tab.dom.get("next").hidden).toBe(false)
    tab.click("next")
    await until("found", () => tab.dom.labels().length === 1)
  })
})

test("confirmed empty, unreadable and unreachable are different states, each with a way forward", async () => {
  const inventory = nativeInventory([])
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("empty", () => tab.dom.text("coverage").includes("No Sessions found in this project"))
    expect(tab.dom.views()).toEqual(["list"])
    // The catalog cannot be read: not "no Sessions".
    inventory.state.fail = true
    tab.click("project")
    await until("unavailable", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("h-unavailable")).toBe("Catalog unavailable")
    expect(tab.dom.text("down-text")).toContain("does not mean there are no Sessions")
    expect(tab.dom.text("coverage")).toBe("")
    expect(tab.dom.title).toBe("Catalog unavailable · Loom Ltd.")
    expect(tab.active()).toBe("h-unavailable")
    expect(tab.dom.text("announce")).toContain("Catalog unavailable")
    expect(tab.dom.all().join("\n")).not.toContain("secret")
    // Retry reads again and recovers once the owner can.
    inventory.state.fail = false
    inventory.state.rows = rowsOf(2)
    tab.click("retry-unavailable")
    await until("recovered", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 2)
    expect(tab.active()).toBe("h-list")
    // Loom itself unreachable.
    tab.setNetwork(false)
    tab.click("project")
    await until("unreachable", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toContain("couldn't be reached")
    expect(tab.dom.text("down-text")).toContain("Reopen " + origin + "/ from this computer while Loom is running.")
    tab.setNetwork(true)
    tab.click("retry-unavailable")
    await until("reachable again", () => tab.dom.views()[0] === "list")
  })
})

test("a disposed owner leaves the page unavailable, never empty", async () => {
  const inventory = nativeInventory(rowsOf(3))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    inventory.dispose()
    tab.open("Session 2")
    await until("changed after disposal", () => tab.dom.views()[0] === "changed")
    tab.click("restart")
    await until("unavailable after restart", () => tab.dom.views()[0] === "unavailable")
    tab.click("retry-unavailable")
    await until("still unavailable", () => tab.count("/catalog/sessions") === 3 && tab.dom.views()[0] === "unavailable")
    expect(tab.dom.labels()).toEqual([])
  })
})

test("a stale handle starts a fresh read at the root instead of showing old data", async () => {
  const inventory = nativeInventory(rowsOf(3))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    inventory.state.getFails.add("ses_1")
    tab.open("Session 2")
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.text("h-changed")).toBe("This view changed")
    expect(tab.dom.labels()).toEqual([])
    expect(tab.active()).toBe("h-changed")
    expect(tab.dom.title).toBe("This view changed · Loom Ltd.")
    expect(tab.history.index).toBe(0)
    tab.click("restart")
    await until("fresh read", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 3)
    expect(tab.dom.labels()).toEqual(["Session 1", "Session 2", "Session 3"])
    expect(tab.active()).toBe("h-list")
    // A state from another page lifetime (reload, restored tab) is never replayed.
    const before = tab.sent.length
    tab.dom.window.dispatch("popstate", { state: { app: "loom-catalog", epoch: "0000000000000000", n: 1, view: "session", handle: "a".repeat(64), list: { cont: null, trail: [] } } })
    await until("foreign state", () => tab.dom.views()[0] === "changed")
    tab.dom.window.dispatch("popstate", { state: null })
    expect(tab.sent.length).toBe(before)
    expect(tab.dom.labels()).toEqual([])
  })
})

test("late answers for an abandoned selection are ignored", async () => {
  const inventory = nativeInventory(rowsOf(3))
  await withSite(inventory, async origin => {
    let held: ((response: Response) => void) | undefined
    let firstSelect = true
    const tab = await openTab(origin, (path, body) => {
      if (path !== "/catalog/session" || !firstSelect) return
      firstSelect = false
      return new Promise<Response>(resolve => { held = resolve; void body })
    })
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("held", () => held !== undefined)
    tab.open("Session 3")
    await until("session 3", () => tab.dom.text("h-session") === "Session 3")
    held!(new Response(JSON.stringify({ status: "ok", label: "Session 1" }), { status: 200, headers: { "Content-Type": "application/json" } }))
    await new Promise(resolve => setTimeout(resolve, 30))
    expect(tab.dom.text("h-session")).toBe("Session 3")
    expect(tab.history.index).toBe(1)
  })
})

test("double activation does not stack requests", async () => {
  await withSite(nativeInventory(rowsOf(60)), async origin => {
    const tab = await openTab(origin)
    await until("first page", () => tab.dom.labels().length === 50)
    tab.click("next")
    tab.click("next")
    await until("second page", () => tab.dom.labels().length === 10)
    expect(tab.count("/catalog/sessions")).toBe(2)
  })
})

test("unexpected, forged or hostile answers become a plain failure with no markup", async () => {
  const hostileLabel = "<img src=x onerror=alert(1)>"
  const answers: Array<{ answer: unknown; status?: number }> = [
    { answer: { status: "ok", rows: [{ handle: "a".repeat(64), label: hostileLabel }], coverage: "end-reached", continuation: null } },
    { answer: { status: "ok", rows: [{ handle: "not-a-handle", label: "Session 1" }], coverage: "end-reached", continuation: null } },
    { answer: { status: "ok", rows: [], coverage: "everything", continuation: null } },
    { answer: { status: "ok", rows: [], coverage: "end-reached", continuation: "ses_native_cursor" } },
    { answer: { status: "ok", rows: Array.from({ length: 201 }, (_, i) => ({ handle: "a".repeat(64), label: `Session ${i + 1}` })), coverage: "end-reached", continuation: null } },
    { answer: { rows: [] } },
    { answer: "text", status: 200 },
    { answer: {}, status: 500 },
  ]
  for (const { answer, status } of answers) {
    await withSite(nativeInventory(rowsOf(1)), async origin => {
      const tab = await openTab(origin, path => path === "/catalog/sessions"
        ? new Response(typeof answer === "string" ? answer : JSON.stringify(answer), { status: status ?? 200 }) : undefined)
      await until("failure", () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text")).toStartWith("Loom gave an unexpected answer (status ")
      expect(tab.dom.labels()).toEqual([])
      expect(tab.dom.all().join("\n")).not.toContain("<img")
    })
  }
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin, path => path === "/catalog/session"
      ? new Response(JSON.stringify({ status: "ok", label: hostileLabel }), { status: 200 }) : undefined)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("failure", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.all().join("\n")).not.toContain("<img")
  })
})

test("a failed selection read leaves the list in place with a named failure and focus on the link", async () => {
  await withSite(nativeInventory(rowsOf(2)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.setNetwork(false)
    tab.open("Session 2")
    await until("notice", () => tab.dom.visible("list-status"))
    expect(tab.dom.text("list-status")).toContain("Couldn't open Session 2.")
    expect(tab.active()).toBe("Session 2")
    expect(tab.dom.labels()).toEqual(["Session 1", "Session 2"])
    expect(tab.history.index).toBe(0)
  })
})

test("the catalog headers are the only route to data: the page never calls the listener without them", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    for (const request of tab.sent) expect(request.headers[CATALOG_HEADER === "x-loom-catalog" ? "X-Loom-Catalog" : CATALOG_HEADER]).toBe("1")
  })
})
