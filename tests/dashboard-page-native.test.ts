import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { CATALOG_HEADER, startDashboardListener } from "../src/dashboard-listener.js"
import type { SessionTimelinePosition } from "../src/engineering-history.js"
import { hostile, nativeInventory, type NativeRow } from "./helpers/fake-native-inventory.js"
import { witnessedJournal, type WitnessedJournal } from "./helpers/witnessed-journal.js"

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
  // Like a browser, focusing brings the element into view unless told not to; geometry is the fake's simple model.
  focus(options?: { preventScroll?: boolean }) {
    if (!this.dom.rendered(this)) return
    this.dom.active = this
    if (!options?.preventScroll) this.dom.reveal(this)
  }
  getBoundingClientRect() { return this.dom.rect(this) }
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
  readonly window: Events & { scrollY: number; scrollTo(x: number, y: number): void }
  // A minimal layout so viewport continuity can be tested apart from focus: journal entries stack below a 400 px
  // header at `rowHeight` each; the later-activity and way-back controls sit below them; everything else is at the top.
  scrollY = 0
  rowHeight = 80
  readonly viewportHeight = 700
  private docTop(node: FakeNode): number {
    const entries = this.get("journal").descendants().filter(candidate => candidate.tag === "li")
    const index = entries.indexOf(node)
    if (index >= 0) return 400 + index * this.rowHeight
    return ["more", "back", "return"].includes(node.id) ? 400 + entries.length * this.rowHeight + 200 : 0
  }
  private contentHeight() { return 400 + this.get("journal").descendants().filter(node => node.tag === "li").length * this.rowHeight + 400 }
  rect(node: FakeNode) { const top = this.docTop(node) - this.scrollY; return { top, bottom: top + (node.tag === "li" ? this.rowHeight : 40) } }
  /** What a browser does for focus(): scroll only when the element is out of view. */
  reveal(node: FakeNode) { const top = this.docTop(node) - this.scrollY; if (top < 0 || top > this.viewportHeight - 40) this.scrollY = this.docTop(node) }
  scrollTo(y: number) { this.scrollY = Math.max(0, Math.min(y, Math.max(0, this.contentHeight() - this.viewportHeight))) }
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
    this.window = Object.defineProperties(new Events(), {
      scrollY: { get: () => dom.scrollY },
      scrollTo: { value: (_x: number, y: number) => dom.scrollTo(y) },
    }) as FakeDom["window"]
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
  scrollRestoration = "auto"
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

// The site serves the real catalog and the real Session journal over a real Store and witness;
// `site` writes facts the way the plugin's hooks do and holds the family reads.
async function withSite<T>(inventory: ReturnType<typeof nativeInventory> | undefined, body: (origin: string, site: WitnessedJournal) => Promise<T>, options: { familyQualified?: boolean } = {}) {
  const port = await freePort()
  const site = inventory ? witnessedJournal(inventory, options) : undefined
  const listener = await startDashboardListener(port, { catalog: inventory?.catalog, journal: site?.journal })
  try { return await body(`http://127.0.0.1:${port}`, site as WitnessedJournal) } finally { await listener?.close(); inventory?.dispose(); site?.close() }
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
    expect([...new Set([...script.matchAll(/history\.(\w+)/g)].map(match => match[1]))].sort()).toEqual(["back", "pushState", "replaceState", "scrollRestoration", "state"])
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
    expect(buttons).toEqual(["browse", "prev", "next", "more", "restart", "retry-unavailable"].map(id => ({ id, type: "button" })))
    expect([...markup.matchAll(/<a\b[^>]*\bid="([^"]*)"/g)].map(match => match[1])).toEqual(["skip", "project", "return", "back"])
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

test("selecting a Session opens its journal in one request, with an honest empty state when nothing was verified; Back returns to the same link", async () => {
  const inventory = nativeInventory(rowsOf(4, { title: "secret title" }))
  await withSite(inventory, async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 3")
    await until("session view", () => tab.dom.views()[0] === "session")
    expect(tab.dom.text("h-session")).toBe("Session 3")
    expect(tab.dom.title).toBe("Session 3 · Loom Ltd.")
    expect(tab.active()).toBe("h-session")
    expect(tab.dom.text("view-session")).toContain("No verified activity to show")
    expect(tab.dom.text("view-session")).toContain("Shows only activity this OpenCode instance recorded and could verify. Earlier work, other instances and some later activity may be missing.")
    expect(tab.dom.text("view-session")).toContain("other open instances aren't included")
    expect(tab.sent.at(-1)!.path).toBe("/catalog/session/timeline")
    expect(tab.count("/catalog/session")).toBe(0) // The journal route is the only request; the catalog's select is not its authority.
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
    expect(tab.count("/catalog/session/timeline")).toBe(2)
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
    // The journal answers with the one unavailable answer: no facts, no reason, and a way back.
    await until("history unavailable after disposal", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    expect(tab.dom.visible("journal-view")).toBe(false)
    expect(tab.dom.visible("family")).toBe(false)
    tab.click("back")
    await until("catalog unavailable after leaving", () => tab.dom.views()[0] === "unavailable" && tab.count("/catalog/sessions") === 2)
    expect(tab.dom.labels()).toEqual([])
    tab.click("retry-unavailable")
    await until("still unavailable after retry", () => tab.count("/catalog/sessions") === 3 && tab.dom.views()[0] === "unavailable")
    expect(tab.dom.labels()).toEqual([])
  })
})

test("a stale handle shows no old data and offers the way back; a state from another page lifetime is never replayed", async () => {
  const inventory = nativeInventory(rowsOf(60))
  await withSite(inventory, async origin => {
    // The owner answers a handle it does not know (a restarted instance, a forged value) with the one unavailable answer.
    let stale = true
    const tab = await openTab(origin, path => stale && path === "/catalog/session/timeline"
      ? new Response(JSON.stringify({ status: "unavailable" }), { status: 200, headers: { "Content-Type": "application/json" } }) : undefined)
    await until("list", () => tab.dom.labels().length === 50)
    tab.open("Session 2")
    await until("unavailable view", () => tab.dom.views()[0] === "session" && tab.dom.visible("journal-unavailable"))
    expect(tab.dom.text("h-session")).toBe("Session 2")
    expect(tab.dom.visible("journal-view")).toBe(false)
    expect(tab.dom.text("view-session")).toContain("History isn't available for this Session right now")
    expect(tab.active()).toBe("h-session")
    stale = false
    tab.click("back")
    await until("back at the list", () => tab.dom.views()[0] === "list" && tab.active() === "Session 2")
    // Going Forward re-reads the destination; once the owner stops knowing the handle the view is a changed one, never old data.
    stale = true
    tab.history.forward()
    await until("forward to the unavailable Session", () => tab.dom.views()[0] === "changed")
    expect(tab.dom.text("h-changed")).toBe("This view changed")
    expect(tab.dom.labels()).toEqual([])
    expect(tab.active()).toBe("h-changed")
    expect(tab.dom.title).toBe("This view changed · Loom Ltd.")
    expect(tab.history.index).toBe(1)
    stale = false
    tab.click("restart")
    await until("fresh read", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 50)
    expect(tab.dom.labels()[0]).toBe("Session 1")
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
    let firstOpen = true
    const tab = await openTab(origin, (path, body) => {
      if (path !== "/catalog/session/timeline" || !firstOpen) return
      firstOpen = false
      return new Promise<Response>(resolve => { held = resolve; void body })
    })
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("held", () => held !== undefined)
    tab.open("Session 3")
    await until("session 3", () => tab.dom.text("h-session") === "Session 3")
    held!(new Response(JSON.stringify({ session: { handle: "a".repeat(64), label: "Session 1" }, parent: null, children: [], facts: [], continuation: null }),
      { status: 200, headers: { "Content-Type": "application/json" } }))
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
    const tab = await openTab(origin, path => path === "/catalog/session/timeline"
      ? new Response(JSON.stringify({ session: { handle: "a".repeat(64), label: hostileLabel }, parent: null, children: [], facts: [], continuation: null }), { status: 200 }) : undefined)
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

// ADR-005 section B on the page: the journal of one Session, read through the real route.
type Tab = Awaited<ReturnType<typeof openTab>>
const hex = (c: string) => c.repeat(64)
const json = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
const entriesOf = (tab: Tab) => tab.dom.get("journal").descendants().filter(node => node.tag === "li")
const headingsOf = (tab: Tab) => tab.dom.get("journal").children.filter(node => node.tag === "h2").map(node => node.textContent)
const within = (node: FakeNode, tag: string, cls = "") => node.descendants().find(child => child.tag === tag && (!cls || child.className === cls))
const linksIn = (tab: Tab, id: "parent" | "children") => tab.dom.get(id).descendants().filter(node => node.tag === "a")
const ownTime = (iso: string) => new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(iso))
const dayOf = (iso: string) => new Intl.DateTimeFormat(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(iso))
/** A crafted answer for the Session the page asked about (the page's own wire checks are under test). */
const crafted = (label: string, extra: Record<string, unknown> | ((request: { handle: string; continuation?: string }) => Record<string, unknown>)): Intercept => (path, body) => {
  if (path !== "/catalog/session/timeline") return
  const request = JSON.parse(body) as { handle: string; continuation?: string }
  return json({ session: { handle: request.handle, label }, parent: null, children: [], facts: [], continuation: null, ...(typeof extra === "function" ? extra(request) : extra) })
}

test("a Session's journal lists entries in recorded order with the configured agent, how each was known and a named time zone", async () => {
  await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
    site.record("ses_0", "reviewer"); site.record("ses_0", "coder.2", "result"); site.record("ses_0", "reviewer", "concern")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 3)
    expect(tab.active()).toBe("h-session")
    expect([tab.dom.visible("journal-view"), tab.dom.visible("journal-empty"), tab.dom.visible("journal-unavailable"), tab.dom.visible("family")]).toEqual([true, false, false, false])
    const items = entriesOf(tab)
    expect(items.map(item => within(item, "span", "kind")!.textContent)).toEqual(["Claim", "Result", "Concern"])
    expect(items.map(item => /· (reviewer|coder\.2)Reported by the agent, not independently checked$/.test(item.textContent))).toEqual([true, true, true])
    expect(items.map(item => item.textContent.includes("coder.2"))).toEqual([false, true, false])
    for (const item of items) {
      const time = within(item, "time")!
      expect(time.getAttribute("datetime")).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/)
      expect(time.textContent).toBe(ownTime(time.getAttribute("datetime")!))
    }
    expect(headingsOf(tab)).toEqual([dayOf(within(items[0]!, "time")!.getAttribute("datetime")!)])
    expect(tab.dom.text("reading-note")).toContain(new Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(tab.dom.text("reading-note")).toContain("when this OpenCode instance recorded each entry")
    expect(tab.dom.text("view-session")).toContain("Shows only activity this OpenCode instance recorded and could verify. Earlier work, other instances and some later activity may be missing.")
    // No record ID, authored text, ledger position or native ID reaches any node of the page.
    const text = tab.dom.all().join("\n")
    for (const leaked of ["FACT-TEXT-SECRET", "ses_0", "ses_1", "record_id", "host_status"]) expect(text).not.toContain(leaked)
    expect(tab.dom.text("announce")).toBe("Session 1. 3 entries shown.")
    expect(tab.dom.title).toBe("Session 1 · Loom Ltd.")
  })
})

test("the page shows the owner's recorded order oldest first, keeps one date together after a clock set-back, and marks every tied entry, also across a page", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    // 70 facts written newest-first (so insertion order is the reverse of time order). Entries 46 to 53 share one
    // time: that group straddles the 50-entry boundary, so the owner ends the first page before it.
    const stamp = (n: number) => new Date(Date.UTC(2026, 11, 10, 22, 0, 0) + (n < 46 ? n : n < 54 ? 46 : n - 7) * 1000 * 60 * 20).toISOString()
    for (let n = 69; n >= 0; n--) site.record("ses_0", "reviewer", "claim", stamp(n))
    const programmatic = () => {
      const events: Array<{ recorded_at: string; tied: boolean }> = []
      let after: SessionTimelinePosition | undefined
      for (let guard = 0; guard < 10; guard++) {
        const page = site.witness.timeline("ses_0", { ...(after ? { after } : {}), limit: 50 })
        if (page.status !== "available") throw new Error("unavailable")
        events.push(...page.events)
        if (!page.next_after) return events
        after = page.next_after
      }
      throw new Error("did not end")
    }
    const owned = programmatic()
    expect(owned.map(event => event.recorded_at)).toEqual([...owned.map(event => event.recorded_at)].sort())
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length > 0)
    const tiedOf = () => entriesOf(tab).map(item => item.className === "tie")
    const timesOf = () => entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime")!)
    // First page: the group is not started on it, so no entry on it is marked; the page is shorter than 50.
    expect(entriesOf(tab).length).toBe(46)
    expect(tiedOf().every(flag => flag === false)).toBe(true)
    expect(tab.dom.visible("more")).toBe(true)
    tab.click("more")
    await until("everything", () => entriesOf(tab).length === 70)
    expect(timesOf()).toEqual(owned.map(event => event.recorded_at))
    // Browser and owner agree on which entries are tied, across the page boundary.
    expect(tiedOf()).toEqual(owned.map(event => event.tied))
    expect(tiedOf().filter(Boolean)).toHaveLength(8)
    const marked = entriesOf(tab).filter(item => item.className === "tie")
    for (const item of marked) expect(item.textContent).toContain("Relative order unknown")
    expect(entriesOf(tab).filter(item => item.className !== "tie").every(item => !item.textContent.includes("Relative order unknown"))).toBe(true)
    // A date is never split: headings are in strictly increasing local-date order, one per distinct date.
    const heading = (iso: string) => dayOf(iso)
    const expected = [...new Set(owned.map(event => heading(event.recorded_at)))]
    expect(headingsOf(tab)).toEqual(expected)
    expect(tab.dom.text("reading-note")).toContain("oldest first")
    expect(tab.dom.text("reading-note")).not.toContain("in the order it recorded them")
  })
})

// DS-004 "Recovery and continuity": on Back or a named return the prior eligible reading range comes back, re-read and
// rechecked, with the invoking control focused; when it cannot be safely restored the view is the changed one.
const secs = (n: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + n * 1000).toISOString()
/** 120 facts for ses_0 with a tie group of four that would straddle the first page: three pages of 48, 50 and 22. */
const longJournal = (site: WitnessedJournal) => {
  for (let i = 0; i < 120; i++) site.record("ses_0", i % 2 ? "reviewer" : "coder", "claim", secs(i < 48 ? i : i < 52 ? 48 : i - 3))
}
const familyRows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0" }]
const loadAll = async (tab: Tab) => {
  await until("first page", () => entriesOf(tab).length === 48)
  tab.click("more"); await until("second page", () => entriesOf(tab).length === 98)
  tab.click("more"); await until("third page", () => entriesOf(tab).length === 120)
}
const tieMarks = (tab: Tab) => entriesOf(tab).map(item => item.className === "tie")

test("a named return after several pages restores the whole range read, the tie marks and the invoking link, re-reading it", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    longJournal(site); site.record("ses_1", "worker", "claim", secs(5))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await loadAll(tab)
    const before = { times: entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime")), ties: tieMarks(tab), headings: headingsOf(tab) }
    expect(before.ties.filter(Boolean)).toHaveLength(4)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2" && entriesOf(tab).length === 1)
    const sentBefore = tab.sent.length
    tab.click("return")
    await until("parent range restored", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 120)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    // Everything read before is back, in the same order, with the same tie qualification and dates.
    expect(entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))).toEqual(before.times)
    expect(tieMarks(tab)).toEqual(before.ties)
    expect(headingsOf(tab)).toEqual(before.headings)
    // It was re-read (the first page and both continuations), not replayed from memory, and the later-activity control is as it was.
    const reread = tab.sent.slice(sentBefore).filter(request => request.path === "/catalog/session/timeline").map(request => JSON.parse(request.body))
    expect(reread.map(body => body.continuation !== undefined)).toEqual([false, true, true])
    expect(tab.dom.visible("more")).toBe(false)
    expect((tab.history.state as { through?: string }).through).toBe(before.times.at(-1) ?? undefined)
    // Browser Back to the parent from the child behaves the same way, with the range, after another visit.
    linksIn(tab, "children")[0]!.click()
    await until("child again", () => tab.dom.text("h-session") === "Session 2")
    tab.history.back()
    await until("restored by browser Back", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 120)
  })
})

test("a named return restores what was read plus work committed meanwhile, in place and tie-marked; it is the changed view when the journal no longer verifies", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    longJournal(site); site.record("ses_1", "worker", "claim", secs(5))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await loadAll(tab)
    // 1. Work committed later than everything read is simply more of the same journal.
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2")
    site.record("ses_0", "late", "claim", secs(1000))
    tab.click("return")
    await until("restored with the later work", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 121)
    expect(entriesOf(tab).at(-1)!.textContent).toContain("late")
    // 2. The owner's clock was set back and work committed inside the range already read. The return is a fresh read of
    //    that range: everything read before is back, the new work sits in place with the tie it creates marked, and
    //    nothing is skipped.
    const readBefore = entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2")
    site.record("ses_0", "architect", "concern", secs(20))
    tab.click("return")
    await until("restored with the new work in place", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 122)
    const restored = entriesOf(tab).map(item => within(item, "time")!.getAttribute("datetime"))
    expect(restored).toEqual([...readBefore, secs(20)].sort())
    const architect = entriesOf(tab).filter(item => item.textContent.includes("architect"))
    expect(architect).toHaveLength(1)
    expect(architect[0]!.className).toBe("tie")
    expect(entriesOf(tab).filter(item => within(item, "time")!.getAttribute("datetime") === secs(20)).every(item => item.className === "tie")).toBe(true)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    // 3. When the journal no longer verifies (a recorded row of it changed) there is nothing safe to restore.
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2")
    const row = site.db.query("SELECT id FROM ledger WHERE session_id='ses_0' ORDER BY seq LIMIT 1").get() as { id: string }
    site.db.query("UPDATE ledger SET data=replace(data,'claim','claiM') WHERE id=?").run(row.id)
    tab.click("return")
    await until("changed view", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
    expect(tab.active()).toBe("h-changed")
  })
})

test("a continuation over a range that changed while reading is the changed view, not a shorter page; one that did not change continues", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_0", "reviewer", "claim", secs(i))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    // Healthy: later work is just on the next page.
    site.record("ses_0", "coder", "result", secs(900))
    tab.click("more")
    await until("rest", () => entriesOf(tab).length === 61)
    expect(entriesOf(tab).at(-1)!.textContent).toContain("coder")
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("first page again", () => entriesOf(tab).length === 50)
    // Changed: the clock was set back, and work committed inside the range read, before the continuation.
    site.record("ses_0", "architect", "concern", secs(25))
    tab.click("more")
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.text("changed-text")).toContain("can no longer be trusted")
  })
})

test("a tie group that spans a page boundary is restored whole on a named return, also with work committed meanwhile", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    // 51 legitimate commits sharing one recorded time: the owner can only page them 50 then 1.
    for (let i = 0; i < 51; i++) site.record("ses_0", "coder", "claim", secs(7))
    site.record("ses_1", "worker", "claim", secs(1))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.click("more")
    await until("the whole group", () => entriesOf(tab).length === 51)
    expect(tab.dom.visible("more")).toBe(false)
    expect(tieMarks(tab).every(Boolean)).toBe(true)
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2")
    tab.click("return")
    await until("all 51 restored", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 51)
    await until("focus on the invoking link", () => tab.dom.active === linksIn(tab, "children")[0])
    expect(tab.dom.visible("more")).toBe(false) // Nothing left to load: the read was not cut short.
    expect(tieMarks(tab).every(Boolean)).toBe(true)
    // Work committed meanwhile, equal to the group's time and earlier than it, is added without losing any of the 51.
    linksIn(tab, "children")[0]!.click()
    await until("child again", () => tab.dom.text("h-session") === "Session 2")
    site.record("ses_0", "late", "claim", secs(7)); site.record("ses_0", "early", "claim", secs(2))
    tab.click("return")
    await until("everything again", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 53)
    expect(entriesOf(tab).filter(item => item.textContent.includes("coder"))).toHaveLength(51)
    expect(tieMarks(tab).filter(Boolean)).toHaveLength(52)
    expect(tab.dom.visible("more")).toBe(false)
  })
})

// DS-004: "restore the prior ... scroll position and initiating control". The reading position is its own thing: a
// usable anchor (the entry at the top of the viewport), restored after the data is back, not tied to where focus goes.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`ordinary Back and Forward return a long journal to the entry the reader was at, apart from focus (${width} px)`, async () => {
    await withSite(nativeInventory(rowsOf(2)), async (origin, site) => {
      for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      // The reader is deep in the journal, with focus on the heading far above.
      tab.dom.window.scrollTo(0, 400 + 80 * rowHeight - 120)
      const anchor = topEntry()
      const anchorTime = within(entriesOf(tab)[anchor]!, "time")!.getAttribute("datetime")
      expect(anchor).toBeGreaterThan(70)
      tab.history.back()
      await until("list", () => tab.dom.views()[0] === "list")
      tab.history.forward()
      await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 109)
      // The same entry is back at the top of the viewport, deep in the journal: not the top of the page.
      expect(topEntry()).toBe(anchor)
      expect(within(entriesOf(tab)[topEntry()]!, "time")!.getAttribute("datetime")).toBe(anchorTime)
      expect(tab.dom.scrollY).toBeGreaterThan(400 + 60 * rowHeight)
      // Restoring the position did not move focus: it is the heading, as on any arrival.
      expect(tab.active()).toBe("h-session")
    })
  })
}

// Navigation intent is decided by the traversal, not left behind on an entry: the invoking link is focused only on the
// way back from the journal it opened. The whole composed journey, in one tab, at two layouts.
for (const { width, rowHeight } of [{ width: 1280, rowHeight: 80 }, { width: 320, rowHeight: 200 }]) {
  test(`a composed journey keeps the reader's place through ordinary traversal, a named return and ordinary traversal again (${width} px)`, async () => {
    await withSite(nativeInventory(familyRows), async (origin, site) => {
      for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
      for (let i = 0; i < 3; i++) site.record("ses_1", "worker")
      const tab = await openTab(origin, undefined, width)
      tab.dom.rowHeight = rowHeight
      await until("list", () => tab.dom.labels().length === 2)
      tab.open("Session 1")
      await until("first page", () => entriesOf(tab).length === 50)
      tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
      tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
      const link = () => linksIn(tab, "children")[0]!
      const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
      const ordinaryBackAndForward = async () => {
        tab.history.back()
        await until("list", () => tab.dom.views()[0] === "list")
        tab.history.forward()
        await until("journal restored", () => tab.dom.views()[0] === "session" && tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 109)
      }
      // 1. Ordinary Back and Forward keep the reader's place, with focus on the heading.
      tab.dom.window.scrollTo(0, 400 + 77 * rowHeight)
      const first = topEntry()
      expect(first).toBeGreaterThan(60)
      await ordinaryBackAndForward()
      expect(topEntry()).toBe(first)
      expect(tab.active()).toBe("h-session")
      // 2. Visit the child and return by name: the invoking link is focused and in view.
      tab.dom.window.scrollTo(0, 0)
      link().click()
      await until("child", () => tab.dom.text("h-session") === "Session 2")
      tab.click("return")
      await until("named return", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 109)
      expect(tab.dom.active).toBe(link())
      expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
      // 3. Scroll to another deep entry and traverse ordinarily again: the place is kept, not the old link's.
      tab.dom.window.scrollTo(0, 400 + 84 * rowHeight)
      const second = topEntry()
      expect(second).toBeGreaterThan(first)
      await ordinaryBackAndForward()
      expect(topEntry()).toBe(second)
      expect(tab.dom.scrollY).toBeGreaterThan(400 + 70 * rowHeight)
      expect(tab.active()).toBe("h-session") // Focus did not take the reader to the link.
      // 4. A genuine return from the child still shows the invoking link, after all of that.
      tab.dom.window.scrollTo(0, 0)
      link().click()
      await until("child again", () => tab.dom.text("h-session") === "Session 2")
      tab.history.back() // The browser's own Back from the child is a return too.
      await until("returned by Back", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 109)
      expect(tab.dom.active).toBe(link())
      expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
      // 5. Going Forward into the child again is not a return: focus is the child's heading.
      tab.history.forward()
      await until("child by Forward", () => tab.dom.text("h-session") === "Session 2")
      expect(tab.active()).toBe("h-session")
    })
  })
}

test("the reading anchor is an entry, so it survives a different layout, and falls back to the nearest later entry when that entry is gone", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    for (let i = 0; i < 40; i++) site.record("ses_0", "reviewer")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 40)
    const topEntry = () => entriesOf(tab).findIndex(item => tab.dom.rect(item).bottom > 0)
    tab.dom.window.scrollTo(0, 400 + 20 * 80)
    const anchor = topEntry()
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    tab.dom.rowHeight = 130 // The window was resized meanwhile: the same pixel offset would be a different entry.
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 40)
    expect(topEntry()).toBe(anchor)
  })
  // The entry the reader was at is no longer there (a crafted answer with different times): the nearest later entry.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const fact = (n: number) => ({ kind: "claim", recorded_at: secs(n), agent: "reviewer" })
    let later = false
    const tab = await openTab(origin, crafted("Session 1", () => ({ facts: Array.from({ length: 30 }, (_, i) => fact((later ? 1000 : 0) + i)) })))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 30)
    tab.dom.window.scrollTo(0, 400 + 15 * 80)
    tab.history.back()
    await until("list", () => tab.dom.views()[0] === "list")
    later = true
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 30)
    // Everything is later than the anchor, so the nearest later entry is the first one: near the top of the journal.
    expect(tab.dom.scrollY).toBeLessThanOrEqual(400)
  })
})

test("a named return keeps the invoking link visible and focused; a link already in view leaves the reading position where it was", async () => {
  await withSite(nativeInventory(familyRows), async (origin, site) => {
    for (let i = 0; i < 109; i++) site.record("ses_0", "reviewer")
    site.record("ses_1", "worker")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    tab.click("more"); await until("second page", () => entriesOf(tab).length === 100)
    tab.click("more"); await until("third page", () => entriesOf(tab).length === 109)
    const link = () => linksIn(tab, "children")[0]!
    // At the top, with the link in view: leave and return, and the viewport is unchanged.
    tab.dom.window.scrollTo(0, 0)
    link().click()
    await until("child", () => tab.dom.text("h-session") === "Session 2")
    tab.click("return")
    await until("restored", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 109)
    expect(tab.dom.active).toBe(link())
    expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
    expect(tab.dom.scrollY).toBe(0)
    // Deep in the journal: the invoking link is still the focused control and is brought into view.
    tab.dom.window.scrollTo(0, 400 + 90 * 80)
    link().click()
    await until("child again", () => tab.dom.text("h-session") === "Session 2")
    tab.click("return")
    await until("restored again", () => tab.dom.text("h-session") === "Session 1" && entriesOf(tab).length === 109)
    expect(tab.dom.active).toBe(link())
    expect(tab.dom.rect(link()).top).toBeGreaterThanOrEqual(0)
  })
})

test("the page takes over scroll restoration so the saved reading position is the only one applied", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    expect(tab.history.scrollRestoration).toBe("manual")
  })
})

test("when the range read before cannot be reached again the view is the changed one, not a shorter journal", async () => {
  // A Session whose first page no longer has a continuation where the reader had loaded more is the changed view.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const fact = (n: number) => ({ kind: "claim", recorded_at: secs(n), agent: "reviewer" })
    let single = false
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact(1), fact(2)], continuation: single ? null : hex("d") } : { facts: [fact(3)], continuation: null }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 2)
    tab.click("more")
    await until("both pages", () => entriesOf(tab).length === 3)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list")
    single = true
    tab.history.forward()
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
  })
})

test("the page rejects an answer that is not oldest first, so a date cannot be split or a tie hidden", async () => {
  const fact = (at: string) => ({ kind: "claim", recorded_at: at, agent: "reviewer" })
  const backwards = [fact("2026-12-10T12:00:05.000Z"), fact("2026-12-10T12:00:00.000Z")]
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", { facts: backwards }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("failure", () => tab.dom.views()[0] === "unavailable")
    expect(tab.dom.text("down-text")).toStartWith("Loom gave an unexpected answer (status ")
    expect(entriesOf(tab)).toEqual([])
  })
  // A later page that starts before what is already shown is a changed view, never spliced in.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact("2026-12-10T12:00:05.000Z")], continuation: hex("d") } : { facts: [fact("2026-12-10T12:00:01.000Z")] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 1)
    tab.click("more")
    await until("changed", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
  })
  // Equal times across a page boundary are still marked on both sides (the owner never produces this split except
  // for a group longer than a page, and the page does not depend on that).
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const same = "2026-12-10T12:00:05.000Z"
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact("2026-12-10T12:00:00.000Z"), fact(same), fact(same)], continuation: hex("d") } : { facts: [fact(same), fact("2026-12-10T12:00:09.000Z")] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 3)
    expect(entriesOf(tab).map(item => item.className)).toEqual(["", "tie", "tie"])
    tab.click("more")
    await until("both pages", () => entriesOf(tab).length === 5)
    expect(entriesOf(tab).map(item => item.className)).toEqual(["", "tie", "tie", "tie", ""])
  })
})

test("a Session with nothing verified says so without claiming that nothing happened", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("empty", () => tab.dom.visible("journal-empty"))
    expect(tab.dom.text("journal-empty")).toContain("No verified activity to show")
    expect(tab.dom.text("journal-empty")).toContain("That is not a statement that nothing happened here")
    expect(entriesOf(tab)).toEqual([])
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.text("announce")).toBe("Session 1. No verified activity to show.")
  })
})

test("entries group under one heading per local date and distinguish what Loom observed from what an agent reported", async () => {
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const kinds = ["tool-started", "tool-finished", "skill-loaded", "review-lens-loaded", "claim", "result", "concern", "assessment", "qa", "completion-reported", "reopened", "question", "answer"]
    const stamps = ["2026-12-10T12:00:00.000Z", "2026-12-10T12:05:00.000Z", "2026-12-12T12:00:00.000Z"]
    const facts = kinds.map((kind, index) => ({ kind, recorded_at: stamps[index < 2 ? index : 2]!, agent: index === 3 ? "Agent" : "x".repeat(64) }))
    const tab = await openTab(origin, crafted("Session 1", { facts }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("entries", () => entriesOf(tab).length === kinds.length)
    expect(headingsOf(tab)).toEqual([dayOf(stamps[0]!), dayOf(stamps[2]!)])
    const items = entriesOf(tab)
    expect(items.map(item => within(item, "span", "kind")!.textContent)).toEqual(["Tool started", "Tool finished", "Skill loaded", "Review lens loaded",
      "Claim", "Result", "Concern", "Assessment", "QA", "Completion reported", "Reopened", "Question", "Answer"])
    expect(items.map(item => within(item, "span", "qual")!.textContent)).toEqual([...Array(4).fill("Observed by Loom"), ...Array(9).fill("Reported by the agent, not independently checked")])
    // The fixed label is shown as is, and a 64-character configured ID is shown in full.
    expect(items[3]!.textContent).toContain("· Agent")
    expect(items[0]!.textContent).toContain("· " + "x".repeat(64))
    // Each date group is its own ordered list under its heading, in the order the Loom instance recorded them.
    expect(tab.dom.get("journal").children.map(node => node.tag)).toEqual(["h2", "ol", "h2", "ol"])
    expect(tab.dom.get("journal").children.filter(node => node.tag === "ol").map(list => list.children.length)).toEqual([2, 11])
  })
})

test("Parent and Child links open that Session's own journal with a named return that restores the originating link", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0" }, { id: "ses_2", parentID: "ses_0", fork: true }, { id: "ses_3" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (const id of ["ses_0", "ses_1", "ses_2", "ses_3"]) site.record(id, "agent-" + id.slice(-1))
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 4)
    tab.open("Session 1")
    await until("parent journal", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 1)
    expect(tab.dom.visible("family")).toBe(true)
    expect([tab.dom.visible("parent-row"), tab.dom.visible("children-row"), tab.dom.visible("return")]).toEqual([false, true, false])
    expect(linksIn(tab, "children").map(link => link.textContent)).toEqual(["Session 2"]) // The fork and the unrelated Session are not children.
    // Open the child: its own journal, its Parent link and a return named for where the reader came from.
    linksIn(tab, "children")[0]!.click()
    await until("child journal", () => tab.dom.text("h-session") === "Session 2" && entriesOf(tab).length === 1)
    expect(tab.active()).toBe("h-session")
    expect(entriesOf(tab)[0]!.textContent).toContain("agent-1")
    expect(linksIn(tab, "parent").map(link => link.textContent)).toEqual(["Session 1"])
    expect([tab.dom.visible("parent-row"), tab.dom.visible("children-row"), tab.dom.visible("return")]).toEqual([true, false, true])
    expect(tab.dom.text("return")).toBe("Back to Session 1")
    expect(tab.history.index).toBe(2)
    expect(JSON.parse(tab.sent.at(-1)!.body)).toEqual({ handle: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(tab.dom.links().map(link => link.getAttribute("aria-current"))).toEqual([null, "true", null, null]) // The rail marks the Session on screen.
    // The return goes to the originating journal and puts focus back on the link that opened the child.
    tab.click("return")
    await until("returned", () => tab.dom.text("h-session") === "Session 1" && tab.dom.views()[0] === "session")
    await until("focus restored", () => tab.dom.active === linksIn(tab, "children")[0])
    expect(tab.history.index).toBe(1)
    expect(tab.dom.visible("return")).toBe(false)
    // Forward goes to the child again; its own Parent link opens the parent as a new destination with its own named return.
    tab.history.forward()
    await until("forward to child", () => tab.dom.text("h-session") === "Session 2" && tab.active() === "h-session")
    linksIn(tab, "parent")[0]!.click()
    await until("parent again", () => tab.dom.text("h-session") === "Session 1" && tab.history.index === 3)
    expect(tab.dom.text("return")).toBe("Back to Session 2")
    tab.history.back()
    await until("child with parent link focused", () => tab.dom.text("h-session") === "Session 2" && tab.dom.active === linksIn(tab, "parent")[0])
    // Back to Sessions from a Session reached through a link lands on the list as a new destination and keeps Back and Forward in order.
    const index = tab.history.index
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.labels().length === 4)
    expect([tab.history.index, tab.history.entries.length]).toEqual([index + 1, index + 2]) // A new destination replaces what was ahead.
    expect(tab.active()).toBe("Session 2")
    const text = tab.dom.all().join("\n")
    for (const leaked of ["ses_0", "ses_1", "ses_2", "ses_3", "parentID", "fork"]) expect(text).not.toContain(leaked)
    expect(JSON.stringify(tab.history.entries)).not.toMatch(/ses_/)
  })
})

test("a family link may open a Session the list does not show, which the rail does not mark and from which the way back is still safe", async () => {
  await withSite(nativeInventory([{ id: "ses_0", parentID: "ses_elsewhere" }]), async (origin, site) => {
    site.record("ses_0", "coder"); site.record("ses_elsewhere", "architect")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1)
    expect(linksIn(tab, "parent").map(link => link.textContent)).toEqual(["Session 2"])
    linksIn(tab, "parent")[0]!.click()
    await until("outside the list", () => tab.dom.text("h-session") === "Session 2" && entriesOf(tab).length === 1)
    expect(entriesOf(tab)[0]!.textContent).toContain("architect")
    expect(tab.dom.labels()).toEqual(["Session 1"])
    expect(tab.dom.links().map(link => link.getAttribute("aria-current"))).toEqual([null])
    expect(linksIn(tab, "children").map(link => link.textContent)).toEqual(["Session 1"])
    // With no link for it in the list, Back to Sessions lands on the list heading rather than failing.
    tab.click("back")
    await until("list heading", () => tab.dom.views()[0] === "list" && tab.active() === "h-list")
    // Browser Back and Forward re-read the Session that is not in the list.
    tab.history.back()
    await until("back to it", () => tab.dom.text("h-session") === "Session 2")
    tab.history.back()
    await until("back to child", () => tab.dom.text("h-session") === "Session 1")
  })
})

test("every control in the journal is a native link or button in reading order, with no positive tab stops", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0" }, { id: "ses_2", parentID: "ses_0" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    for (let i = 0; i < 60; i++) site.record("ses_0")
    site.record("ses_1"); site.record("ses_2")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 3)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 50)
    const session = tab.dom.get("view-session")
    const controls = session.descendants().filter(node => node.tag === "a" || node.tag === "button").filter(node => tab.dom.rendered(node))
    expect(controls.map(node => node.tag + ":" + (node.id || node.textContent))).toEqual(["a:Session 2", "a:Session 3", "button:more", "a:back"])
    for (const control of controls) {
      expect(control.getAttribute("tabindex")).toBeNull()
      expect(control.getAttribute("role")).toBeNull()
      expect(control.getAttribute("aria-label") ?? control.textContent).toBeTruthy()
      if (control.tag === "a") expect(control.getAttribute("href")).toBe("/")
    }
    // Entries are never tab stops; they only receive programmatic focus after more are added.
    expect(entriesOf(tab).every(item => item.getAttribute("tabindex") === "-1")).toBe(true)
    expect(tab.dom.root.descendants().every(node => !/^[1-9]/.test(node.getAttribute("tabindex") ?? ""))).toBe(true)
    // The section is a named navigation and ordered list under dated headings, so order and attribution survive without styles.
    expect(tab.dom.get("family").tag).toBe("nav")
    expect(tab.dom.get("family").getAttribute("aria-label")).toBe("Related Sessions")
    expect(tab.dom.get("journal").children.map(node => node.tag)).toEqual(["h2", "ol"])
  })
})

test("later activity is appended with focus on its first entry, and a failure or a changed view is named without losing what was read", async () => {
  await withSite(nativeInventory(rowsOf(1)), async (origin, site) => {
    for (let i = 0; i < 120; i++) site.record("ses_0", i < 50 ? "first-agent" : "later-agent")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 50)
    expect(tab.dom.visible("more")).toBe(true)
    expect(tab.dom.text("announce")).toBe("Session 1. 50 entries shown. More activity is available.")
    tab.setNetwork(false)
    tab.click("more")
    await until("failure", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toContain("Couldn't load later activity.")
    expect(entriesOf(tab)).toHaveLength(50)
    expect(tab.dom.active).toBe(tab.dom.get("more"))
    tab.setNetwork(true)
    tab.click("more")
    await until("second page", () => entriesOf(tab).length === 100)
    expect(tab.dom.visible("open-status")).toBe(false)
    expect(tab.dom.active).toBe(entriesOf(tab)[50])
    expect(entriesOf(tab)[49]!.textContent).toContain("first-agent")
    expect(entriesOf(tab)[50]!.textContent).toContain("later-agent")
    expect(tab.dom.text("announce")).toBe("50 later entries added. More activity is available.")
    tab.click("more")
    await until("last page", () => entriesOf(tab).length === 120)
    expect(tab.dom.visible("more")).toBe(false)
    expect(tab.dom.active).toBe(entriesOf(tab)[100])
    expect(tab.dom.text("announce")).toBe("20 later entries added.")
    // Leaving and coming back re-reads the whole range that was read (all three pages), not just the first.
    tab.click("back")
    await until("list again", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 120)
    tab.click("back")
    await until("list once more", () => tab.dom.views()[0] === "list")
    tab.history.forward()
    await until("restored again", () => tab.dom.views()[0] === "session" && entriesOf(tab).length === 120)
    // A tab that has only read the first page has only that page to restore.
    tab.click("project")
    await until("fresh list", () => tab.dom.views()[0] === "list")
    tab.open("Session 1")
    await until("first page only", () => entriesOf(tab).length === 50)
    // The owner stops answering a continuation: the view is a changed one, not a silent truncation.
    tab.setNetwork(true)
    const sent = tab.sent.length
    const gone = await openTab(origin, (path, body) => path === "/catalog/session/timeline" && JSON.parse(body).continuation ? json({ status: "unavailable" }) : undefined)
    await until("list in second tab", () => gone.dom.labels().length === 1)
    gone.open("Session 1")
    await until("first page in second tab", () => entriesOf(gone).length === 50)
    gone.click("more")
    await until("changed", () => gone.dom.views()[0] === "changed")
    expect(sent).toBeGreaterThan(0)
  })
})

test("the page accepts only the exact journal answer: every other shape is one plain failure with nothing rendered", async () => {
  const good = { session: { handle: hex("a"), label: "Session 1" }, parent: null, children: [], facts: [{ kind: "claim", recorded_at: "2026-12-10T12:00:00.000Z", agent: "reviewer" }], continuation: null }
  const fact = good.facts[0]!
  const bad: Array<[string, unknown]> = [
    ["extra top-level key", { ...good, record_id: "x" }], ["missing key", { session: good.session, parent: null, children: [], facts: [] }],
    ["hostile label", { ...good, session: { handle: hex("a"), label: "<img src=x onerror=alert(1)>" } }], ["short handle", { ...good, session: { handle: "abc", label: "Session 1" } }],
    ["extra link key", { ...good, parent: { handle: hex("b"), label: "Session 2", id: "ses_x" } }], ["hostile parent", { ...good, parent: { handle: hex("b"), label: "<b>x</b>" } }],
    ["children not an array", { ...good, children: "Session 2" }], ["children over bound", { ...good, children: Array.from({ length: 51 }, () => ({ handle: hex("c"), label: "Session 3" })) }],
    ["facts over bound", { ...good, facts: Array.from({ length: 51 }, () => fact) }], ["extra fact key", { ...good, facts: [{ ...fact, record_id: "x" }] }],
    ["missing fact key", { ...good, facts: [{ kind: "claim", recorded_at: fact.recorded_at }] }], ["unknown kind", { ...good, facts: [{ ...fact, kind: "tool-finished:error" }] }],
    ["prototype kind", { ...good, facts: [{ ...fact, kind: "constructor" }] }], ["agent with space", { ...good, facts: [{ ...fact, agent: "bad agent" }] }],
    ["agent over 64", { ...good, facts: [{ ...fact, agent: "x".repeat(65) }] }], ["markup agent", { ...good, facts: [{ ...fact, agent: "<img src=x onerror=alert(1)>" }] }],
    ["not an ISO time", { ...good, facts: [{ ...fact, recorded_at: "yesterday" }] }], ["non-UTC time", { ...good, facts: [{ ...fact, recorded_at: "2026-12-10T12:00:00+01:00" }] }],
    ["invalid date", { ...good, facts: [{ ...fact, recorded_at: "2026-13-45T25:61:61.000Z" }] }], ["native continuation", { ...good, continuation: "ses_native_cursor" }],
    ["array body", []], ["text body", "ses_secret"],
  ]
  // Every case answers for the Session that was asked about, except the two that are about the Session link itself.
  const ownSession = new Set(["hostile label", "short handle"])
  for (const [name, body] of bad) {
    await withSite(nativeInventory(rowsOf(1)), async origin => {
      const tab = await openTab(origin, (path, request) => path !== "/catalog/session/timeline" ? undefined
        : json(ownSession.has(name) || Array.isArray(body) || typeof body !== "object" ? body
          : { ...(body as { session: object }), session: { ...(body as { session: object }).session, handle: JSON.parse(request).handle } }))
      await until("list", () => tab.dom.labels().length === 1)
      tab.open("Session 1")
      await until("failure: " + name, () => tab.dom.views()[0] === "unavailable")
      expect(tab.dom.text("down-text"), name).toStartWith("Loom gave an unexpected answer (status ")
      expect(entriesOf(tab), name).toEqual([])
      expect(tab.dom.all().join("\n"), name).not.toMatch(/<img|ses_secret|onerror/)
    })
  }
  // The same exactness holds for a later page, and a handle other than the one asked about is never displayed.
  await withSite(nativeInventory(rowsOf(1)), async origin => {
    const tab = await openTab(origin, crafted("Session 1", request => request.continuation === undefined
      ? { facts: [fact], continuation: hex("d") } : { session: { handle: hex("e"), label: "Session 1" }, facts: [fact] }))
    await until("list", () => tab.dom.labels().length === 1)
    tab.open("Session 1")
    await until("first page", () => entriesOf(tab).length === 1)
    tab.click("more")
    await until("changed on a different Session", () => tab.dom.views()[0] === "changed")
    expect(entriesOf(tab)).toEqual([])
  })
})

test("a failed read of a link's destination keeps the reader on the journal with the link focused", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    site.record("ses_0"); site.record("ses_1")
    const tab = await openTab(origin)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1 && linksIn(tab, "children").length === 1)
    const link = linksIn(tab, "children")[0]!
    tab.setNetwork(false)
    link.click()
    await until("notice", () => tab.dom.visible("open-status"))
    expect(tab.dom.text("open-status")).toContain("Couldn't open Session 2.")
    expect(tab.dom.text("h-session")).toBe("Session 1")
    expect(tab.dom.active).toBe(link)
    expect(tab.history.index).toBe(1)
    tab.setNetwork(true)
    link.click()
    await until("opens after the failure", () => tab.dom.text("h-session") === "Session 2" && tab.dom.visible("open-status") === false)
  })
})

test("at 320 px the journal, its family links and long agent names stay in the one column, and the way back reopens the list", async () => {
  const rows: NativeRow[] = [{ id: "ses_0" }, { id: "ses_1", parentID: "ses_0" }]
  await withSite(nativeInventory(rows), async (origin, site) => {
    site.record("ses_0", "x".repeat(64)); site.record("ses_1", "a-configured-agent")
    const tab = await openTab(origin, undefined, 320)
    await until("list", () => tab.dom.labels().length === 2)
    tab.open("Session 1")
    await until("journal", () => entriesOf(tab).length === 1)
    expect(tab.dom.rendered(tab.dom.links()[0])).toBe(false) // The rail is behind Browse Sessions.
    expect(tab.dom.rendered(linksIn(tab, "children")[0])).toBe(true)
    expect(entriesOf(tab)[0]!.textContent).toContain("x".repeat(64)) // Never truncated.
    linksIn(tab, "children")[0]!.click()
    await until("child", () => tab.dom.text("h-session") === "Session 2" && tab.dom.visible("return"))
    expect(tab.dom.rendered(linksIn(tab, "parent")[0])).toBe(true)
    tab.click("back")
    await until("list", () => tab.dom.views()[0] === "list" && tab.dom.rendered(tab.dom.links()[1]))
    expect(tab.dom.get("browse").getAttribute("aria-expanded")).toBe("true")
    // The stylesheet itself: one column for entries, wrapping long names, no horizontal page scroll.
    const style = /<style>([\s\S]*?)<\/style>/.exec(tab.html)![1]!
    expect(style).toMatch(/@media\(max-width:760px\)\{[^@]*\.events li\{grid-template-columns:minmax\(0,1fr\)\}/)
    expect(style).toMatch(/main\{[^}]*overflow-wrap:anywhere/)
    expect(style).not.toMatch(/overflow-x/)
    expect(style).toMatch(/\.family a\{[^}]*min-height:44px/)
    expect(style).toMatch(/:focus-visible\{outline:3px solid/)
  })
})
