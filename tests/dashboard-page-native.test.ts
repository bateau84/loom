import { test, expect } from "bun:test"
import { createHash } from "node:crypto"
import { createServer } from "node:net"
import { startDashboardListener } from "../src/dashboard-listener.js"

// These tests serve the real page from the real listener and run the page's own
// inline script against it. Only the browser is simulated, by a small DOM that
// reads the served markup. It refuses focus on hidden elements, as browsers do.
// Positive pairing uses an injected confirmer; the ordinary plugin has none.

type Handler = (event: any) => void
class Events {
  private handlers = new Map<string, Handler[]>()
  addEventListener(type: string, handler: Handler) { this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]) }
  dispatch(type: string, event: object = {}) { for (const handler of this.handlers.get(type) ?? []) handler({ type, ...event }) }
}

class FakeElement extends Events {
  hidden: boolean
  textContent = ""
  className = ""
  private attributes = new Map<string, string>()
  constructor(readonly id: string, readonly parent: string | undefined, hidden: boolean, private dom: FakeDom) { super(); this.hidden = hidden }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)) }
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  focus() { if (this.dom.rendered(this.id)) this.dom.active = this }
  contains(other: FakeElement): boolean { return other === this || (!!other.parent && this.contains(this.dom.get(other.parent))) }
  click() { if (this.dom.rendered(this.id)) this.dispatch("click", { preventDefault() {} }) }
  strings() { return [this.textContent, this.className, ...this.attributes.values()] }
}

class FakeDom {
  elements = new Map<string, FakeElement>()
  active: FakeElement | undefined
  title = ""
  visibilityState = "visible"
  readonly document: Events & { getElementById(id: string): FakeElement | null; title: string; visibilityState: string }
  readonly window = new Events()
  constructor(html: string) {
    const markup = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<script>[\s\S]*?<\/script>/, "")
    const stack: { tag: string; id?: string }[] = []
    for (const [, close, tag, attributes, selfClose] of markup.matchAll(/<(\/?)([a-z0-9]+)([^>]*?)(\/?)>/gi)) {
      const name = tag!.toLowerCase()
      if (close) {
        while (stack.length && stack.pop()!.tag !== name);
        continue
      }
      const id = /\bid="([^"]*)"/.exec(attributes!)?.[1]
      if (id) {
        const parent = [...stack].reverse().find(open => open.id)?.id
        this.elements.set(id, new FakeElement(id, parent, /\shidden(?=[\s>/]|$)/.test(attributes!), this))
      }
      if (!selfClose && !["meta", "br", "hr", "img", "link", "input"].includes(name)) stack.push({ tag: name, id })
    }
    const dom = this
    const events = new Events()
    this.document = Object.defineProperties(events, {
      getElementById: { value: (id: string) => this.elements.get(id) ?? null },
      title: { get: () => dom.title, set: (value: string) => { dom.title = value } },
      visibilityState: { get: () => dom.visibilityState },
      activeElement: { get: () => dom.active ?? null },
    }) as FakeDom["document"]
  }
  get(id: string) {
    const element = this.elements.get(id)
    if (!element) throw new Error(`no element ${id}`)
    return element
  }
  rendered(id: string): boolean {
    const element = this.get(id)
    return !element.hidden && (!element.parent || this.rendered(element.parent))
  }
  views() { return ["unpaired", "waiting", "paired", "unverified"].filter(name => this.rendered(`view-${name}`)) }
  visible(id: string) { return this.rendered(id) }
  text(id: string) { return this.get(id).textContent }
  all() { return [...this.elements.values()].flatMap(element => element.strings()).concat(this.title) }
}

type Sent = { path: string; method: string; headers: Record<string, string>; body: string; init: RequestInit }

async function freePort() {
  const probe = createServer()
  await new Promise<void>(resolve => probe.listen(0, "127.0.0.1", resolve))
  const port = (probe.address() as { port: number }).port
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return port
}

async function until(label: string, ready: () => boolean) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (ready()) return
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

// Opens the page the way a tab would: GET the root, then run its inline script.
// Browsers add Origin to same-origin POSTs; Bun's fetch does not, so add it here.
async function openTab(origin: string, before?: (path: string) => Response | void) {
  const page = await fetch(`${origin}/`)
  expect(page.status).toBe(200)
  const html = await page.text()
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
  const dom = new FakeDom(html)
  const sent: Sent[] = []
  const tabFetch = (path: string, init: RequestInit & { headers: Record<string, string> }) => {
    sent.push({ path, method: init.method ?? "GET", headers: { ...init.headers }, body: String(init.body ?? ""), init })
    const injected = before?.(path)
    if (injected) return Promise.resolve(injected)
    return fetch(`${origin}${path}`, { ...init, headers: { ...init.headers, Origin: origin } })
  }
  new Function("document", "window", "location", "fetch", "AbortController", "setTimeout", "clearTimeout", script)(
    dom.document, dom.window, { origin }, tabFetch, AbortController, setTimeout, clearTimeout)
  const tab = {
    html, script, dom, sent,
    click: (id: string) => dom.get(id).click(),
    bearer: () => sent.find(request => request.headers.Authorization)?.headers.Authorization?.slice(7),
    count: (path: string) => sent.filter(request => request.path === path).length,
    active: () => dom.active?.id,
  }
  return tab
}

// A controlled desktop confirmer. Aborting its signal fulfills with false, which
// is how a real adapter acknowledges that its prompt has stopped.
function controlledConfirmer() {
  const calls: { comparison: string; origin: string; signal: AbortSignal }[] = []
  let settle: (approved: boolean) => void = () => {}
  const confirm = (request: { comparison: string; origin: string; signal: AbortSignal }) => {
    calls.push(request)
    return new Promise<boolean>(resolve => {
      settle = resolve
      request.signal.addEventListener("abort", () => resolve(false), { once: true })
    })
  }
  return { confirm, calls, settle: (approved: boolean) => settle(approved) }
}

async function withListener<T>(options: Parameters<typeof startDashboardListener>[1], body: (origin: string, port: number) => Promise<T>) {
  const port = await freePort()
  const listener = await startDashboardListener(port, options)
  try { return await body(`http://127.0.0.1:${port}`, port) } finally { await listener?.close() }
}

const authorized = (origin: string, token: string, path: string) => fetch(`${origin}${path}`, {
  method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Loom-Pairing": "1", Authorization: `Bearer ${token}` }, body: "{}",
})

test("the served page is inert, self-contained and allowed only by exact content hashes", async () => {
  await withListener(undefined, async origin => {
    const response = await fetch(`${origin}/`)
    const html = await response.text()
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!
    const style = /<style>([\s\S]*)<\/style>/.exec(html)![1]!
    const hash = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`
    const policy = response.headers.get("content-security-policy")!
    expect(policy).toContain(`script-src ${hash(script)};`)
    expect(policy).toContain(`style-src ${hash(style)};`)
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("connect-src 'self'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toContain("unsafe")
    expect(response.headers.get("cache-control")).toBe("no-store")
    // Everything outside the one script and style block is markup that cannot load or run anything.
    const markup = html.replace(script, "").replace(style, "")
    expect(markup).not.toMatch(/\son[a-z]+=|\ssrc=|\sstyle=|javascript:|https?:\/\/(?!www\.w3\.org)/i)
    // No place to keep a credential beyond the script's own closure, and no way to render server text as markup.
    expect(script).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie|caches\b|history\.|location\.(hash|search|href|assign|replace)|innerHTML|insertAdjacentHTML|outerHTML|eval\(|new Function|WebSocket|EventSource|sendBeacon|postMessage|console\./)
    const tab = await openTab(origin)
    expect(tab.sent).toEqual([])
    expect(tab.dom.views()).toEqual(["unpaired"])
    expect(tab.dom.visible("pairing-bar")).toBe(false)
    expect(tab.dom.title).toBe("Pair this tab · Loom Ltd.")
  })
})

test("every control is a native button and there is no web approval", async () => {
  await withListener(undefined, async origin => {
    const html = await (await fetch(`${origin}/`)).text()
    const markup = html.replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*<\/style>/, "")
    const buttons = [...markup.matchAll(/<button\b[^>]*>/g)].map(([tag]) => ({ id: /\bid="([^"]*)"/.exec(tag)![1], type: /\btype="([^"]*)"/.exec(tag)?.[1] }))
    expect(buttons).toEqual(["disconnect", "pair", "cancel", "retry", "retry-unverified"].map(id => ({ id, type: "button" })))
    expect(markup.match(/<a\b/g)).toHaveLength(1)
    expect([...markup.matchAll(/\btabindex="([^"]*)"/g)].every(([, value]) => value === "-1")).toBe(true)
    expect(markup).not.toMatch(/<(input|select|textarea|form|details)\b|\brole="(?!status")/)
  })
})

test("the ordinary plugin has no confirmer, so the page reports unavailable and can be retried", async () => {
  await withListener(undefined, async origin => {
    const tab = await openTab(origin)
    tab.click("pair")
    tab.click("pair")
    await until("unavailable notice", () => tab.dom.text("notice").includes("Desktop confirmation isn't available"))
    expect(tab.dom.text("notice")).toStartWith("This tab wasn't paired.")
    expect(tab.sent.map(request => request.path)).toEqual(["/pair/challenge"])
    expect(tab.dom.views()).toEqual(["unpaired"])
    expect(tab.dom.visible("pairing-bar")).toBe(false)
    expect(tab.active()).toBe("pair")
    expect(tab.dom.get("pair").getAttribute("aria-disabled")).toBe("false")
    expect(tab.dom.text("announce")).toBe(tab.dom.text("notice"))
    expect(tab.bearer()).toBeUndefined()
    tab.click("pair")
    await until("second request", () => tab.count("/pair/challenge") === 2)
  })
})

test("approval on the desktop pairs only this tab, shows status, and disconnect revokes it", async () => {
  const desktop = controlledConfirmer()
  await withListener({ confirm: desktop.confirm }, async origin => {
    const tab = await openTab(origin)
    tab.click("pair")
    await until("waiting", () => tab.dom.views().includes("waiting"))
    await until("prompt", () => desktop.calls.length === 1)
    expect(tab.dom.text("comparison")).toBe(desktop.calls[0]!.comparison)
    expect(tab.dom.text("comparison")).toMatch(/^[a-f0-9]{16}$/)
    expect(tab.dom.text("origin")).toBe(origin)
    expect(desktop.calls[0]!.origin).toBe(origin)
    expect(tab.dom.views()).toEqual(["waiting"])
    expect(tab.active()).toBe("h-waiting")
    expect(tab.dom.title).toBe("Check your desktop · Loom Ltd.")
    expect(tab.dom.text("announce")).toStartWith("Waiting for approval on this computer.")
    expect(tab.dom.visible("notice")).toBe(false)
    expect(tab.bearer()).toBeUndefined()
    // The challenge secret travels only in the confirm body; the comparison value never does.
    const confirm = tab.sent.find(request => request.path === "/pair/confirm")!
    expect(JSON.parse(confirm.body)).toEqual({ challenge: expect.stringMatching(/^[a-f0-9]{64}$/) })
    expect(confirm.body).not.toContain(desktop.calls[0]!.comparison)

    desktop.settle(true)
    await until("paired", () => tab.dom.views().includes("paired") && tab.dom.text("catalog-note").startsWith("Checked"))
    expect(tab.dom.views()).toEqual(["paired"])
    expect(tab.dom.visible("pairing-bar")).toBe(true)
    expect(tab.dom.text("pairing-label")).toBe("Paired")
    expect(tab.active()).toBe("h-paired")
    expect(tab.dom.text("comparison")).toBe("")
    expect(tab.dom.text("announce")).toBe("Paired. Catalog unavailable.")
    expect(tab.dom.visible("notice")).toBe(false)
    expect(tab.dom.text("catalog-note")).toBe("Checked: still unavailable.")
    expect(tab.dom.title).toBe("Paired · Loom Ltd.")
    const token = tab.bearer()!
    expect(token).toMatch(/^[a-f0-9]{64}$/)

    tab.click("retry")
    await until("retry status", () => tab.count("/pair/status") === 2)
    await until("retry settled", () => tab.dom.get("retry").getAttribute("aria-disabled") === "false")
    expect((await authorized(origin, token, "/pair/status")).status).toBe(200)

    tab.click("disconnect")
    await until("disconnected", () => tab.dom.text("notice").startsWith("Disconnected."))
    expect(tab.dom.views()).toEqual(["unpaired"])
    expect(tab.dom.visible("pairing-bar")).toBe(false)
    expect(tab.active()).toBe("h-unpaired")
    expect(tab.count("/pair/disconnect")).toBe(1)
    expect((await authorized(origin, token, "/pair/status")).status).toBe(403)

    // The credential only ever appeared in Authorization headers and left nothing in the page.
    for (const request of tab.sent) {
      expect(request.path + request.body).not.toContain(token)
      expect(Object.entries(request.headers).filter(([, value]) => value.includes(token)).map(([name]) => name)).toEqual(
        request.headers.Authorization ? ["Authorization"] : [])
      expect(request.init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" })
    }
    expect(tab.dom.all().join("\n")).not.toContain(token)
  })
})

test("a declined, failed or expired request leaves the tab unpaired with focus on Pair", async () => {
  let time = 0
  let answer: "decline" | "throw" = "decline"
  await withListener({
    now: () => time,
    confirm: async () => {
      if (answer === "throw") throw new Error("desktop unavailable")
      return false
    },
  }, async origin => {
    const tab = await openTab(origin)
    const attempt = async (expected: string) => {
      time += 2000
      tab.click("pair")
      await until(expected, () => tab.dom.text("notice").includes(expected))
      expect(tab.dom.text("notice")).toStartWith("This tab wasn't paired.")
      expect(tab.dom.views()).toEqual(["unpaired"])
      expect(tab.active()).toBe("pair")
      expect(tab.dom.text("comparison")).toBe("")
      expect(tab.bearer()).toBeUndefined()
      expect(tab.dom.visible("pairing-bar")).toBe(false)
    }
    await attempt("declined, cancelled, expired or didn't match")
    answer = "throw"
    await attempt("could not be completed (status 400)")
    // The slot stays closed until the confirmer acknowledges shutdown; a rejection never does.
    time += 70_000
    tab.click("pair")
    await until("busy", () => tab.dom.text("notice").includes("Another pairing request is in progress"))
    expect(tab.dom.get("pair").getAttribute("aria-disabled")).toBe("false")
  })
  // The operator is still deciding when the request reaches its deadline.
  time = 0
  const desktop = controlledConfirmer()
  await withListener({ now: () => time, confirm: desktop.confirm }, async origin => {
    const tab = await openTab(origin, path => { if (path === "/pair/confirm") time = 59_999 })
    tab.click("pair")
    await until("expired", () => tab.dom.text("notice").includes("declined, cancelled, expired or didn't match"))
    expect(desktop.calls[0]!.signal.aborted).toBe(true)
    expect(tab.dom.views()).toEqual(["unpaired"])
    expect(tab.active()).toBe("pair")
    expect(tab.bearer()).toBeUndefined()
    desktop.settle(true)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(tab.dom.views()).toEqual(["unpaired"])
  })
})

test("Cancel and Escape stop the desktop request and the tab can pair again", async () => {
  let time = 0
  const desktop = controlledConfirmer()
  await withListener({ now: () => time, confirm: desktop.confirm }, async origin => {
    const tab = await openTab(origin)
    for (const stop of [() => tab.click("cancel"), () => tab.dom.document.dispatch("keydown", { key: "Escape" })]) {
      time += 2000
      const before = desktop.calls.length
      tab.click("pair")
      await until("prompt", () => desktop.calls.length === before + 1)
      expect(tab.dom.views()).toEqual(["waiting"])
      stop()
      expect(tab.dom.views()).toEqual(["unpaired"])
      expect(tab.active()).toBe("pair")
      expect(tab.dom.text("notice")).toBe("You cancelled the request. This tab wasn't paired.")
      expect(tab.dom.text("comparison")).toBe("")
      expect(tab.bearer()).toBeUndefined()
      await until("desktop request stopped", () => desktop.calls[before]!.signal.aborted)
      await new Promise(resolve => setTimeout(resolve, 20))
      // The abandoned request's late failure must not overwrite the cancellation.
      expect(tab.dom.text("notice")).toBe("You cancelled the request. This tab wasn't paired.")
      expect(tab.dom.views()).toEqual(["unpaired"])
    }
    // Escape outside a pending request does nothing.
    const notice = tab.dom.text("notice")
    tab.dom.document.dispatch("keydown", { key: "Escape" })
    expect(tab.dom.text("notice")).toBe(notice)
  })
})

test("a second tab cannot pair while a request is pending and never receives another tab's credential", async () => {
  const desktop = controlledConfirmer()
  await withListener({ confirm: desktop.confirm }, async origin => {
    const first = await openTab(origin)
    const second = await openTab(origin)
    first.click("pair")
    await until("first waiting", () => first.dom.views().includes("waiting"))
    second.click("pair")
    await until("second refused", () => second.dom.text("notice").includes("Another pairing request is in progress"))
    expect(second.dom.views()).toEqual(["unpaired"])
    expect(second.bearer()).toBeUndefined()
    desktop.settle(true)
    await until("first paired", () => first.dom.views().includes("paired"))
    expect(second.dom.views()).toEqual(["unpaired"])
    expect(second.sent.map(request => request.path)).toEqual(["/pair/challenge"])
  })
})

// Retries are driven with focus on the pressed button, as a keyboard or pointer user would have it.
const retryFrom = (tab: Awaited<ReturnType<typeof openTab>>, id: string) => { tab.dom.get(id).focus(); tab.click(id) }

test("a failed status check leaves the tab unconfirmed, never Paired, and a valid reply recovers it", async () => {
  const desktop = controlledConfirmer()
  await withListener({ confirm: desktop.confirm }, async origin => {
    let outage: "none" | "network" | "unexpected" = "none"
    const tab = await openTab(origin, path => {
      if (path !== "/pair/status" || outage === "none") return
      if (outage === "network") throw new TypeError("network down")
      return Response.json({ paired: false, catalog: "unavailable" })
    })
    tab.click("pair")
    await until("prompt", () => desktop.calls.length === 1)
    desktop.settle(true)
    await until("paired", () => tab.dom.text("catalog-note").startsWith("Checked"))
    expect(tab.dom.views()).toEqual(["paired"])
    expect(tab.dom.text("pairing-label")).toBe("Paired")
    const token = tab.bearer()!

    // Transport failure: nothing claims Paired, but the credential, Retry and Disconnect remain.
    const unconfirmed = () => {
      expect(tab.dom.views()).toEqual(["unverified"])
      expect(tab.dom.visible("h-paired")).toBe(false)
      expect(tab.dom.text("pairing-label")).toBe("Pairing unconfirmed")
      expect(tab.dom.title).toBe("Pairing not confirmed · Loom Ltd.")
      expect(tab.dom.text("h-unverified")).toBe("")
      expect(tab.dom.visible("pairing-bar")).toBe(true)
      expect(tab.dom.visible("disconnect")).toBe(true)
      expect(tab.dom.text("unverified-note")).toBe("Last check failed.")
      expect(tab.dom.get("retry-unverified").getAttribute("aria-disabled")).toBe("false")
      expect(tab.dom.text("notice")).toStartWith("Loom could not confirm this tab's pairing.")
      expect(tab.dom.text("notice")).not.toContain("holding its pairing")
      // Everything the tab shows while unconfirmed: no positive pairing claim anywhere visible.
      expect(["h-unverified", "pairing-label", "notice", "unverified-note"].map(id => tab.dom.rendered(id) ? tab.dom.text(id) : "").join(" ")).not.toMatch(/\bPaired\b/)
    }
    outage = "network"
    retryFrom(tab, "retry")
    await until("unconfirmed", () => tab.dom.views().includes("unverified"))
    unconfirmed()
    expect(tab.dom.text("notice")).toContain(`Reopen ${origin}/ from this computer while Loom is running.`)
    expect(tab.active()).toBe("h-unverified")

    // Still down: stays unconfirmed, and focus stays on the Retry the user pressed.
    retryFrom(tab, "retry-unverified")
    await until("second failure", () => tab.count("/pair/status") === 3)
    await until("settled", () => tab.dom.get("retry-unverified").getAttribute("aria-disabled") === "false")
    unconfirmed()
    expect(tab.active()).toBe("retry-unverified")

    // An answer that is not the expected status is also unconfirmed, with its own wording.
    outage = "unexpected"
    retryFrom(tab, "retry-unverified")
    await until("unexpected", () => tab.dom.text("notice").includes("unexpected answer (status 200)"))
    unconfirmed()

    // Valid reply for the same credential: Paired again, focus on the heading, same bearer throughout.
    outage = "none"
    retryFrom(tab, "retry-unverified")
    await until("recovered", () => tab.dom.views().includes("paired"))
    expect(tab.dom.views()).toEqual(["paired"])
    expect(tab.dom.text("pairing-label")).toBe("Paired")
    expect(tab.dom.title).toBe("Paired · Loom Ltd.")
    expect(tab.dom.text("catalog-note")).toBe("Checked: still unavailable.")
    expect(tab.dom.text("announce")).toBe("Paired. Catalog unavailable.")
    expect(tab.active()).toBe("h-paired")
    expect(new Set(tab.sent.filter(request => request.headers.Authorization).map(request => request.headers.Authorization))).toEqual(new Set([`Bearer ${token}`]))
    expect((await authorized(origin, token, "/pair/status")).status).toBe(200)

    // Returning to the tab rechecks by itself, in both directions, without moving focus.
    outage = "network"
    tab.dom.get("disconnect").focus()
    tab.dom.document.dispatch("visibilitychange")
    await until("unconfirmed by visibility", () => tab.dom.views().includes("unverified"))
    unconfirmed()
    expect(tab.active()).toBe("disconnect")
    outage = "none"
    tab.dom.document.dispatch("visibilitychange")
    await until("recovered by visibility", () => tab.dom.views().includes("paired"))
    expect(tab.dom.text("pairing-label")).toBe("Paired")
    expect(tab.active()).toBe("disconnect")
  })
})

test("after a restart the first definite answer ends the pairing; disconnecting while unreachable claims no revocation", async () => {
  const port = await freePort()
  const origin = `http://127.0.0.1:${port}`
  const desktop = controlledConfirmer()
  let listener = await startDashboardListener(port, { confirm: desktop.confirm })
  try {
    const tab = await openTab(origin)
    tab.click("pair")
    await until("prompt", () => desktop.calls.length === 1)
    desktop.settle(true)
    await until("paired", () => tab.dom.text("catalog-note").startsWith("Checked"))

    // The service is down: unconfirmed, not Paired.
    await listener?.close()
    listener = undefined
    retryFrom(tab, "retry")
    await until("unconfirmed", () => tab.dom.views().includes("unverified"))
    expect(tab.dom.text("pairing-label")).toBe("Pairing unconfirmed")
    expect(tab.dom.visible("h-paired")).toBe(false)
    expect(tab.dom.text("notice")).toContain("couldn't be reached")

    // Restarted: its memory of the pairing is gone, so the 403 is a confirmed loss, not another outage.
    listener = await startDashboardListener(port, { confirm: desktop.confirm })
    retryFrom(tab, "retry-unverified")
    await until("ended", () => tab.dom.views().includes("unpaired"))
    expect(tab.dom.text("notice")).toBe("Pairing ended. Pair this tab again to continue.")
    expect(tab.active()).toBe("h-unpaired")
    expect(tab.dom.visible("pairing-bar")).toBe(false)
    // An ended pairing leaves no credential behind to revoke or reuse.
    tab.dom.window.dispatch("pagehide", { persisted: false })
    expect(tab.count("/pair/disconnect")).toBe(0)

    // Pair again, lose the service, and disconnect while it is unreachable.
    tab.click("pair")
    await until("second prompt", () => desktop.calls.length === 2)
    desktop.settle(true)
    await until("paired again", () => tab.dom.text("catalog-note").startsWith("Checked"))
    await listener?.close()
    listener = undefined
    retryFrom(tab, "retry")
    await until("unconfirmed again", () => tab.dom.views().includes("unverified"))
    tab.click("disconnect")
    await until("unconfirmed disconnect", () => tab.dom.text("notice").includes("could not confirm the disconnect"))
    expect(tab.dom.views()).toEqual(["unpaired"])
    expect(tab.dom.visible("pairing-bar")).toBe(false)
    expect(tab.dom.text("notice")).toContain(`Reopen ${origin}/ from this computer while Loom is running.`)
    expect(tab.dom.text("notice")).not.toContain("Disconnected.")
    expect(tab.active()).toBe("h-unpaired")
    tab.click("pair")
    await until("pair attempt", () => tab.count("/pair/challenge") === 3)
    await until("unreachable pair", () => tab.dom.text("notice").startsWith("This tab wasn't paired. Loom's local site couldn't be reached."))
    expect(tab.active()).toBe("pair")
  } finally {
    await listener?.close()
  }
})

test("leaving the page revokes the pairing and stops a pending request; restored pages start unpaired", async () => {
  const desktop = controlledConfirmer()
  let time = 0
  await withListener({ now: () => time, confirm: desktop.confirm }, async origin => {
    const paired = await openTab(origin)
    paired.click("pair")
    await until("prompt", () => desktop.calls.length === 1)
    desktop.settle(true)
    await until("paired", () => paired.dom.text("catalog-note").startsWith("Checked"))
    const token = paired.bearer()!
    paired.dom.window.dispatch("pagehide", { persisted: false })
    await until("revoked", () => paired.count("/pair/disconnect") === 1)
    expect(paired.sent.at(-1)!.init).toMatchObject({ keepalive: true })
    expect(paired.sent.at(-1)!.headers.Authorization).toBe(`Bearer ${token}`)
    expect((await authorized(origin, token, "/pair/status")).status).toBe(403)

    // Restored from the back/forward cache: no credential survives, whatever was left on screen.
    paired.dom.window.dispatch("pageshow", { persisted: true })
    expect(paired.dom.views()).toEqual(["unpaired"])
    expect(paired.active()).toBe("h-unpaired")
    expect(paired.dom.text("notice")).toContain("restored from history")
    paired.dom.window.dispatch("pageshow", { persisted: false })
    expect(paired.dom.text("notice")).toContain("restored from history")

    const pending = await openTab(origin)
    time += 2000
    pending.click("pair")
    await until("second prompt", () => desktop.calls.length === 2)
    pending.dom.window.dispatch("pagehide", { persisted: false })
    await until("pending prompt stopped", () => desktop.calls[1]!.signal.aborted)
    expect(pending.count("/pair/disconnect")).toBe(0)

    // Leaving while the comparison value is still being requested ends that request quietly.
    time += 2000
    const early = await openTab(origin)
    early.click("pair")
    early.dom.window.dispatch("pagehide", { persisted: false })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(early.dom.text("notice")).toBe("Requesting a comparison value…")
    expect(early.count("/pair/confirm")).toBe(0)
  })
})

test("coming back to a paired tab rechecks the pairing", async () => {
  const desktop = controlledConfirmer()
  await withListener({ confirm: desktop.confirm }, async origin => {
    const tab = await openTab(origin)
    tab.click("pair")
    await until("prompt", () => desktop.calls.length === 1)
    desktop.settle(true)
    await until("paired", () => tab.dom.text("catalog-note").startsWith("Checked"))
    tab.dom.visibilityState = "hidden"
    tab.dom.document.dispatch("visibilitychange")
    expect(tab.count("/pair/status")).toBe(1)
    tab.dom.visibilityState = "visible"
    tab.dom.document.dispatch("visibilitychange")
    await until("recheck", () => tab.count("/pair/status") === 2)
    // Unpaired tabs never call a private endpoint.
    tab.click("disconnect")
    await until("disconnected", () => tab.dom.views().includes("unpaired") && tab.dom.text("notice").startsWith("Disconnected."))
    const requests = tab.sent.length
    tab.dom.document.dispatch("visibilitychange")
    expect(tab.sent.length).toBe(requests)
  })
})
