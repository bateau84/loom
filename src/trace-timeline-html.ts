import type { traceTimeline } from "./session-trace.js"

type Page = ReturnType<typeof traceTimeline>
type Event = Page["events"][number]

// Keep untrusted metadata in text nodes. Make invisible directional controls
// visible in identifiers and excerpts, as in the engineering history view.
const escape = (value: unknown) => String(value)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
    c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
  .replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)
// Avoid currency formatting that rounds a small positive charge to zero.
const decimal = new Intl.NumberFormat("en-US", { useGrouping: false, maximumSignificantDigits: 12 })
const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? decimal.format(value) : "Unknown"
const counted = (n: number, singular: string, plural = singular + "s") => `${n} ${n === 1 ? singular : plural}`

function subtotal(page: Page, field: keyof Page["reported_steps"], label: string) {
  const count = page.reported_steps[field]
  const steps = page.metrics.assistant_steps
  const coverage = steps ? `${count} of ${counted(steps, "step")} reported` : "No assistant steps"
  return `<div><dt>${label}</dt><dd>${count ? amount(page.metrics[field]) : "Unknown"}</dd>
    <dd class="meta">${coverage}${count && count < steps ? " · Partial" : ""}</dd></div>`
}

const calls = new Set(["tool_call", "agent_dispatch", "opaque_tool"])
const parts = new Set([...calls, "assistant_text", "assistant_other_part", "reasoning_present"])

// Only join adjacent parts. A page can start mid-message. A fresh header
// always starts a new group, even if an export repeats a message ID.
function groupEvents(events: Event[]) {
  const groups: Event[][] = []
  for (const event of events) {
    const previous = groups.at(-1)
    const head = previous?.[0]
    if (previous && head && (head.kind === "assistant_step" || parts.has(head.kind))
      && parts.has(event.kind) && head.source_message_id === event.source_message_id) previous.push(event)
    else groups.push([event])
  }
  return groups
}

function callRow(event: Event) {
  const label = event.kind === "agent_dispatch" ? "Dispatch" : event.kind === "opaque_tool" ? "Opaque tool" : "Tool"
  return `<li>${label} · <strong>${escape(event.tool)}</strong>${event.recipient ? " → " + escape(event.recipient) : ""}
    · ${escape(event.status)}${event.call_id ? ` · <code>${escape(event.call_id)}</code>` : ""}
    ${event.kind === "opaque_tool" ? " · Inner calls unknown" : ""}</li>`
}

function message(events: Event[]) {
  const head = events[0]
  const step = head.kind === "assistant_step"
  const continued = parts.has(head.kind)
  const tools = events.filter(event => calls.has(event.kind))
  const label = continued ? "Continued step" : head.kind.replaceAll("_", " ").replace(/^./, c => c.toUpperCase())
  const identity = step ? [head.agent || "Unknown agent", head.provider, head.model || "Unknown model"]
    : [head.agent, head.skill, head.status, head.outcome]
  const usage = step ? `<span class="usage">${amount(head.tokens_input)} in · ${amount(head.tokens_output)} out · USD ${amount(head.cost_usd)}</span>` : ""
  return `<details class="message"><summary><strong>${escape(label)}</strong>
    ${escape(identity.filter(Boolean).join(" · "))}${tools.length ? ` · ${counted(tools.length, "tool call")}` : ""}
    ${usage}</summary>
    <div class="body"><p>Message <code>${escape(head.source_message_id)}</code></p>
    ${continued ? "<p>The step header and its usage are outside this page.</p>" : ""}
    ${tools.length ? `<ul>${tools.map(callRow).join("")}</ul>` : ""}
    <details><summary>Projected source</summary><pre>${escape(JSON.stringify(events, null, 2))}</pre></details>
    </div></details>`
}

const styles = `
body{margin:0;background:#f5f7f8;color:#172836;font:1rem/1.55 system-ui,sans-serif;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
main{max-width:58rem;margin:auto;padding:clamp(1rem,4vw,3rem)}
header{border-top:4px solid #096d60;padding-top:1rem}
h1,h2,p,dd{margin:0}
h1{font-size:clamp(1.8rem,5vw,2.5rem);letter-spacing:-.035em}
h2{font-size:1.15rem;margin:1.6rem 0 .4rem}
p+p{margin-top:.4rem}
.meta,footer{font-size:.9rem;color:#485d6a}
dt,header strong{font-weight:650;color:#07675b}
dl,.stream{background:white;border:1px solid #cdd9dd;border-radius:.55rem}
.stream{margin-top:.8rem}
dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:.6rem 0}
dl div{padding:.85rem 1rem}
dl div+div{border-left:1px solid #dbe4e6}
dd{font-size:1.55rem;font-weight:650}
dd.meta{font-weight:400}
summary{cursor:pointer;padding:.85rem 1rem}
summary:hover,.message[open]>summary{background:#e8f4f1}
summary:focus-visible{outline:3px solid #045da0;outline-offset:-3px}
summary::marker{color:#096d60}
.message+.message{border-top:1px solid #dbe4e6}
.usage{display:block;margin-left:1rem;font-size:.9rem;color:#345364}
.body{padding:.8rem 1rem}
.body summary{padding:.5rem 0;color:#07675b}
pre,code{font: .9rem/1.55 ui-monospace,monospace;white-space:pre-wrap}
pre{margin:.4rem 0;padding:.75rem;background:#eff3f5}
footer{margin-top:1.5rem;border-top:1px solid #cdd9dd;padding-top:1rem}
@media(max-width:40rem){dl{grid-template-columns:1fr}dl div+div{border-left:0;border-top:1px solid #dbe4e6}dd{font-size:1.3rem}}
`

/** Render only the already authorized timeline page. No lookups or links to raw evidence. */
export function renderTraceTimelineHTML(page: ReturnType<typeof traceTimeline>): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><title>Session timeline · Loom</title><style>${styles}</style></head>
<body><main><header><strong>Loom · ${escape(page.source)}</strong><h1>Session timeline</h1>
<p>Session <code>${escape(page.session_id)}</code> · ${counted(page.source_messages, "source message")}</p>
<p class="meta">${escape(page.coverage.detail)}</p></header>
<h2>Reported page subtotals</h2>
<dl>${subtotal(page, "tokens_input", "Input tokens")}${subtotal(page, "tokens_output", "Output tokens")}${subtotal(page, "cost_usd", "Cost (USD)")}</dl>
<p class="meta">Only steps on this page contribute reported values. Child sessions and hidden calls can be missing. The full objective cost is unknown.</p>
<h2>Events on this page</h2>
<p>${counted(page.events.length, "event")} · ${counted(page.metrics.tool_calls, "tool call")} · ${counted(page.metrics.dispatches, "dispatch", "dispatches")} · ${page.next_cursor ? "More events follow" : "End of source"}</p>
<p class="meta">Expand a message to inspect its projected source. A step and its calls can span pages.</p>
${page.events.length ? `<div class="stream">${groupEvents(page.events).map(message).join("")}</div>` : "<p>No events on this page.</p>"}
<footer>${page.next_cursor ? `<p><strong>Next cursor</strong></p><pre>${escape(page.next_cursor)}</pre>` : ""}
<p>${escape(page.note)}</p></footer></main></body></html>`
}
