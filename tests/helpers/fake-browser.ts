import { expect } from "bun:test"
import { createServer } from "node:net"
import { startDashboardListener } from "../../src/dashboard-listener.js"
import { nativeInventory, type NativeRow } from "./fake-native-inventory.js"
import { routeSite, type RouteSite } from "./route-site.js"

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

export class FakeNode extends Events {
  readonly attributes = new Map<string, string>()
  children: FakeNode[] = []
  parent?: FakeNode
  text = ""
  constructor(readonly tag: string, private dom: FakeDom) { super() }
  get id() { return this.attributes.get("id") ?? "" }
  get hidden() { return this.attributes.has("hidden") }
  /** A native <details> disclosure's state, as a browser exposes it. */
  get open() { return this.attributes.has("open") }
  set open(value: boolean) { if (value) this.attributes.set("open", ""); else this.attributes.delete("open") }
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
      remove(name: string) { node.className = node.className.split(/\s+/).filter(value => value && value !== name).join(" ") },
      contains(name: string) { return node.className.split(/\s+/).includes(name) },
    }
  }
  get textContent(): string { return this.tag === "#text" ? this.text : this.text + this.children.map(child => child.textContent).join("") }
  set textContent(value: string) { this.children = []; this.text = String(value) }
  setAttribute(name: string, value: string) {
    if (name === "id" && this.dom.byId.get(this.id) === this) this.dom.byId.delete(this.id)
    const text = String(value)
    this.attributes.set(name, text)
    if (name === "id" && text) this.dom.byId.set(text, this)
  }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  removeAttribute(name: string) {
    if (name === "id" && this.dom.byId.get(this.id) === this) this.dom.byId.delete(this.id)
    this.attributes.delete(name)
  }
  appendChild(child: FakeNode) { child.parent = this; this.children.push(child); return child }
  replaceChildren(...nodes: FakeNode[]) { this.children = []; this.text = ""; for (const node of nodes) this.appendChild(node) }
  // Like a browser, focusing brings the element into view unless told not to; geometry is the fake's simple model.
  focus(options?: { preventScroll?: boolean }) {
    if (!this.dom.rendered(this)) return
    const previous = this.dom.active
    this.dom.active = this
    // A browser fires `blur` on the element that loses focus and `focus` on the one that gains it (neither bubbles).
    if (previous && previous !== this) previous.dispatch("blur")
    if (previous !== this) this.dispatch("focus")
    if (!options?.preventScroll) this.dom.reveal(this)
  }
  /** The fake's text layout: a rendered box is `textRoom` wide, and a box in measuring mode (class `probe`: unwrapped, clipped) holds its text on one line, `charWidth` per UTF-16 unit. */
  get clientWidth() { return this.dom.rendered(this) ? this.dom.textRoom : 0 }
  get scrollWidth() { return this.className.split(/\s+/).includes("probe") ? Math.max(this.clientWidth, this.textContent.length * this.dom.charWidth) : this.clientWidth }
  getBoundingClientRect() { return this.dom.rect(this) }
  /** A browser's `getClientRects`: no boxes for a node that is not rendered. */
  getClientRects() { return this.dom.rendered(this) ? [this.dom.rect(this)] : [] }
  contains(other: FakeNode | undefined): boolean { return !!other && (other === this || this.contains(other.parent)) }
  /** The parent element, as a browser's `parentElement`. */
  get parentElement(): FakeNode | undefined { return this.parent }
  /** How far an independently scrolling container has scrolled. The fake lays nothing out by it; a test that models such a container reads it. */
  scrollTop = 0
  /** Inline style properties a script sets through the CSSOM; the fake applies none of them. */
  style: Record<string, string> = {}
  /** Whether the node is still part of the page (attached through its parents to the root), as a browser's `isConnected`. */
  get isConnected(): boolean { return this.tag === "#root" || (!!this.parent && this.parent.isConnected) }
  click() {
    if (!this.dom.rendered(this)) return
    this.dispatch("click", { preventDefault() {} })
    // The default action of a <summary> is to toggle the disclosure it heads.
    if (this.tag === "summary" && this.parent?.tag === "details") {
      const details = this.parent
      details.open = !details.open
      // A browser fires `toggle` on the <details> (asynchronously) after its state changed.
      setTimeout(() => details.dispatch("toggle"), 0)
    }
  }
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

/** The fixed words of a Session's name (DS-004 "Session titles and lookalikes"): the prefix, and the one text for a missing title. */
export const TITLE_PREFIX = "OpenCode title: "
export const NO_TITLE = "Title unavailable"
/** What a name shows for a title (or for none). */
export const named = (title: string | null) => title === null ? NO_TITLE : TITLE_PREFIX + title
/** The name element a control holds (the page paints every Session name into one), or undefined. */
export const nameIn = (node: FakeNode) => node.descendants().find(child => child.className === "name")
/** The title a control shows, without the prefix: the text of its isolated title, or "Title unavailable". */
export const titleOf = (node: FakeNode) => {
  const name = nameIn(node)
  const title = name?.children.find(child => child.tag === "bdi")
  return name ? (title ? title.textContent : name.textContent) : node.textContent
}
/** The cue a control gives outside the title (its position in its group), or "". */
export const cueIn = (node: FakeNode) => node.descendants().find(child => child.className === "cue")?.textContent ?? ""

export class FakeDom {
  readonly byId = new Map<string, FakeNode>()
  readonly root: FakeNode
  readonly rules: DisplayRule[]
  active: FakeNode | undefined
  title = ""
  readonly document: Events & { getElementById(id: string): FakeNode | null; createElement(tag: string): FakeNode; createElementNS(namespace: string, tag: string): FakeNode; title: string; visibilityState: string; activeElement: FakeNode | null; documentElement: { style: { properties: Map<string, string>; setProperty(name: string, value: string): void; getPropertyValue(name: string): string } } }
  readonly window: Events & { scrollY: number; innerHeight: number; scrollTo(x: number, y: number): void }
  // A minimal layout so viewport continuity can be tested apart from focus: journal entries stack below a 400 px
  // header at `rowHeight` each; the later-activity and way-back controls sit below them; everything else is at the top.
  scrollY = 0
  rowHeight = 80
  readonly viewportHeight = 700
  /** The width of a group heading's text space and of the rail's list, in CSS px, and the width of one character of its text: the model of "fits on one line". A test narrows `textRoom` and dispatches `resize`. */
  textRoom = 224
  charWidth = 8
  // The Plan view's elements stack below the same header at 40 px each, in document order, while it is displayed.
  /** Where the Plan view starts in the document: a test changes it to model layout above the Plan changing (an expanded or collapsed rail). */
  planBase = 300
  /**
   * Opt in to modelling the Recorded activity section's height: while it is rendered, every row of it (a paragraph or a measure
   * row, 40 px each) pushes the journal, the Plan and what follows them down. A test then sees whether the page kept the
   * reader's place when the section changed height, as a browser without scroll anchoring would show it.
   */
  modelActivity = false
  /** Where the journal's first entry starts in the document: a test raises it to put the whole journal below the first screen. */
  journalBase = 400
  private activityShift() {
    const section = this.byId.get("activity")
    if (!this.modelActivity || !section || !this.rendered(section)) return 0
    return section.descendants().filter(node => (node.tag === "p" || node.className === "m") && this.rendered(node)).length * 40
  }
  private planNodes() { const view = this.get("plan-view"); return this.rendered(view) ? view.descendants() : [] }
  private docTop(node: FakeNode): number {
    const entries = this.get("journal").descendants().filter(candidate => candidate.tag === "li" && candidate.parent?.className === "events")
    // A node inside an entry (an opened entry's link, its disclosure button) sits where its entry does.
    let owner: FakeNode | undefined = node
    while (owner && !entries.includes(owner)) owner = owner.parent
    const index = owner ? entries.indexOf(owner) : -1
    if (index >= 0) return this.journalBase + this.activityShift() + index * this.rowHeight
    const planned = this.planNodes().indexOf(node)
    if (planned >= 0) return this.planBase + this.activityShift() + planned * 40
    return ["more", "back"].includes(node.id) ? this.journalBase + this.activityShift() + entries.length * this.rowHeight + 200 : 0
  }
  private contentHeight() {
    const journal = this.rendered(this.get("journal")) ? this.get("journal").descendants().filter(node => node.tag === "li" && node.parent?.className === "events").length * this.rowHeight : 0
    const plan = this.planNodes().length
    // A Plan that starts lower than its default (planBase) makes the document that much longer.
    return this.journalBase + this.activityShift() + journal + plan * 40 + (plan > 0 ? Math.max(0, this.planBase - 300) : 0) + 400
  }
  /** Where the rail's visible area ends; by default, the window's end. A test lowers it to model a short rail. */
  railBottom: number | null = null
  rect(node: FakeNode) { if (node.id === "rail") return { top: 0, bottom: this.railBottom ?? this.viewportHeight }
    const top = this.docTop(node) - this.scrollY; return { top, bottom: top + (node.tag === "li" ? this.rowHeight : 40) } }
  /** What a browser does for focus(): scroll only when the element is out of view. */
  reveal(node: FakeNode) { const top = this.docTop(node) - this.scrollY; if (top < 0 || top > this.viewportHeight - 40) this.scrollTo(this.docTop(node)) }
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
      // The root element's style, as far as custom properties go: a page that sets one can be read back.
      documentElement: { value: { style: { properties: new Map<string, string>(), setProperty(name: string, value: string) { this.properties.set(name, value) }, getPropertyValue(name: string) { return this.properties.get(name) ?? "" } } } },
      createElement: { value: (tag: string) => new FakeNode(tag, dom) },
      createElementNS: { value: (_namespace: string, tag: string) => new FakeNode(tag, dom) },
      title: { get: () => dom.title, set: (value: string) => { dom.title = value } },
      visibilityState: { get: () => "visible" },
      activeElement: { get: () => dom.active ?? null },
    }) as FakeDom["document"]
    this.window = Object.defineProperties(new Events(), {
      scrollY: { get: () => dom.scrollY },
      innerHeight: { get: () => dom.viewportHeight },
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
    // Everything inside a closed <details> except its <summary> is not rendered, so it cannot take focus.
    if (node.parent?.tag === "details" && !node.parent.open && node.tag !== "summary") return false
    const matching = this.rules.filter(rule => this.matches(node, rule.selector))
    if (matching.at(-1)?.display === "none") return false
    return this.rendered(node.parent)
  }
  views() { return ["list", "session", "changed", "unavailable"].filter(name => this.rendered(this.get(name === "unavailable" ? "view-unavailable" : `view-${name}`))) }
  text(id: string) { return this.get(id).textContent }
  links() { return this.get("sessions").descendants().filter(node => node.tag === "a") }
  /** The disclosure button of the rail group that holds this link. */
  groupButtonOf(link: FakeNode) {
    const list = link.parent?.parent
    const at = list?.parent?.children.indexOf(list!) ?? -1
    return at > 0 ? list!.parent!.children[at - 1]!.descendants().find(node => node.tag === "button") : undefined
  }
  /** What a reader does before using a rail link in a closed group: presses the group's button. An open group is left as it is. */
  openGroupOf(link: FakeNode) { const list = link.parent?.parent; if (list?.hidden) this.groupButtonOf(link)?.click() }
  /** The rail's group buttons, in order: their visible text (the name, and "Contains current Session" while it applies). */
  groupButtons() { return this.get("sessions").descendants().filter(node => node.tag === "button") }
  /** The title each rail link shows ("Title unavailable" when it has none). */
  labels() { return this.links().map(titleOf) }
  /** The cue each rail link gives outside its title. */
  cues() { return this.links().map(cueIn) }
  visible(id: string) { return this.rendered(this.get(id)) }
  all() { return [...this.root.descendants()].flatMap(node => node.strings()).concat(this.title) }
}

export class FakeHistory {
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

export type Sent = { path: string; headers: Record<string, string>; body: string; init: RequestInit }

export async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

export async function until(label: string, ready: () => boolean) {
  for (let attempt = 0; attempt < 600; attempt++) {
    if (ready()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

export type Intercept = (path: string, body: string) => Promise<Response> | Response | void

/**
 * TRANSITIONAL, tests only. The page reads the ARS-025 wire (merged occurrences, roots pages with `empty`, the witnessed body with `tracking` and `attribution`);
 * the real owner at this commit still sends the earlier shapes. Until the owner side lands, this restates the owner's real answers in the new wire, mechanically and
 * without adding information, so the page's existing behaviour (entries, titles, Plans, records) stays exercised against the real catalog, journal and Store:
 *  - roots page: adds `empty` (true only for a first read with no row, no continuation);
 *  - retained journal: facts become dated fact occurrences (tied by equal neighbouring times, no attribution), `children` become undated family notes on the LAST page
 *    (placement unknown), `parent` is dropped, `tracking` is false and `family` is "links";
 *  - witnessed journal: `tracking` false, `attribution` null on every fact;
 *  - entry detail: `attribution` null after `work` (ARS-025 section 4.4, tracking off), and nothing else, on the earlier body exactly;
 *  - Related Actions: `tracking` false, each tie an object with `attribution` null, in the section 11.2 key order, on the earlier body exactly;
 *  - Plan: `tracking` false and `attribution` null on the Action, in the section 11.2 key order; the Plan body is untouched except that it carries NO task link: the earlier owner
 *    linked the viewer's own reports, and an untracked answer never links (section 11.3), so a link here would be false.
 * A test whose subject is a task link through the real owner and Store opts in with `openTab(..., { tracked: true })`: both routes are then restated as a TRACKED answer with
 * every tie and the Action "provisional" (the weakest claim, the only one that adds no information), and the links the earlier owner sent are kept.
 * It is not evidence of the owner's behaviour. Delete it when the owner emits ARS-025 itself; fixture tests (family-fixtures) do not use it.
 */
const lastTimes = new Map<string, string | undefined>()
/**
 * The earlier rail row `{handle, title}` restated with the group every row of ARS-025 section 2 now carries: `{"kind":"unknown"}`, which says nothing about where the Session ran. Only a row of
 * exactly those two keys is restated, so every other row (an extra key, a missing title, a retired label) stays as malformed as it was, and the historic fixture files stay byte for byte as they are.
 */
export const withRailGroups = (body: any): any => body && typeof body === "object" && body.status === "ok" && Array.isArray(body.rows)
  ? { ...body, rows: body.rows.map((row: any) => row && typeof row === "object" && !Array.isArray(row) && Object.keys(row).join() === "handle,title" ? { ...row, group: { kind: "unknown" } } : row) }
  : body
export function bridgeOwnerWire(path: string, request: string, data: any, children: Map<string, any[]> = new Map(), tracked = false): any {
  if (!data || typeof data !== "object" || data.status === "unavailable") return data
  if (path === "/catalog/session/entry") return bridgeEntryWire(data)
  if (path === "/catalog/session/actions") return bridgeActionsWire(data, tracked)
  if (path === "/catalog/session/plan") return bridgePlanWire(data, tracked)
  // A roots page whose rows are exactly the earlier {handle, title} gains the group each row now carries (see `withRailGroups`); a test whose subject is the group wire opts out with `bridge: false`.
  if (path === "/catalog/sessions") data = withRailGroups(data)
  // Only the earlier roots page exactly (its four keys, a handle-form continuation) is restated; anything else stays as it is.
  if (path === "/catalog/sessions" && Object.keys(data).sort().join() === "continuation,coverage,rows,status" && data.status === "ok" && Array.isArray(data.rows)
      && (data.continuation === null || /^[a-f0-9]{64}$/.test(data.continuation))) {
    const first = JSON.parse(request || "{}").continuation === undefined
    return { status: data.status, rows: data.rows, continuation: data.continuation, coverage: data.coverage, empty: first && data.rows.length === 0 && data.continuation === null && data.coverage === "end-reached" }
  }
  // Only the earlier body exactly (every key, no other) is restated: anything else is left as it is, so a malformed answer stays malformed.
  if (path !== "/catalog/session/timeline" || Object.keys(data).sort().join() !== "children,continuation,facts,parent,scope,session" || !Array.isArray(data.facts) || !Array.isArray(data.children)) return data
  if (data.scope !== "retained" && data.scope !== "this-instance") return data
  if (data.scope === "this-instance") {
    return { session: data.session, scope: data.scope, tracking: false, parent: data.parent, children: data.children,
      facts: data.facts.map((fact: any) => ({ kind: fact.kind, recorded_at: fact.recorded_at, agent: fact.agent, attribution: null })), continuation: data.continuation }
  }
  // A tie group longer than a page continues on the next page: its first fact shares the time the previous page ended on.
  const previous = lastTimes.get(data.session.handle)
  const facts = data.facts.map((fact: any, index: number, all: any[]) => ({ occurrence: "fact", dated: true,
    tied: [all[index - 1], all[index + 1]].some(other => other && other.recorded_at === fact.recorded_at) || (index === 0 && JSON.parse(request || "{}").continuation !== undefined && previous === fact.recorded_at), attribution: null, fact }))
  lastTimes.set(data.session.handle, data.facts.at(-1)?.recorded_at)
  // The earlier owner sends a Session's children with its first page only; they become undated notes, at the end (the last page).
  if (JSON.parse(request || "{}").continuation === undefined || data.children.length > 0) children.set(data.session.handle, data.children)
  const notes = data.continuation === null ? (children.get(data.session.handle) ?? []).map((child: any) => ({ occurrence: "note", dated: false, tied: false, attribution: null, created_at: null, child })) : []
  return { session: data.session, scope: data.scope, tracking: false, family: "links", occurrences: [...facts, ...notes], continuation: data.continuation }
}

/** The earlier entry body exactly (its Session and an entry with kind, recorded_at, agent and work, and no attribution) gains `attribution: null` after `work`; anything else is left as it is. */
function bridgeEntryWire(data: any): any {
  const entry = data.entry
  if (Object.keys(data).sort().join() !== "entry,session" || !entry || typeof entry !== "object" || Array.isArray(entry) || "attribution" in entry
      || !["kind", "recorded_at", "agent", "work"].every(key => key in entry)) return data
  const { kind, recorded_at, agent, work, ...rest } = entry
  return { ...data, entry: { kind, recorded_at, agent, work, attribution: null, ...rest } }
}

/** The earlier Actions body exactly (three keys; every Action with six keys and its ties as names) is restated untracked: `tracking` false and every tie `{ tie, attribution: null }`. */
function bridgeActionsWire(data: any, tracked: boolean): any {
  const plain = (value: any) => value && typeof value === "object" && !Array.isArray(value)
  if (Object.keys(data).sort().join() !== "actions,continuation,session" || !Array.isArray(data.actions)
      || !data.actions.every((item: any) => plain(item) && Object.keys(item).sort().join() === "goal,handle,plan,state,ties,title" && Array.isArray(item.ties) && item.ties.every((tie: unknown) => typeof tie === "string") && plain(item.plan))) return data
  // The Plan summary keeps every key it had (state first, as the new wire lists it), so a malformed one stays malformed.
  const actions = data.actions.map((item: any) => ({ handle: item.handle, title: item.title, goal: item.goal, state: item.state,
    ties: item.ties.map((tie: string) => ({ tie, attribution: tracked ? "provisional" : null })), plan: { state: item.plan.state, ...item.plan } }))
  return { session: data.session, tracking: tracked, actions, continuation: data.continuation }
}

/** The earlier Plan body exactly (`action`, `plan`, `session`; the Action with a handle and a title only) is restated untracked: `tracking` false and `attribution` null on the Action, and no task link (see below). */
function bridgePlanWire(data: any, tracked: boolean): any {
  const action = data.action
  if (Object.keys(data).sort().join() !== "action,plan,session" || !action || typeof action !== "object" || Array.isArray(action) || Object.keys(action).sort().join() !== "handle,title") return data
  // The earlier owner linked the viewer's own reports, without admission (ARS-025 section 11.3: "Both stop"); the new wire sends no task link without tracking, so this restatement
  // never carries one: it would be a false link on an untracked answer, and the page refuses it. Every other key of the Plan, malformed ones included, stays as it was.
  const unlinked = (plan: any) => !plan || !Array.isArray(plan.nodes) ? plan : { ...plan, nodes: plan.nodes.map((node: any) => {
    const report = node?.progress?.last_report
    if (!report || typeof report !== "object" || !("entry" in report)) return node
    const { entry: _entry, ...rest } = report
    return { ...node, progress: { ...node.progress, last_report: rest } }
  }) }
  return { session: data.session, tracking: tracked, action: { handle: action.handle, title: action.title, attribution: tracked ? "provisional" : null }, plan: tracked ? data.plan : unlinked(data.plan) }
}

// Opens the site the way a tab would: GET the root, then run its inline script.
// Browsers add Origin to same-origin POSTs; Bun's fetch does not, so add it here.
export async function openTab(origin: string, intercept?: Intercept, viewport = 1280, transform: (script: string) => string = script => script, options: { bridge?: boolean; tracked?: boolean; journal?: boolean } = {}) {
  const page = await fetch(`${origin}/${options.journal ? "journal" : ""}`)
  expect(page.status).toBe(200)
  const html = await page.text()
  const script = transform(/<script>([\s\S]*)<\/script>/.exec(html)![1]!)
  const dom = new FakeDom(html, viewport)
  const history = new FakeHistory(dom.window)
  const sent: Sent[] = []
  let fail = false
  const remembered = new Map<string, any[]>()
  const tabFetch = (path: string, init: RequestInit & { headers: Record<string, string> }) => {
    const body = String(init.body ?? "")
    sent.push({ path, headers: { ...init.headers }, body, init })
    if (fail) return Promise.reject(new TypeError("Failed to fetch"))
    // The reply is read here, so a test that waits for "the page read the reply" (bodyUsed) still sees it consumed; the page gets an equal reply.
    const bridge = async (response: Response) => {
      if (options.bridge === false || !["/catalog/sessions", "/catalog/session/timeline", "/catalog/session/entry", "/catalog/session/actions", "/catalog/session/plan"].includes(path)) return response
      const text = await response.text()
      let data: unknown
      try { data = JSON.parse(text) } catch { data = undefined }
      const bridged = response.status === 200 && data !== undefined ? bridgeOwnerWire(path, body, data, remembered, options.tracked === true) : data
      return new Response(bridged === data || bridged === undefined ? text : JSON.stringify(bridged), { status: response.status, headers: { "Content-Type": "application/json" } })
    }
    const injected = intercept?.(path, body)
    if (injected) return Promise.resolve(injected).then(bridge)
    return fetch(`${origin}${path}`, { ...init, headers: { ...init.headers, Origin: origin } }).then(bridge)
  }
  new Function("document", "window", "location", "history", "fetch", "AbortController", "setTimeout", "clearTimeout", "crypto", script)(
    dom.document, dom.window, { origin }, history, tabFetch, AbortController, setTimeout, clearTimeout, crypto)
  return {
    html, script, dom, history, sent,
    count: (path: string) => sent.filter(request => request.path === path).length,
    /** What has focus: its id, else the title it shows (a Session link), else its text. */
    active: () => dom.active?.id || (dom.active ? titleOf(dom.active) : undefined),
    click: (id: string) => dom.get(id).click(),
    /** Opens the first rail link that shows this title. */
    open: (label: string) => { const link = dom.links().find(node => titleOf(node) === label)!; dom.openGroupOf(link); link.click() },
    openRow: (index: number) => { const link = dom.links()[index]!; dom.openGroupOf(link); link.click() },
    setNetwork: (up: boolean) => { fail = !up },
  }
}

/** Rows titled "Session 1", "Session 2", ... unless `extra` gives a title: the names the page shows are the titles, so the rows must have some. */
export const rowsOf = (count: number, extra: Partial<NativeRow> = {}): NativeRow[] => Array.from({ length: count }, (_, i) => ({ id: `ses_${i}`, title: `Session ${i + 1}`, ...extra }))

// The site serves the production route table (ARS-025 section 12) over a real Store and witness (`routeSite`): the same owners the plugin composes, behind the real
// listener. `site` writes facts the way the plugin's hooks do.
export async function withSite<T>(inventory: ReturnType<typeof nativeInventory> | undefined, body: (origin: string, site: RouteSite) => Promise<T>, _options: { plans?: boolean; familyQualified?: boolean } = {}) {
  const port = await freePort()
  const site = inventory ? routeSite(inventory) : undefined
  const listener = await startDashboardListener(port, site?.routes)
  try { return await body(`http://127.0.0.1:${port}`, site as RouteSite) } finally { await listener?.close(); inventory?.dispose(); site?.close() }
}

export type Tab = Awaited<ReturnType<typeof openTab>>
export const hex = (c: string) => c.repeat(64)
export const json = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
/** The journal's entries: the items of its date lists, not the list items an opened entry's detail holds and not the Child Session notes (which are not entries). */
export const isEntry = (node: FakeNode) => node.tag === "li" && node.parent?.className === "events" && !node.className.split(" ").includes("note")
export const entriesOf = (tab: Tab) => tab.dom.get("journal").descendants().filter(isEntry)
export const withinNode = (node: FakeNode, tag: string, cls = "") => node.descendants().find(child =>
  child.tag === tag && (!cls || cls.split(/\s+/).every(name => child.classList.contains(name))))
/**
 * "children": the Timeline's child controls (family notes and reported recipients), in reading order. "family": the witnessed (O3) answer's compact
 * "Family links" list in the Timeline, and "parent" its Open parent Session link alone; a retained Timeline has none.
 */
export const linksIn = (tab: Tab, id: "parent" | "children" | "family") => id === "children"
  ? tab.dom.get("journal").descendants().filter(node => node.tag === "a" && node.parent?.className === "child")
  : tab.dom.get("family-list").descendants().filter(node => node.tag === "a" && (id === "family" || node.textContent.includes("Open parent Session")))

/** Reads a Timeline on to its end: "Show later activity" until it is gone, waiting for each page. Family notes of the transitional bridge arrive with the last one. */
export async function loadRest(tab: Tab) {
  for (let pages = 0; pages < 200 && tab.dom.visible("more"); pages++) {
    const before = tab.dom.get("journal").descendants().filter(node => node.tag === "li" && node.parent?.className.includes("events")).length
    tab.click("more")
    await until("a later page", () => tab.dom.get("journal").descendants().filter(node => node.tag === "li" && node.parent?.className.includes("events")).length > before)
  }
}
