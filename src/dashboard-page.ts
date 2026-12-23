import { createHash } from "node:crypto"

// The local Session catalog, journal and Plan page (ADR-004, ADR-005 section B,
// ADR-006, ADR-007, ADR-008, ADR-010, ARS-022, DS-004, DESIGN.md). It is served by `dashboard-listener.ts`
// and reads only that listener's catalog, timeline, entry, actions, plan and statistics routes. It
// names every Session by its exact OpenCode title ("Title unavailable" when it has none the owner released; the handle
// alone is the identity) and shows the closed facts of one Session (kind, recorded time,
// configured agent ID and, for a Session whose retained journal is read, the tool, skill
// or lens, the host status and the start of the agent's record), each entry's own detail
// opened in place, the typed same-Session links of an entry, a task's link to the entry
// that decided its status, its Parent and Child Session links, the Actions Loom's records
// tie to that Session and each one's saved Plan as written, and honest limits. No record
// ID, ledger position, native ID, tool input or output, or fingerprint value ever reaches
// it. A title is text the page holds only in memory (one state per handle, ordered by when each request was sent, ARS-022 P3)
// and renders as text; it never reaches the address, history.state, document.title or any storage. The journal sits beside a supporting column of the agents the loaded entries name, the Related Actions and the skill-load records (ARS-020);
// a portrait is
// drawn only for a configured agent named exactly as one of the study's five, and the fixed coverage note is behind a native
// disclosure next to a short visible qualification. Every label, name, handle, agent and every piece of authored text is set with
// textContent and never interpreted as markup, a link target or an address. Navigation
// state lives in history.state (the view, Timeline or Plan, and the entries opened by
// their entry handles; never a title); the address stays "/" and carries no handle.

const style = String.raw`
*{box-sizing:border-box}
body{margin:0;background:#faf9f4;color:#172e39;font:16px/1.5 system-ui,sans-serif}
a{color:#146454;text-underline-offset:4px}
button{font:inherit;cursor:pointer}
:focus-visible{outline:3px solid #ac470c;outline-offset:3px}
a,button,summary,[tabindex]{scroll-margin-block:6px}
header :focus-visible{outline-color:#fffdf4}
.skip{position:absolute;top:-120px;left:8px;background:#fff;color:#172e39;padding:10px;z-index:5}
.skip:focus{top:8px}
header{display:flex;flex-wrap:wrap;align-items:center;gap:12px 24px;padding:14px 3%;background:#142f3c;color:#fffdf4}
.logo{font:bold 29px Georgia,serif;letter-spacing:-1.3px;display:flex;align-items:center;gap:12px}
.logo svg{width:38px}
.descriptor{border-left:1px solid #78919a;padding-left:24px;font-size:14px}
[hidden]{display:none!important}
.shell{display:grid;grid-template-columns:260px minmax(0,1fr);max-width:1650px;margin:0 auto;min-height:calc(100vh - 66px)}
.rail{background:#efefe7;border-right:1px solid #d8dcd4;padding:22px 16px 40px;position:sticky;top:0;align-self:start;max-height:var(--rail-room,calc(100vh - 66px));overflow-y:auto;scrollbar-gutter:stable}
.browse{display:none}
h1,h2,p,dl,dd,ul{margin:0}
ul{padding:0;list-style:none}
.label{font:bold 11px/1.6 ui-monospace,monospace;letter-spacing:1.5px;text-transform:uppercase;color:#53656b;margin-bottom:6px}
.rail a{display:block;min-height:44px;padding:9px 12px;border-left:4px solid transparent;text-decoration:none;font-size:15px}
.rail a:hover{background:#e3e7de}
.rail a.sel,.rail a[aria-current]{border-left-color:#146454;background:#d9e7dc;font-weight:700;text-decoration:underline;text-decoration-thickness:2px}
.rail h2{font:bold 14px/1.4 system-ui,sans-serif;margin:20px 0 4px;padding-left:16px}
.rail .note{padding-left:16px;margin:0 0 10px}
.rail #sessions[aria-busy=true]{opacity:.55}
.rail h2.group{margin:10px 0 0;padding:0;font:inherit;position:relative}
button.group{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;align-content:center;align-items:start;width:100%;max-width:100%;min-height:44px;padding:8px 12px;border:0;border-bottom:1px solid #d8dcd4;border-radius:0;background:transparent;color:#172e39;font:700 14px/1.4 system-ui,sans-serif;text-align:left;overflow-wrap:anywhere}
button.group:hover{background:#e3e7de}
button.group::before{content:"\25B8";content:"\25B8" / "";grid-column:1;grid-row:1}
button.group[aria-expanded=true]::before{content:"\25BE";content:"\25BE" / ""}
button.group .gname{grid-column:2;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}
button.group .gname.probe{white-space:pre;overflow:hidden;overflow-wrap:normal}
button.group .cue{grid-column:2;margin-top:0;font-weight:400}
.rail .path{display:block;margin:0;padding:6px 12px 8px;border-bottom:1px solid #d8dcd4;font:400 13px/1.4 ui-monospace,monospace;color:#172e39;white-space:pre-wrap;overflow-wrap:anywhere}
.rail .path.peek{position:absolute;left:0;right:0;top:100%;z-index:5;box-sizing:border-box;border:1px solid #142f3c;background:#fffdf4;box-shadow:0 4px 12px rgba(23,46,57,.28)}
.rail .path.peek.up{top:auto;bottom:100%;box-shadow:0 -4px 12px rgba(23,46,57,.28)}
.rail ul.members{margin:0 0 6px 12px}
.pager{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0 16px}
button{min-height:44px;min-width:44px;padding:8px 18px;border-radius:4px;border:2px solid #142f3c;background:#142f3c;color:#fffdf4;font-weight:650}
button:hover{background:#1e4456}
button.quiet{background:#faf9f4;color:#142f3c}
button.quiet:hover{background:#e2e6df}
button[aria-disabled=true]{background:#efefe7;color:#53656b;border-style:dashed;cursor:not-allowed}
main{padding:34px clamp(20px,4vw,70px) 80px;min-width:0;overflow-wrap:anywhere}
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
.family{margin:8px 0 18px}
.family p{margin:0 0 8px}
.family ul{list-style:none;margin:0;padding:0}
.family li{margin:0 0 8px}
.family a{display:inline-block;min-height:44px;padding:9px 14px;border:1px solid #c6cec6;background:#fffef9}
.return{display:inline-block;min-height:44px;padding:9px 0;margin:0 0 4px}
.day{font:normal 20px/1.25 Georgia,serif;margin:26px 0 14px;padding:0 0 6px;border-bottom:1px solid #d8dcd4}
.events{margin:0 0 8px;padding:0;list-style:none}
.events>li{position:relative;display:grid;grid-template-columns:5.75em 43px minmax(0,1fr);gap:0 13px;padding:0 0 25px}
.events>li:not(:last-child)::before{content:"";position:absolute;top:50px;bottom:3px;left:calc(5.75em + 13px + 21px);border-left:1px solid #abbdb5}
.events time,.events .untimed{font:13px/1.4 ui-monospace,monospace;font-variant-numeric:tabular-nums;color:#53656b;padding-top:12px}
.events time{white-space:nowrap}
.events .untimed{overflow-wrap:anywhere}
.events>.call-times{grid-column:1;grid-row:1;display:grid;align-content:start;gap:5px;padding-top:8px;min-width:0}
.phase-time{display:grid;gap:1px;margin:0;font:13px/1.35 ui-monospace,monospace;font-variant-numeric:tabular-nums;color:#53656b}
.phase-time-label{font:650 11px/1.3 system-ui,sans-serif;color:#41575c}
.call-times time{padding:0}
.call-times .untimed{grid-column:auto}
.phase-date{font:12px/1.3 ui-monospace,monospace;overflow-wrap:anywhere}
.phase-details{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;min-width:0}
.phase-details>button{max-width:100%;white-space:normal;text-align:left}
.phase-detail-panels>.detail{width:min(42rem,100%);box-sizing:border-box}
.requested-subagent{overflow-wrap:anywhere}
.entry{min-width:0}
.entry.warn{padding:13px 16px 10px;border-left:3px solid #b35425;background:#faeee2}
.by{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 9px;font-size:14px;margin:3px 0 4px}
.actor{font-weight:700}
.kind{font:700 11px/1.6 ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#3c6262}
.kind.call-kind{font:650 12px/1.4 ui-monospace,monospace;letter-spacing:normal;text-transform:none}
.warn .kind{color:#973b17}
.qual{display:block;color:#53656b;font-size:13px}
.qual.inline{display:inline}
.job>.qual{margin:0 0 10px}
.events .tie.qual{color:#41575c;font-weight:650}
.what{margin:2px 0}
.what h3{font:650 17px/1.36 system-ui,sans-serif;margin:0 0 4px}
.what p{margin:5px 0;font-size:15px;color:#374d55;max-width:68ch}
.disclose{margin:2px 0 0}
button.disclose{display:inline-flex;align-items:center;gap:6px;min-height:32px;min-width:24px;padding:3px 6px 3px 0;border:0;border-radius:2px;background:none;color:#146454;font:600 14px/1.4 system-ui,sans-serif;text-decoration:underline;text-underline-offset:4px}
button.disclose::before{content:"\25B8";content:"\25B8" / "";text-decoration:none}
button.disclose[aria-expanded=true]::before{content:"\25BE";content:"\25BE" / ""}
button.disclose:hover{background:#e5ece4}
button.disclose:active{background:#d9e7dc}
.face{display:block;flex:none;width:43px;height:43px;border-radius:50%;overflow:hidden;box-shadow:0 0 0 1px #182d3522}
.face svg{display:block;width:100%;height:100%}
.face.blank{box-shadow:none}
.face.mono{display:flex;align-items:center;justify-content:center;background:#e3e6de;color:#2f4a50;font:700 17px/1 system-ui,sans-serif}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
.detail{margin:8px 0 4px;padding:10px 14px;background:#eff0e9;border-left:3px solid #728988}
.detail p{margin:6px 0}
.detail ul{padding-left:18px;list-style:disc;margin:4px 0}
.detail li{padding:2px 0}
.detail a{display:inline-block;min-height:44px;padding:10px 0}
.detail .tag{margin-top:10px}
bdi{unicode-bidi:isolate}
.name{overflow-wrap:anywhere}
.name bdi{white-space:pre-wrap}
.name .none{font-style:italic}
.cue{display:block;font-size:13px;font-weight:400;color:#53656b;overflow-wrap:anywhere}
.rail a,.family a,.actions a,.child a,.return{max-width:100%;overflow-wrap:anywhere}
.line{display:block}
.child{margin:6px 0 2px}
.child .rl{display:block;font:700 11px/1.6 ui-monospace,monospace;letter-spacing:.06em;text-transform:uppercase;color:#3c6262}
.child a{display:inline-block;min-height:44px;padding:9px 14px;border:1px solid #c6cec6;background:#fffef9}
.events>li.note .entry{padding:2px 0 2px 14px;border-left:3px solid #c6cec6}
#rail-refresh{margin:8px 0 0 16px}
.jnote{margin:0 0 12px}
.more{margin:14px 0 0}
.views{display:flex;flex-wrap:wrap;gap:0 26px;border-bottom:1px solid #bcc7c5;margin:18px 0 22px}
.views a{display:inline-block;min-height:44px;padding:10px 2px;text-decoration:none;font-weight:650;color:#506269;border-bottom:3px solid transparent}
.views a[aria-current]{border-bottom-color:#146454;color:#146454;text-decoration:underline;text-decoration-thickness:2px}
h2.view{font:normal 26px/1.2 Georgia,serif;margin:6px 0 10px}
.text{white-space:pre-wrap;overflow-wrap:anywhere;unicode-bidi:isolate}
.columns{margin-top:20px;display:grid;grid-template-columns:minmax(0,1fr) 254px;grid-template-areas:"stream desk";gap:clamp(22px,3.5vw,64px);align-items:start}
.columns.solo{grid-template-columns:minmax(0,1fr);grid-template-areas:"stream"}
.stream{grid-area:stream;min-width:0}
.desk{grid-area:desk;min-width:0;border-top:3px solid #142f3c;padding-top:12px}
.desk h2{font:normal 24px/1.2 Georgia,serif;margin:4px 0 10px}
.desk .note{margin:8px 0}
.related{margin:22px 0 0}
.related summary{display:flex;align-items:center;min-height:32px;cursor:pointer;color:#146454;font-size:14px;font-weight:650}
.related li{padding:12px 0;border-top:1px solid #d8dcd4}
.related .name{font-weight:700}
.related p{margin:2px 0}
.related a{display:inline-block;min-height:44px;padding:10px 0}
.stats{margin:22px 0 0}
.stats>summary{display:flex;align-items:center;min-height:32px;cursor:pointer;color:#146454;font-size:14px;font-weight:650}
.stats>summary::before{content:"\25B8";content:"\25B8" / "";margin-right:6px}
.stats[open]>summary::before{content:"\25BE";content:"\25BE" / ""}
.stats h3{font:700 15px/1.3 system-ui,sans-serif;margin:0 0 3px;overflow-wrap:anywhere}
.stats .part,.stats section.part{margin:12px 0 0;padding:10px 0 0;border-top:1px solid #d8dcd4}
.stats .miss,.activity .miss{font-size:14px;margin:4px 0;padding:6px 10px;border-left:3px solid #b35425;background:#faeee2;color:#973b17}
.activity{margin:0 0 18px;padding:12px 16px 10px;border:1px solid #c6cec6;border-top:3px solid #316960;background:#fffef9}
.activity h2{font:700 17px/1.3 system-ui,sans-serif;margin:0 0 4px}
.activity .label{margin:0 0 2px}
.activity .m{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 16px;padding:4px 0;border-top:1px solid #e3e6df;font-size:14px}
.activity dt{flex:1 1 6em;min-width:0;overflow-wrap:anywhere}
.activity dd{flex:0 1 auto;max-width:100%;font-weight:700;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.activity .q{display:block;font-weight:400;font-size:13px;color:#53656b}
.activity dd .part{display:block;text-align:right}
.activity dd .pl{font-weight:400}
.activity .more{margin:8px 0 0}
.activity .note{margin:6px 0 0}
.stats .split{margin:8px 0 0}
.stats .tag{margin:8px 0 2px}
.stats .rows li{padding:3px 0;border-top:1px solid #e3e6df;font-size:14px}
.stats .rows .r1{display:flex;justify-content:space-between;gap:10px;margin:0}
.stats .rows .r1 bdi{min-width:0;overflow-wrap:anywhere}
.stats .rows .c{font-weight:700;font-variant-numeric:tabular-nums}
.stats .rows .r1 .c{white-space:nowrap}
.tally{margin:4px 0 0;padding:0;list-style:none}
.tally li{display:flex;align-items:center;gap:11px;padding:7px 3px;border-top:1px solid #e3e6df;font-size:14px;font-weight:650}
.tally .who{min-width:0;overflow-wrap:anywhere}
.tally small{display:block;color:#53656b;font-size:12px;font-weight:400}
.stats .grp p{margin:1px 0;font-size:14px}
.stats .grp .note{font-size:13px}
.stats .notes{margin-top:12px}
.stats .notes p{margin:6px 0}
.jhead{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 16px}
.lead{margin:0 0 4px;max-width:68ch;color:#374d55}
.coverage{margin:0 0 6px}
.coverage summary{display:flex;align-items:center;min-height:32px;width:max-content;max-width:100%;cursor:pointer;color:#146454;font-size:14px;font-weight:650}
.related summary::before,.coverage summary::before{content:"\25B8";content:"\25B8" / "";margin-right:6px}
.related[open]>summary::before,.coverage[open]>summary::before{content:"\25BE";content:"\25BE" / ""}
.coverage .note{padding:10px 14px;margin:4px 0;background:#eff0e9;border-left:3px solid #728988}
.job{border:1px solid #c6cec6;border-top:3px solid #316960;background:#fffef9;padding:16px 20px;margin:16px 0}
.job h3{font:normal 22px/1.25 Georgia,serif;margin:4px 0 6px}
.job .region{margin-top:12px}
.tasks,.tasks ol{list-style:none;margin:0;padding:0}
.tasks ol{margin-left:12px;padding-left:12px;border-left:2px solid #d8dcd4}
.task{padding:10px 0;border-top:1px solid #e3e6df}
.task .name{font-weight:700}
.task p{margin:3px 0}
.task p a{display:inline-block;min-height:44px;padding:10px 0}
.tag{font:700 12px ui-monospace,monospace;letter-spacing:.04em;text-transform:uppercase;color:#3c6262}
.status{display:inline-block;font:700 12px ui-monospace,monospace;letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border:1px solid #728988;background:#eff0e9;color:#2f4a50}
.status.reconfirm{border-color:#b35425;background:#faeee2;color:#973b17}
.task details{margin:4px 0 0}
.task summary{display:flex;align-items:center;min-height:44px;cursor:pointer;color:#146454;font-weight:650}
.task .field{padding-left:14px;border-left:3px solid #728988;margin:6px 0}
.task .field ul{padding-left:18px;list-style:disc}
@media(max-width:1100px){.shell{grid-template-columns:220px minmax(0,1fr)}
.columns{grid-template-columns:minmax(0,1fr);grid-template-areas:"desk" "stream"}
.desk h2{display:none}.related{margin:6px 0 0}}
@media(max-width:760px){
.descriptor{display:none}.logo{font-size:24px}.logo svg{width:29px}
.shell{display:block}
.rail{border-right:0;border-bottom:1px solid #d8dcd4;padding:14px 16px;position:static;max-height:none;overflow:visible}
.browse{display:inline-block}
.rail.collapsed .rail-body{display:none}
.rail-body{margin-top:12px}
main{padding:22px 16px}.paper{padding:16px}
.events>li{grid-template-columns:36px minmax(0,1fr);gap:0 10px}
.events time,.events .untimed{grid-column:2;grid-row:1;padding:2px 0 0}
.events time{white-space:normal}
.events>.call-times{grid-column:2;grid-row:1;padding:0}
.phase-details{width:100%}
.phase-details>button{flex:0 1 auto}
.events>li>.face{grid-column:1;grid-row:1 / span 2;width:36px;height:36px}
.events>li>.entry{grid-column:2;grid-row:2}
.events>li:not(:last-child)::before{left:18px;top:42px}
.face.mono{font-size:15px}
button.disclose{min-height:44px}.coverage summary,.related summary,.stats>summary{min-height:44px}
.job{padding:14px}.tasks ol{margin-left:2px;padding-left:8px}
}
@media(max-width:760px){.tally .face{width:32px;height:32px}.activity dd .part{text-align:left}}
@media(max-width:480px){.activity .m{display:block}.activity dd{margin:2px 0 0}}
@media(forced-colors:active){button{border:2px solid ButtonText}button.disclose{border:0}.entry.warn{border:2px solid CanvasText}.child a,.family a{border:2px solid LinkText}.face{outline:1px solid CanvasText}button[aria-disabled=true]{border-style:dashed}.notice{border:2px solid CanvasText}.rail a.sel,.rail a[aria-current]{border-left:4px solid CanvasText}.rail .path.peek{border:2px solid CanvasText}.views a{border-bottom:3px solid Canvas}.views a[aria-current]{border-bottom:3px solid CanvasText}.status{border:2px solid CanvasText}}
`

// The fixed coverage passage of DS-004 "Fixed coverage wording" for each tracking presentation; the page chooses between the two by the owner's flag.
// Without Part B (no reported-recipient lookup is available: ARS-025 section 12.3, "Disabled by default") the third sentence is the one DS-004 gives for that
// state, in every view: initial, loaded, empty and witnessed. The recipient-capable passage is not offered while that capability is disabled.
const coverageFor = (tracking: boolean) =>
  (tracking ? "Shows available Loom records in this project: " : "Shows what Loom recorded for this Session in this project: ") +
  "tool calls, skill and review-lens loads, and the agents' own records, newest first, at the times Loom recorded them. It does not say where each step ran. " +
  "Loom's records can be incomplete: work it did not record, records removed later, records it cannot read and some kinds of Loom records are not shown, " +
  "and tool inputs, results and skill text are not kept. Dispatch prompt unavailable. Return unavailable." +
  (tracking ? " Loom tracks Session identity only in supported standalone runs. Matches are best effort: a replacement Session can have the same identifying details. " +
    "Provisional records may belong to an earlier Session." : "") +
  " Dispatch calls aren't linked to child Sessions. Host outcomes describe tool calls, not whether the assigned work succeeded."

const script = String.raw`
;(() => {
"use strict"
const $ = id => document.getElementById(id)
const el = {
  rail: $("rail"), browse: $("browse"), project: $("project"), list: $("sessions"),
  prev: $("prev"), next: $("next"), coverage: $("coverage"), announce: $("announce"), main: $("main"),
  status: $("list-status"), back: $("back"), restart: $("restart"), retryDown: $("retry-unavailable"),
  sessionHeading: $("h-session"), downText: $("down-text"), changedText: $("changed-text"),
  openStatus: $("open-status"), family: $("family"), familyList: $("family-list"), journalView: $("journal-view"), reading: $("reading-note"),
  journal: $("journal"), empty: $("journal-empty"), more: $("more"), noHistory: $("journal-unavailable"), noHistoryHeading: $("journal-unavailable-heading"), noHistoryText: $("journal-unavailable-text"), noHistoryRetry: $("journal-unavailable-retry"), ret: $("return"),
  views: $("views"), goTimeline: $("go-timeline"), goPlan: $("go-plan"), related: $("related"), relatedSummary: $("related-summary"),
  relatedList: $("related-list"), relatedNote: $("related-note"), moreActions: $("more-actions"), timelinePane: $("timeline-pane"),
  timelineHeading: $("h-timeline"), planView: $("plan-view"), planHeading: $("h-plan"), planTime: $("plan-time"),
  planStatus: $("plan-status"), plans: $("plans"), scopeNote: $("scope-note"),
  limits: $("coverage-limits"), columns: $("columns"), desk: $("desk"), teamBlock: $("team-block"), teamSummary: $("team-summary"), teamStatus: $("team-status"), teamBody: $("team-body"), teamScope: $("team-scope"), team: $("team"), timeLabel: $("time-label"),
  activity: $("activity"), activityHeading: $("h-activity"), activityScope: $("activity-scope"), activityLimit: $("activity-limit"), activityFigures: $("activity-figures"), activityState: $("activity-state"), activityRead: $("activity-read"), activityRetry: $("activity-retry"),
  noticeBox: $("timeline-notice"), noticeText: $("timeline-notice-text"), noticeAction: $("timeline-notice-action"), supersededView: $("journal-changed"),
  familyNote: $("family-note"), coverageText: $("coverage-text"), refresh: $("rail-refresh"), railStatus: $("rail-status"),
  statsLive: $("stats-live"), stats: $("stats"), statsSummary: $("stats-summary"), statsStatus: $("stats-status"), statsBody: $("stats-body"), statsScope: $("stats-scope"), statsParts: $("stats-parts"),
}
const views = {
  list: [$("view-list"), $("h-list"), "Sessions"],
  session: [$("view-session"), $("h-session"), ""],
  changed: [$("view-changed"), $("h-changed"), "This view changed"],
  down: [$("view-unavailable"), $("h-unavailable"), "Catalog unavailable"],
}
const HANDLE = /^[a-f0-9]{64}$/
// The exact title the owner may send (ARS-022 section 2, checks 3 to 6): 1 to 512 UTF-16 code units, no lone surrogate, no control character
// or line or paragraph separator, and at least one character that is neither white space nor default-ignorable. Anything else on the wire
// is a malformed answer; a title is never altered to fit.
const TITLE_MAX = 512
const TITLE_BOUND = 2000      // Sessions with a title state: the owner issues at most this many handles
const titleOk = value => typeof value === "string" && value.length >= 1 && value.length <= TITLE_MAX && !/[\p{Cs}\p{Cc}\p{Zl}\p{Zp}]/u.test(value) &&
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(value)
const TAB_TITLE = "Sessions · Loom Ltd."
// DS-004 "Fixed coverage wording": chosen once for the supported presentation (the owner's tracking flag), never by Session, call or link count.
const COVERAGE_TEXT = ${JSON.stringify({ plain: coverageFor(false), tracked: coverageFor(true) })}
const coverageText = tracking => tracking ? COVERAGE_TEXT.tracked : COVERAGE_TEXT.plain
const COVERAGE = ["end-reached", "more-available", "scan-incomplete"]
// ARS-025 section 2: a rail page is whole native pages, at most ROW_TARGET - 1 + NATIVE_PAGE_LIMIT = 19 + 50 rows; a longer array is not the wire.
const MAX_ROWS = 69
const MAX_FACTS = 50
const MAX_CHILDREN = 50
// ARS-025 section 1: every non-null continuation (rail, retained Timeline and witnessed bodies) is an opaque owner key of exactly 64 lowercase
// hexadecimal characters. The page posts it back unchanged and never reads it.
const CONT = /^[0-9a-f]{64}$/
const ATTRIBUTIONS = ["best-effort", "provisional"]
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
// The closed wire of a retained journal (ADR-007 "Journal route" and "Entry route"). An entry handle is sealed text of at most 256
// base64url characters; a record is at most 131,072 characters, so no authored or recorded field is longer than that.
const ENTRY = /^[A-Za-z0-9_-]{40,256}$/
const CHOICE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const MAX_TEXT = 131072
const MAX_LIST = 1000
// Entries that can stay opened at once. Each is remembered by its handle (at most 256 characters) in the history entry, so this
// is the history-state budget (about half a MiB), not a reading limit. Opening one more says so and opens nothing; nothing is
// ever remembered in part. Coming back reads them again at most POOL at a time.
const MAX_OPEN = 2000
const POOL = 4
const EAGER = 24          // opened entries read before a destination is shown: the one holding the invoking link, then the nearest to the reading place
// A journal has at most 100,000 facts (ADR-007). It is read on while its facts are fewer than this, however many pages that takes.
const MAX_JOURNAL = 100000
const EXCERPT = 200       // code points of an authored record's text in the list
const VERDICTS = ["pass", "fail", "inconclusive"]
const LENSES = new Map([["assessment", "Assessment"], ["qa", "QA"]])
const RECIPIENTS = ["agent", "role", "dispatcher", "user", "session", "manual"]
const UNMATCHED = new Map([["capture-gap", "Loom's capture had a gap before the call started"],
  ["ambiguous-host-call", "more than one call could have been its start"], ["missing-start", "Loom had no start for it"],
  ["already-finished-host-call", "that call had already finished"], ["observer-restarted", "Loom's observer restarted in between"],
  ["actor-mismatch", "the start belonged to another agent"], ["input-mismatch", "the start's input differed"], ["other", "another reason"]])
const CONTENT_CHECKS = new Map([["included", "Included the installed skill text when Loom checked"],
  ["not-included", "Did not include the installed skill text when Loom checked"], ["not-checked", "Loom did not check the installed skill text"]])
const OBSERVATIONS = ["tool-started", "tool-finished", "skill-loaded", "review-lens-loaded"]
// The keys each kind adds to the list fact and to the entry detail (ADR-007 tables), besides the keys every one has.
const FACT_FIELDS = new Map([
  ["tool-started", ["tool", "dispatch"]], ["tool-finished", ["tool", "status", "dispatch"]], ["skill-loaded", ["skill"]], ["review-lens-loaded", ["lens", "skill"]],
  ["claim", ["excerpt", "truncated"]], ["result", ["excerpt", "truncated"]], ["concern", ["excerpt", "truncated"]],
  ["completion-reported", ["excerpt", "truncated"]], ["reopened", ["excerpt", "truncated"]], ["question", ["excerpt", "truncated"]],
  ["assessment", ["verdict", "excerpt", "truncated"]], ["qa", ["verdict", "excerpt", "truncated"]], ["answer", ["excerpt", "truncated"]],
])
const ENTRY_FIELDS = new Map([
  ["claim", ["text", "references", "links"]], ["result", ["text", "references", "links"]], ["concern", ["text", "references", "links"]],
  ["assessment", ["text", "references", "links", "verdict"]], ["qa", ["text", "references", "links", "verdict"]],
  ["completion-reported", ["text", "references"]], ["reopened", ["text"]],
  ["question", ["text", "context", "choices", "blocking", "recipient", "attachments"]],
  ["answer", ["text", "reason", "question", "attachments"]],
  ["tool-started", ["tool", "capture_gap", "finish"]], ["tool-finished", ["tool", "status", "matched", "start", "unmatched"]],
  ["skill-loaded", ["skill", "content_check"]], ["review-lens-loaded", ["lens", "skill"]],
])
const day = new Intl.DateTimeFormat(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
const zone = (() => { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || "your time zone" } catch (error) { return "your time zone" } })()
const reopen = "Reopen " + location.origin + "/ from this computer while Loom is running."

// The closed Plan wire (ADR-006). A Plan saves no name or description of its own: its name is the Action's title.
const MAX_ACTIONS = 50
const MAX_LISTED = 2000   // the owner remembers at most this many Action handles for one page lifetime
const MAX_NODES = 300
const NODE_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,119}$/
const STATES = ["active", "paused", "completed", "cancelled"]
const TIES = new Map([["activity", "recorded activity"], ["plan-save", "saved the Plan"], ["selection", "current selection"]])
const NODE_KINDS = new Map([["phase", "Phase"], ["wave", "Wave"], ["task", "Task"], ["subtask", "Subtask"]])
// A report is the agent's own: none of these states says a task was verified.
const PROGRESS = new Map([["open", "Open"], ["reported-complete", "Reported complete"],
  ["needs-reconfirmation", "Needs reconfirmation"], ["validity-unknown", "Validity unknown"]])
const REASONS = new Map([["processing-limit", "processing limit"], ["node-not-in-current-plan", "task not in the current Plan"]])
const stamp = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })

const epoch = (() => {
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
})()
let nav = 0          // bumped by every navigation; answers for an older one are dropped
let current = null   // history state of the entry on screen
let model = { rows: [], continuation: null, coverage: "end-reached" }
// The rail's working-directory groups (ARS-025 section 2, DS-004 "Directory disclosures"), in memory for this visit only: a reload, a new tab or an owner restart
// starts them empty. A token (the owner's opaque group digest) is the key of the path it was sent with and of its open or closed state; a token is never shown,
// spoken, written to the DOM, the address, history.state, storage or any report, and a group is never matched by anything else, a path or a label included. The
// "Unknown working directory" section has no token and so no continuity: each response lays it out closed. A path is shown only as text of the group's own
// display (its heading, its preview and inline line, and the description the heading button names by an ID this page makes); it is in no attribute value, address,
// history.state, storage, request or report.
const groupPaths = new Map()     // token -> the path it came with: a token keeps one path for as long as the owner lives
const groupOpen = new Map()      // token -> true while the reader has it open
let railGroups = []              // the sections on screen: { key, directory, path, rows, label, open, button, name, labelNode, gap, pathLine, list, cue }
let links = new Map()
let selected = ""
let busy = false
let reading = null   // the Session journal on screen: { target, facts, continuation, loading }
// Deliberate reader input (keys, wheel, touch, pointer), counted. A restoration that began before some input ends its own delayed focus and scroll (DS-004 "Open and return").
let inputs = 0
let familyLinks = new Map()  // controls a history entry can name as the one that opened it: family links, view links, Action links
// The Session on screen: its Related Actions read, the view showing, and the Plan panels of this view.
// { target, pane: "timeline" | "plan", related: { status: "ok" | "down", text, tracking (ok only), actions, continuation, loading }, panels, saved: the reading place the Timeline was left at,
// which a Plan view restored from history gets back from the entry it was switched from }
let screen = null

// One title state per Session handle (ARS-022 P3), ordered by when each REQUEST WAS SENT, never by when its answer arrived. Several requests about
// one Session are in flight at once on different routes and complete in any order. post gives each request the next number as it is sent; a completed
// request that the closed wire accepts OBSERVES the handles it names: a title (or null) from an identity, or null from the unavailable answer about
// the request's own subject on a route that admits it natively. An observation replaces a handle's state only if its number is greater than that
// state's, whether or not the navigation that sent it is still current: a later accepted answer never undoes the view the reader chose, and an
// earlier request can never bring back a title a later one replaced. A handle without a state shows "Title unavailable".
// States are held here, in memory, and cleared with the page; at most TITLE_BOUND are kept. To admit another when full, the state with the lowest
// number is dropped and "floor" rises to that number: an observation for a handle without a state applies only above the floor, so a dropped name
// is not revived by an older answer either.
let sentRequests = 0
// The handles an entry answer has said name a superseded lifetime ("changed", ARS-025 section 4.4), for as long as this page lives. Nothing is stored: not in the
// history state, not in storage, not in an address, so a fresh page asks again. A handle names one lifetime, so it can never become current again; once it is here
// nothing more is asked about it, and every other handle is untouched.
const supersededHandles = new Set()
const titles = new Map()   // handle -> { n, title }
let floor = 0
const mounted = new Map()  // handle -> the name elements on screen for it, so a new state reaches every one of them in place
let mountedCount = 0

function applyTitle(n, handle, title) {
  const known = titles.get(handle)
  if (known) {
    if (n <= known.n) return
    known.n = n
    if (known.title === title) return
    known.title = title
  } else {
    if (n <= floor) return
    if (titles.size >= TITLE_BOUND) {
      let lowest
      for (const [other, state] of titles) if (!lowest || state.n < lowest.state.n) lowest = { handle: other, state }
      const dropped = lowest.state.n < n ? lowest : { handle, state: { n } }
      floor = dropped.state.n
      if (dropped.handle === handle) return
      titles.delete(dropped.handle)
      showNames(dropped.handle)
    }
    titles.set(handle, { n, title })
  }
  showNames(handle)
}

// The name of one Session wherever it is shown: the fixed "OpenCode title:" and the title as text in its own bidirectional isolate, or the one fixed
// "Title unavailable" alone. Every copy shows the handle's CURRENT state and is repainted in place when it changes, without moving focus.
function paintName(box, handle) {
  const state = titles.get(handle)
  if (state && state.title !== null) box.replaceChildren(make("span", "", "OpenCode title: "), make("bdi", "", state.title))
  else box.replaceChildren(make("span", "none", "Title unavailable"))
}
function nameOf(handle) {
  const box = make("span", "name")
  if (!mounted.has(handle)) mounted.set(handle, new Set())
  mounted.get(handle).add(box)
  mountedCount++
  paintName(box, handle)
  return box
}
function showNames(handle) {
  // Names that left the page are forgotten here, never while a view is being built.
  if (mountedCount > 4096) {
    mountedCount = 0
    for (const [other, boxes] of mounted) {
      for (const box of boxes) if (!box.isConnected) boxes.delete(box)
      if (boxes.size === 0) mounted.delete(other); else mountedCount += boxes.size
    }
  }
  const boxes = mounted.get(handle)
  if (!boxes) return
  // A title can be many lines long, so a late repaint can move everything below it. It keeps the focused control and the reading place where the
  // reader sees them (DS-004 "Session titles and lookalikes"), without moving focus.
  holdPlace(() => {
    for (const box of boxes) {
      if (box.isConnected) paintName(box, handle)
      else { boxes.delete(box); mountedCount-- }
    }
  }, true)
}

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
  return state.view === "session" && typeof state.handle === "string" && HANDLE.test(state.handle) && !!state.list &&
    (state.pane === "timeline" || state.pane === "plan") && validSeen(state.seen) &&     Array.isArray(state.open) && state.open.length <= MAX_OPEN && state.open.every(entry => typeof entry === "string" && ENTRY.test(entry)) &&
    typeof state.arrived === "string" && (state.arrived === "" || ENTRY.test(state.arrived)) && (state.through === undefined || (typeof state.through === "string" && THROUGH.test(state.through)))
}
// The Plans a Plan entry had open: [Action handle, revision, task positions] entries. They say which panels to open again,
// which revision the reader had read and which task details were expanded in it, so a revision that moved is the changed
// view rather than a splice. A task position is the task's place in that revision (a number, never text), meaningful
// only for that revision and applied only after the revision is read again and found to be the same.
function validSeen(seen) {
  return Array.isArray(seen) && seen.length <= MAX_ACTIONS && seen.every(open => Array.isArray(open) && open.length === 3 &&
    typeof open[0] === "string" && HANDLE.test(open[0]) && Number.isInteger(open[1]) && open[1] >= 1 &&
    Array.isArray(open[2]) && open[2].length <= MAX_NODES && open[2].every(at => Number.isInteger(at) && at >= 0 && at < MAX_NODES))
}
function position(state) { return state.view === "session" ? state.list : state }
// How far into a Session's Timeline the reader had read when this history entry was left, named by the identity of the last occurrence read (ARS-025 section 6: history holds
// handles, the view and return keys only, never a title, a time or a count): "f:" and its entry handle, or "n:" and a note's child handle. A witnessed (O3) row has no handle,
// so its chain keeps no name here. Reading it again goes on until that occurrence is on screen; it never selects one by position.
const THROUGH = /^(?:f:[A-Za-z0-9_-]{40,256}|n:[a-f0-9]{64})?$/
const throughOf = chain => {
  const last = chain.occurrences && chain.occurrences[chain.occurrences.length - 1]
  return last ? keyOf(last) : ""
}
// What a history entry had loaded when it was left, kept in memory for this page's life and keyed by the entry's own id, never in history: how many Related Actions, and for a
// witnessed chain (whose rows have no handle to name) how far it was read. Newest first, a fresh first page with newer activity would stop short of a count of rows, so that reach is the
// recorded time "at" of the last row loaded and "rows", how many loaded rows have exactly that time (ARS-025 section 4.2); "depth" is the plain count, used only when no time was kept.
// A page that was reloaded has none and reads a first page.
const reach = new Map()
function reachOf(chain, actions) {
  const rows = chain ? chain.occurrences : []
  const kept = { depth: rows.length, actions }
  if (chain && chain.scope === "this-instance" && rows.length) {
    kept.at = rows[rows.length - 1].at
    kept.rows = rows.filter(occurrence => occurrence.at === kept.at).length
  }
  return kept
}
// Whether a witnessed chain holds what its reach says: at least "rows" rows at the kept time, or a row strictly older than it (the end of the chain also ends the read).
// A reach with no time, or a chain of the other scope, falls back to the plain count.
const holdsReach = (chain, had) => had && had.at !== undefined && chain.scope === "this-instance"
  ? chain.occurrences.filter(occurrence => occurrence.at === had.at).length >= had.rows || chain.occurrences.some(occurrence => occurrence.at < had.at)
  : chain.occurrences.length >= (had ? had.depth : 0)
// Whether a chain has been read far enough: to the occurrence "through" names (a witnessed chain: as far as its kept reach), and for a return to the control the return key names.
const readDone = (through, had, rk) => chain => (through ? chain.occurrences.some(occurrence => keyOf(occurrence) === through) : holdsReach(chain, had)) && (!rk || locate(chain, rk) >= 0)

// Where the reader was in a journal when a history entry was left: the entry at the top of the viewport (its place in
// the list, its recorded time and its offset), kept in memory for this page's life and keyed by the entry's own id.
// An entry, not a pixel count, so it still means something if the layout changed; separate from where focus goes.
const positions = new Map()
function savePosition() {
  if (!current || current.view !== "session" || !current.id || !screen || views.session[0].hidden) return
  reach.set(current.id, reachOf(reading, screen.related.actions.length))
  const related = !el.related.hidden && el.related.open === true
  // Coverage and limitations belongs to this history entry like Related Actions does: it is one <details> shared by every Session
  // destination, so what each entry had open is kept here and put back (or reset) on arrival.
  const coverage = el.limits.open === true
  // The team and the skill-load records are more disclosures of the supporting column and are this history entry's own in the same way.
  const records = el.stats.open === true, team = el.teamBlock.open === true
  // The Plan view keeps the task at the top of the viewport (and how far down it was, for a Plan with no task on screen), so a layout
  // change above it, such as the narrow Sessions list collapsing, does not move the reader to another task. A Timeline that has no
  // journal keeps only how far down it was.
  if (current.pane === "plan") {
    const boxes = planBoxes(), index = boxes.findIndex(box => box.getBoundingClientRect().bottom > 0)
    positions.set(current.id, index < 0 ? { y: window.scrollY, related, coverage, records, team } : { y: window.scrollY, related, coverage, records, team, task: index, offset: boxes[index].getBoundingClientRect().top })
    return
  }
  if (!reading || el.journalView.hidden) { positions.set(current.id, { y: window.scrollY, related, coverage, records, team }); return }
  const items = reading.items || []
  const index = items.findIndex(item => item.getBoundingClientRect().bottom > 0)
  // The occurrence at the top of the viewport is kept by its own identity (keyOf), with its place as a hint only, so a prefix that changed does not move the reader to another row.
  const place = index < 0 ? { y: window.scrollY, related, coverage, records, team } : { y: window.scrollY, related, coverage, records, team, index, key: keyOf(reading.occurrences[index]), time: reading.occurrences[index].at, offset: items[index].getBoundingClientRect().top }
  positions.set(current.id, place)
  // Switching views by link makes a new entry; the journal comes back to this place when the reader returns to it.
  screen.saved = place
}
// After the journal is on screen again: bring the same entry back to the same place; if it is gone, the nearest one below it.
function restoreReading(saved) {
  if (!saved || !reading) return
  const items = reading.items || []
  if (!items.length || saved.index === undefined) { window.scrollTo(0, saved.y || 0); return }
  let index = saved.key ? reading.occurrences.findIndex(occurrence => keyOf(occurrence) === saved.key) : -1
  // The occurrence is gone: the first one below its place in the displayed (newest first) order that is no newer. When every dated one is newer, the nearest in time is the last
  // dated one shown. Without a time, the one now at its old place.
  if (index < 0 && saved.time) {
    index = reading.occurrences.findIndex(occurrence => occurrence.dated && occurrence.at <= saved.time)
    if (index < 0) for (let i = reading.occurrences.length - 1; i >= 0 && index < 0; i--) if (reading.occurrences[i].dated) index = i
  }
  if (index < 0) index = Math.min(saved.index, items.length - 1)
  window.scrollTo(0, Math.max(0, items[index].getBoundingClientRect().top + window.scrollY - saved.offset))
}

// The task boxes of the Plans open on screen, in reading order: what a Plan place is anchored to.
const planBoxes = () => screen ? [...screen.panels.values()].flatMap(panel => panel.boxes) : []
function restorePlan(saved) {
  if (!saved) return
  const box = saved.task !== undefined ? planBoxes()[saved.task] : undefined
  window.scrollTo(0, box ? Math.max(0, box.getBoundingClientRect().top + window.scrollY - saved.offset) : saved.y || 0)
}

function show(name, focus) {
  if (name !== "session") retireStatistics()
  for (const key of Object.keys(views)) views[key][0].hidden = key !== name
  // The tab keeps one fixed name: the focused heading and the page status name the destination, so no title reaches the tab, its history or any list of tabs.
  document.title = TAB_TITLE
  if (focus) focus.focus()
}

// The desktop rail is sticky and scrolls on its own, and at the top of the page it starts BELOW the masthead, whose height is not fixed (it wraps with larger
// text and spacing, and with the window's width). A box as tall as the window would end below the window's edge, and scrolling it could not then reveal a
// focused row in its last stretch. So its room is what the window actually has left for it: the window's height less the part of the masthead that is
// still on screen, which is nothing once the page has scrolled past it. It is kept up to date as the window, the masthead and the scroll position change.
// It is a custom property, because a rule for narrow windows (a rail that is not sticky and has no height limit) must still be able to override it.
function fitRail() {
  const root = document.documentElement, shell = el.rail.parentElement
  if (!root || !root.style || !shell) return
  root.style.setProperty("--rail-room", Math.max(0, window.innerHeight - Math.max(0, shell.getBoundingClientRect().top)) + "px")
}

// At narrow widths the Sessions rail sits behind "Browse Sessions". Open state
// and the button's aria-expanded always change together, so a destination that
// focuses a Session link must open the rail first: a hidden link cannot take focus.
function setRail(open) {
  el.rail.classList.toggle("collapsed", !open)
  el.browse.setAttribute("aria-expanded", String(open))
}

// A reader deep in a Session who goes up to Browse Sessions (the button is above the title and not sticky) comes back to the place they were reading: the same entry at the same
// distance from the top of the window, with focus on the control they had (DS-004 "Refresh Sessions": preserve the reading pane, position and return context), also after a
// Refresh Sessions that made the list longer. The place is the one they were at before they went up. Going to the button by Home or by Shift+Tab, which walks back up through the
// controls and their focus, is travelling and does not move it; so is the button taking focus (a jump to it). Travelling ends when the reader reads again: the wheel, touch, a pointer
// press, or any other key (Tab forward is reading, whatever the distance to the next control). A reader who scrolls up to the button with the wheel or scrollbar takes the place with them.
// Nothing moves the place while the list is open. It belongs to the Session shown when the list was opened and is dropped with it.
let calmY = 0, travelling = false, paneFocus = null, railTrip = null
function trackReading() {
  if (!travelling && el.rail.classList.contains("collapsed") && document.activeElement !== el.browse) calmY = window.scrollY
}
function startRailTrip() {
  if (!screen || views.session[0].hidden) return null
  const items = !el.planView.hidden ? planBoxes() : reading && !el.journalView.hidden && !el.timelinePane.hidden ? reading.items || [] : []
  const shift = window.scrollY - calmY   // nothing has changed the layout since the reader was at calmY, so an item's place there is its place now plus this
  const node = [...items, el.sessionHeading].find(item => item.getBoundingClientRect().bottom + shift > 0)
  return node ? { screen, pane: current.pane, node, offset: node.getBoundingClientRect().top + shift, focus: paneFocus } : null
}
function endRailTrip() {
  const trip = railTrip
  railTrip = null
  if (!trip || trip.screen !== screen || trip.pane !== current.pane || views.session[0].hidden || !trip.node.isConnected || trip.node.getClientRects().length === 0) return
  window.scrollTo(0, Math.max(0, window.scrollY + trip.node.getBoundingClientRect().top - trip.offset))
  calmY = window.scrollY
  travelling = false
  // The button the reader pressed keeps focus only while its whole focus indicator is on screen; one cut by the window's edge is no indicator, and the place has been put back exactly.
  if (ringed(el.browse)) return
  // Focus goes, without moving the place, to the control the reader had in the pane if they can see it, else the first entry (or the Plan's task) or the heading they can see.
  const had = trip.focus
  const items = !el.planView.hidden ? planBoxes() : reading && !el.journalView.hidden && !el.timelinePane.hidden ? reading.items || [] : []
  const nodes = [...(had && had.isConnected && views.session[0].contains(had) && had.getClientRects().length > 0 && inView(had) ? [had] : []), ...items, el.sessionHeading]
  const whole = nodes.find(node => node.getClientRects().length > 0 && ringed(node))
  if (whole) whole.focus({ preventScroll: true }); else focusVisible(nodes)
}

function setBusy(on) {
  busy = on
  el.list.setAttribute("aria-busy", String(on))
  for (const button of [el.prev, el.next, el.retryDown, el.restart]) button.setAttribute("aria-disabled", String(on))
}

// "accepts" is the caller's own check that an answer is the one its request asked for (the Session, scope and entry it named); a title is observed
// only from an answer that passes it, whether or not the reader has since left the view the request was for. Unavailable answers carry nothing to check.
async function post(path, body, accepts) {
  // Nothing is sent about a handle known to be superseded, whoever asks (a queued read, a Plan, a redisplay, a link): the one place that enforces it. The
  // callers say what the reader sees; one that does not still gets "failed", never a request.
  if (body && typeof body.handle === "string" && supersededHandles.has(body.handle)) return { status: 0, data: null, failure: "superseded" }
  // The request number is taken as the request is SENT (this function runs up to its first await before it returns), and never reused.
  const n = ++sentRequests
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, 15000)
  let result
  try {
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Loom-Catalog": "1" },
      body: JSON.stringify(body), signal: controller.signal,
      credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    })
    const data = await response.json().catch(() => null)
    result = { status: response.status, data, failure: "" }
  } catch (error) {
    result = { status: 0, data: null, failure: timedOut ? "timeout" : "network" }
  } finally {
    clearTimeout(timer)
  }
  observe(n, path, body, result, accepts)
  return result
}

// What a completed request tells the page about Session titles, whoever is still waiting for it (ARS-022 P3). Only an answer the route's own closed
// wire accepts observes anything; a network failure, a non-200 status or a malformed answer is neutral, and so are the Plans routes, an unavailable
// catalog page and a Session's absence from a list. The unavailable answer about the Session a request names is an observation of "no title": that
// body cannot be told apart from "not admitted", and it must not leave the old name on screen.
function observe(n, path, body, result, accepts) {
  if (result.status !== 200) return
  const subject = body && typeof body.handle === "string" && HANDLE.test(body.handle) ? body.handle : ""
  const none = () => subject ? [{ handle: subject, title: null }] : []
  let seen = []
  if (path === "/catalog/sessions") {
    const page = readPage(result)
    if (page && !page.unavailable) seen = page.rows
  } else if (path === "/catalog/session/timeline") {
    const page = readJournal(result)
    // A "changed" or "interrupted" body is no answer about any Session and observes nothing. The names an answer gives are the viewed Session's, each
    // note's child and each reported recipient (and, for a witnessed answer, its family links), every one admitted by this very request.
    if (page) seen = page.notHere ? [] : page.unavailable ? none() : page.superseded || page.interrupted ? [] : !accepts || accepts(page) ? [page.session].concat(page.parent ? [page.parent] : [], page.children,
      page.occurrences.flatMap(occurrence => occurrence.type === "note" ? [occurrence.child] : occurrence.fact.dispatch && occurrence.fact.dispatch.recipient ? [occurrence.fact.dispatch.recipient] : [])) : []
  } else if (path === "/catalog/session/entry") {
    const answer = readEntry(result)
    // The unavailable body is the subject-unavailable reply: a "no title" observation for the Session asked about. The changed body names nobody and observes nothing.
    if (answer) seen = answer.unavailable ? none() : answer.changed ? [] : !accepts || accepts(answer) ? [answer.session] : []
  } else if (path === "/catalog/session/statistics") {
    const answer = readStatistics(result, subject)
    if (answer) seen = answer.unavailable ? none() : answer.changed ? [] : [answer.session]
  }
  for (const identity of seen) applyTitle(n, identity.handle, identity.title)
}

// Each reader below is pure, so the one that decides what a route says is run once per answer: observe and the caller see the same reading.
const once = read => {
  const done = new WeakMap()
  return (result, ...more) => { if (!done.has(result)) done.set(result, read(result, ...more)); return done.get(result) }
}
const readPage = once(parsePage)
const readJournal = once(parseJournal)
const readEntry = once(parseEntry)
const readStatistics = once(parseStatistics)
// What makes an answer the one its request asked for. The journal answer must name the Session asked about (and, for a later page, be of the scope
// the pages before it were); the entry answer must name that Session and be the entry the list showed, by kind, agent and recorded time.
const journalFor = (handle, scope) => page => page.session.handle === handle && (scope === undefined || page.scope === scope)
// A link to this very Session is written without a Session (ARS-025 section 4.4 rule 1); one that names the Session asked about is not the closed wire. This is part
// of the one acceptance test, so such an answer observes no title either, whoever is still waiting for it.
const entryFor = (handle, fact) => answer => answer.session.handle === handle && !!fact && answer.entry.kind === fact.kind && answer.entry.agent === fact.agent && answer.entry.at === fact.at &&
  !(answer.entry.question && answer.entry.question.session === handle)

const noAnswer = result => (result.failure === "timeout" ? "Loom didn't answer in time. " : "Loom's local site couldn't be reached. ") + reopen

function parsePage(result) {
  const data = result.data
  if (result.status !== 200 || !data || typeof data !== "object") return null
  if (data.status === "unavailable") return keysAre(data, ["status"]) ? { unavailable: true } : null
  // ARS-025 section 2: exactly these keys, in this order. "empty" is true only for a confirmed empty first read: no row at all and nothing to
  // continue, which the owner decides; an answer that says otherwise is not the closed wire.
  if (!inOrder(data, ["status", "rows", "continuation", "coverage", "empty"]) || data.status !== "ok" || !Array.isArray(data.rows) || data.rows.length > MAX_ROWS) return null
  if (!COVERAGE.includes(data.coverage) || typeof data.empty !== "boolean") return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && CONT.test(data.continuation))) return null
  if (data.empty && (data.rows.length !== 0 || data.continuation !== null || data.coverage !== "end-reached")) return null
  const rows = [], seen = new Map(), paths = new Map()
  for (const row of data.rows) {
    // ARS-025 section 2 (ARD-022 milestone 1): a rail row is exactly handle, title and group, in that order; its handle and title pass the identity check.
    if (!inOrder(row, ["handle", "title", "group"]) || !isIdentity({ handle: row.handle, title: row.title })) return null
    const group = readGroup(row.group)
    if (!group) return null
    // A token keeps one path for as long as the owner lives, so a token that arrives with a different path from the one this answer or this visit already holds for it
    // contradicts itself. Two tokens may carry the same path (one directory under two projects): they stay two groups.
    if (group.kind === "directory") {
      const held = paths.has(group.token) ? paths.get(group.token) : groupPaths.get(group.token)
      if (held !== undefined && held !== group.path) return null
      paths.set(group.token, group.path)
    }
    // A handle already shown is the same Session lifetime and is not shown twice, only when it names the same group as its first row: otherwise the answer
    // contradicts itself. Two Sessions that merely look alike have two handles.
    if (seen.has(row.handle)) { if (sameGroup(seen.get(row.handle), group)) continue; return null }
    seen.set(row.handle, group)
    rows.push({ handle: row.handle, title: row.title, group })
  }
  // Only a whole accepted answer teaches the visit a token's path.
  for (const [token, path] of paths) groupPaths.set(token, path)
  return { rows, continuation: data.continuation, coverage: data.coverage, empty: data.empty }
}

// A rail row's working-directory group (ARS-025 section 2): exactly {"kind":"unknown"} or {"kind":"directory","token":<64 lowercase hexadecimal>,"path":<non-empty text>}.
// The token is the owner's opaque, per-lifetime digest and the only identity of the group: the page compares it and keeps it in memory for this visit, and never shows,
// stores or sends it. The path is the group's directory exactly as the owner sent it, for the group's own display only; nothing is matched by it.
function readGroup(value) {
  if (inOrder(value, ["kind"]) && value.kind === "unknown") return { kind: "unknown" }
  if (inOrder(value, ["kind", "token", "path"]) && value.kind === "directory" && typeof value.token === "string" && HANDLE.test(value.token) && typeof value.path === "string" && value.path.length > 0) return { kind: "directory", token: value.token, path: value.path }
  return null
}
const sameGroup = (a, b) => a.kind === b.kind && a.token === b.token && a.path === b.path

// The body of a Session the serving instance can list but cannot verify the Loom records of (ARS-025 section 2, ARD-022 decision 5): exactly these two keys and values, and
// no Session, no title and nothing else. It is an unavailable history of its own kind: it needs no status request, offers no Retry, and names no title, so it observes none.
const historyNotHere = data => inOrder(data, ["status", "reason"]) && data.reason === "not-verified-here" ? { unavailable: true, notHere: true } : null

// A Session as the owner names it (ARS-022 section 1): its handle and its exact title or null, and nothing else. The Plans routes name it by handle alone.
const isIdentity = value => keysAre(value, ["handle", "title"]) && typeof value.handle === "string" && HANDLE.test(value.handle) && (value.title === null || titleOk(value.title))
const isHandleOnly = value => keysAre(value, ["handle"]) && typeof value.handle === "string" && HANDLE.test(value.handle)

const isObject = value => !!value && typeof value === "object" && !Array.isArray(value)
const keysOf = value => Object.keys(value).sort().join()
const textOf = (value, max) => typeof value === "string" && value.length <= max
const listOf = (value, max, each) => Array.isArray(value) && value.length <= max && value.every(each)
const unavailableAnswer = data => data.status === "unavailable" && keysOf(data) === "status"
const keysAre = (value, names) => isObject(value) && keysOf(value) === names.slice().sort().join()
// The keys of the new ARS-025 bodies are checked in the order the contract lists them as well as by name.
const inOrder = (value, names) => isObject(value) && Object.keys(value).join() === names.join()
const codePoints = value => { let count = 0; for (const point of value) count++; return count }
const isTime = value => typeof value === "string" && WHEN.test(value) && !Number.isNaN(Date.parse(value))

// One fact of the journal answer, key by key (ADR-007 "Journal route"), or null for anything else. A fact of a retained
// journal carries its entry handle and the keys of its kind and no other; a fact of this instance's own record
// (the fallback) is exactly kind, recorded time and agent. Authored text is only an excerpt of at most 200 code points.
function readFact(fact, scope) {
  if (!isObject(fact) || typeof fact.kind !== "string" || !KINDS.has(fact.kind) || typeof fact.agent !== "string" || !AGENT.test(fact.agent) || !isTime(fact.recorded_at)) return null
  const read = { kind: fact.kind, agent: fact.agent, at: fact.recorded_at }
  // A witnessed fact (ARS-025 4.2): exactly kind, recorded time, agent and the owner's attribution of the row, in that order.
  if (scope === "this-instance") return inOrder(fact, ["kind", "recorded_at", "agent", "attribution"]) && (fact.attribution === null || ATTRIBUTIONS.includes(fact.attribution)) ? { ...read, attribution: fact.attribution } : null
  const own = FACT_FIELDS.get(fact.kind)
  if (!keysAre(fact, ["agent", "kind", "recorded_at", "entry"].concat(own)) || typeof fact.entry !== "string" || !ENTRY.test(fact.entry)) return null
  read.entry = fact.entry
  for (const key of own) {
    const value = fact[key]
    if (key === "tool" || key === "skill") { if (!textOf(value, MAX_TEXT)) return null }
    else if (key === "status") { if (value !== "completed" && value !== "error") return null }
    else if (key === "lens") { if (!LENSES.has(value)) return null }
    else if (key === "verdict") { if (!VERDICTS.includes(value)) return null }
    else if (key === "truncated") { if (typeof value !== "boolean") return null }
    else if (key === "dispatch") {
      // ARS-023 B10: null, except on an exact "subagent" start, which carries the host status of its finish (null: unknown) and the child the
      // finish reported (null: none established, or no child navigation). The reported child is a Session identity the owner admitted in this answer.
      const dispatch = fact.kind === "tool-started" && fact.tool === "subagent"
      if (value === null ? dispatch : !(dispatch && inOrder(value, ["outcome", "reported_recipient"]) && (value.reported_recipient === null || isIdentity(value.reported_recipient))
        && (value.outcome === null || value.outcome === "completed" || value.outcome === "error"))) return null
      read[key] = value === null ? null : { outcome: value.outcome, recipient: value.reported_recipient === null ? null : { handle: value.reported_recipient.handle, title: value.reported_recipient.title } }
      continue
    }
    else if (key === "excerpt") {
      // Only an answer's excerpt can be absent: a selected choice is shown with its question, never in the list.
      if (!(value === null ? fact.kind === "answer" && fact.truncated === false : textOf(value, EXCERPT * 2) && codePoints(value) <= EXCERPT)) return null
    }
    read[key] = value
  }
  return read
}

// The timeline answer: ARS-025 section 3 for a retained journal, with the other bodies of section 4, or today's witnessed (this-instance) answer
// (ADR-005 section B), which this page still reads exactly as it did and which ARS-025 leaves to a corrected contract. Null for anything else.
// "status" bodies carry no other key. A retained answer is one merged sequence of facts and family notes; there is no parent or child list.
function parseJournal(result) {
  const data = result.data
  if (result.status !== 200 || !isObject(data)) return null
  if (data.status === "history-unavailable") return historyNotHere(data)
  if (data.status !== undefined) {
    if (!keysAre(data, ["status"])) return null
    return data.status === "unavailable" ? { unavailable: true } : data.status === "changed" ? { superseded: true } : data.status === "interrupted" ? { interrupted: true } : null
  }
  if (data.scope === "this-instance") return parseWitnessed(data)
  if (!inOrder(data, ["session", "scope", "tracking", "family", "occurrences", "continuation"]) || data.scope !== "retained" || !isIdentity(data.session)) return null
  if (typeof data.tracking !== "boolean" || (data.family !== "links" && data.family !== "unavailable")) return null
  if (!Array.isArray(data.occurrences) || data.occurrences.length > MAX_FACTS) return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && CONT.test(data.continuation))) return null
  const occurrences = []
  for (const raw of data.occurrences) {
    const occurrence = readOccurrence(raw, data)
    if (!occurrence) return null
    occurrences.push(occurrence)
  }
  if (!orderedOccurrences(occurrences) || !distinctOccurrences(occurrences, data.session.handle)) return null
  return { session: data.session, scope: "retained", tracking: data.tracking, family: data.family, occurrences, parent: null, children: [], continuation: data.continuation }
}

// One occurrence of a retained timeline (ARS-025 section 3), key by key. "dated" says whether it sits in the comparable sequence or in the final
// "Time unknown" group; "tied" that another occurrence shares its time. Without tracking no attribution is sent; with it every fact has one.
// Without family navigation (family "unavailable") there is no note and no reported recipient.
function readOccurrence(raw, page) {
  if (!isObject(raw) || typeof raw.dated !== "boolean" || typeof raw.tied !== "boolean") return null
  const attributions = raw.occurrence === "fact" ? (page.tracking ? ATTRIBUTIONS : [null]) : (page.tracking ? ["provisional", null] : [null])
  if (!attributions.includes(raw.attribution)) return null
  if (raw.occurrence === "fact") {
    const toolPhase = raw.fact && (raw.fact.kind === "tool-started" || raw.fact.kind === "tool-finished")
    const requestedSubagent = toolPhase && raw.fact.tool === "subagent"
    const expected = toolPhase
      ? ["occurrence", "dated", "tied", "attribution", "fact", "paired_entry", "recorded_skill",
        ...(requestedSubagent ? ["requested_subagent"] : [])]
      : ["occurrence", "dated", "tied", "attribution", "fact"]
    if (!inOrder(raw, expected)) return null
    const fact = readFact(raw.fact, "retained")
    if (!fact || (page.family === "unavailable" && fact.dispatch && fact.dispatch.recipient)) return null
    if (toolPhase && (raw.paired_entry !== null && (typeof raw.paired_entry !== "string" || !ENTRY.test(raw.paired_entry)))) return null
    if (toolPhase && (raw.recorded_skill !== null && (typeof raw.recorded_skill !== "string" || raw.recorded_skill.length < 1 || raw.recorded_skill.length > 200))) return null
    if (toolPhase && raw.recorded_skill !== null &&
        (fact.tool !== "skill" || (fact.kind === "tool-finished" && fact.status !== "completed"))) return null
    if (requestedSubagent && (raw.requested_subagent !== null &&
        (typeof raw.requested_subagent !== "string" || !AGENT.test(raw.requested_subagent)))) return null
    return { type: "fact", dated: raw.dated, tied: raw.tied, attribution: raw.attribution, at: raw.dated ? fact.at : null, fact,
      ...(toolPhase ? { pairedEntry: raw.paired_entry, recordedSkill: raw.recorded_skill } : {}),
      ...(requestedSubagent ? { requestedSubagent: raw.requested_subagent } : {}) }
  }
  if (raw.occurrence !== "note" || page.family === "unavailable" || !inOrder(raw, ["occurrence", "dated", "tied", "attribution", "created_at", "child"])) return null
  if (raw.dated ? !isTime(raw.created_at) : raw.created_at !== null) return null
  if (!isIdentity(raw.child)) return null
  return { type: "note", dated: raw.dated, tied: raw.tied, attribution: raw.attribution, at: raw.created_at, child: { handle: raw.child.handle, title: raw.child.title } }
}

// Comparable times newest first (ARS-025 section 3), then the undated group; occurrences that share a time say so (and are never split but by a group longer than a page).
function orderedOccurrences(list) {
  for (let i = 0; i < list.length; i++) {
    const at = list[i], before = list[i - 1]
    if (!before) continue
    if (!at.dated && before.dated === false) continue
    if (at.dated && !before.dated) return false
    if (at.dated && (before.at < at.at || (before.at === at.at && !(before.tied && at.tied)))) return false
  }
  return true
}

// One answer names a fact row once, a child's note once, and never the same child as both a note and a reported recipient (a note is suppressed only
// for a usable link to that child), and never the Session itself.
function distinctOccurrences(list, own) {
  const entries = new Set(), noted = new Set(), reported = new Set()
  for (const occurrence of list) {
    const child = occurrence.type === "note" ? occurrence.child : occurrence.fact.dispatch && occurrence.fact.dispatch.recipient
    if (child && child.handle === own) return false
    if (occurrence.type === "note") { if (noted.has(child.handle) || reported.has(child.handle)) return false; noted.add(child.handle) }
    else {
      const entry = occurrence.fact.entry
      if (entries.has(entry)) return false
      entries.add(entry)
      if (child) { if (noted.has(child.handle)) return false; reported.add(child.handle) }
    }
  }
  return true
}

// The witnessed (O3) answer, ARS-025 section 4.2: this instance's own record of the Session, which says nothing of its title (every identity in it is
// null-titled) and carries no family key, note or reported recipient. Its parent and children are today's witness family links, sent only for a request
// without a continuation. With tracking every row says whether it is a best-effort match or provisional; without it none does.
function parseWitnessed(data) {
  if (!inOrder(data, ["session", "scope", "tracking", "parent", "children", "facts", "continuation"]) || typeof data.tracking !== "boolean") return null
  const unnamed = value => isIdentity(value) && value.title === null
  if (!unnamed(data.session) || !(data.parent === null || unnamed(data.parent))) return null
  if (!Array.isArray(data.children) || data.children.length > MAX_CHILDREN || !data.children.every(unnamed)) return null
  if (!Array.isArray(data.facts) || data.facts.length > MAX_FACTS) return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && CONT.test(data.continuation))) return null
  const occurrences = []
  for (const raw of data.facts) {
    const fact = readFact(raw, "this-instance")
    if (!fact || (fact.attribution === null) === data.tracking) return null
    // Newest recorded time first (ARS-025 section 4.2): a list whose times go up would split dates and contradict the tie notes.
    if (occurrences.length && occurrences[occurrences.length - 1].at < fact.at) return null
    occurrences.push({ type: "fact", dated: true, tied: false, attribution: fact.attribution, at: fact.at, fact })
  }
  return { session: data.session, scope: "this-instance", tracking: data.tracking, family: "links", occurrences, parent: data.parent, children: data.children, continuation: data.continuation }
}

// A link of an entry (ADR-007 "Entry route"): the sealed handle of its target, which Session handle (null: this one), the
// kind it must be and when Loom recorded it. Nothing else.
function readLink(value, kinds, same) {
  if (!keysAre(value, ["session", "entry", "kind", "recorded_at"])) return null
  if (!(value.session === null || (!same && typeof value.session === "string" && HANDLE.test(value.session)))) return null
  if (typeof value.entry !== "string" || !ENTRY.test(value.entry) || !kinds.includes(value.kind) || !isTime(value.recorded_at)) return null
  return { session: value.session, entry: value.entry, kind: value.kind, at: value.recorded_at }
}
const readLinks = (value, kinds, same) => {
  if (!Array.isArray(value) || value.length > 100) return null
  const links = value.map(item => readLink(item, kinds, same))
  return links.every(Boolean) ? links : null
}
const readStrings = value => listOf(value, MAX_LIST, item => textOf(item, MAX_TEXT)) ? value : null

// The detail of one entry: Loom's record of the step with the keys of its kind (ADR-007 tables), or null for anything else.
function readDetail(raw) {
  if (!isObject(raw) || typeof raw.kind !== "string" || !ENTRY_FIELDS.has(raw.kind)) return null
  const kind = raw.kind, own = ENTRY_FIELDS.get(kind)
  // ARS-025 section 4.4: the entry body is kind, recorded_at, agent, work, then attribution, then the keys of its kind. The attribution is the entry's own
  // class (matched: best effort; unestablished: provisional) or null when the owner does not track; any other value, or a missing one, is not the closed wire.
  if (!keysAre(raw, ["kind", "recorded_at", "agent", "work", "attribution"].concat(own)) || Object.keys(raw).slice(0, 5).join() !== "kind,recorded_at,agent,work,attribution" ||
      !(raw.attribution === null || ATTRIBUTIONS.includes(raw.attribution)) || !isTime(raw.recorded_at) || typeof raw.agent !== "string" || !AGENT.test(raw.agent)) return null
  const detail = { kind, at: raw.recorded_at, agent: raw.agent, work: null, attribution: raw.attribution }
  if (raw.work !== null) {
    const work = raw.work
    if (!keysAre(work, ["action", "task", "task_title", "revision"]) || !textOf(work.action, 4000) || !(work.task === null || (typeof work.task === "string" && NODE_ID.test(work.task))) ||
        !(work.task_title === null || textOf(work.task_title, 500)) || !(work.revision === null || (Number.isInteger(work.revision) && work.revision >= 1 && work.revision <= 1000000000))) return null
    detail.work = { action: work.action, task: work.task, title: work.task_title, revision: work.revision }
  }
  for (const key of own) {
    const value = raw[key]
    if (key === "text") { if (!(textOf(value, MAX_TEXT) || (kind === "answer" && value === null))) return null; detail.text = value }
    else if (key === "references" || key === "attachments") { const list = readStrings(value); if (!list) return null; detail[key] = list }
    else if (key === "links") { const list = readLinks(value, OBSERVATIONS, true); if (!list) return null; detail.links = list }
    else if (key === "verdict") { if (!VERDICTS.includes(value)) return null; detail.verdict = value }
    else if (key === "context") { if (!(value === null || textOf(value, MAX_TEXT))) return null; detail.context = value }
    else if (key === "reason") { if (!(value === null || textOf(value, MAX_TEXT))) return null; detail.reason = value }
    else if (key === "blocking" || key === "capture_gap" || key === "matched") { if (typeof value !== "boolean") return null; detail[key] = value }
    else if (key === "choices") {
      if (!listOf(value, 100, item => keysAre(item, ["id", "label"]) && typeof item.id === "string" && CHOICE_ID.test(item.id) && textOf(item.label, MAX_TEXT))) return null
      detail.choices = value.map(item => ({ id: item.id, label: item.label }))
    } else if (key === "recipient") {
      if (!keysAre(value, ["kind", "agent"]) || !RECIPIENTS.includes(value.kind)) return null
      // Only a configured agent, role or manual recipient is named; a dispatcher, user or Session is never given a name.
      if (!(["agent", "role", "manual"].includes(value.kind) ? typeof value.agent === "string" && AGENT.test(value.agent) : value.agent === null)) return null
      detail.recipient = { kind: value.kind, agent: value.agent }
    } else if (key === "question") {
      if (value !== null) { const link = readLink(value, ["question"], false); if (!link) return null; detail.question = link } else detail.question = null
    } else if (key === "start" || key === "finish") {
      if (value !== null) { const link = readLink(value, [key === "start" ? "tool-started" : "tool-finished"], true); if (!link) return null; detail[key] = link } else detail[key] = null
    } else if (key === "tool" || key === "skill") { if (!textOf(value, MAX_TEXT)) return null; detail[key] = value }
    else if (key === "status") { if (value !== "completed" && value !== "error") return null; detail.status = value }
    else if (key === "lens") { if (!LENSES.has(value)) return null; detail.lens = value }
    else if (key === "content_check") { if (!CONTENT_CHECKS.has(value)) return null; detail.content_check = value }
    else if (key === "unmatched") { if (!(value === null || UNMATCHED.has(value))) return null; detail.unmatched = value }
  }
  // What Loom concluded when it recorded a finish: matched has no reason, unmatched has exactly one.
  if (kind === "tool-finished" && (detail.matched ? detail.unmatched !== null : detail.unmatched === null || detail.start !== null)) return null
  return detail
}

// The exact entry answer (ARS-025 section 4.4): the Session it was asked of and the entry, the one unavailable answer, or the one changed answer, which
// is the Timeline's own body and names no Session (the handle is a superseded lifetime). No other status is the closed wire.
function parseEntry(result) {
  const data = result.data
  if (result.status !== 200 || !isObject(data)) return null
  if (data.status !== undefined) return unavailableAnswer(data) ? { unavailable: true } : inOrder(data, ["status"]) && data.status === "changed" ? { changed: true } : null
  if (keysOf(data) !== "entry,session" || !isIdentity(data.session)) return null
  const entry = readDetail(data.entry)
  return entry ? { session: data.session, entry } : null
}

// The exact Actions answer of ARS-025 section 11.2, or null for anything else: every object has exactly the keys the wire lists, in that order. Order of the
// Actions is the owner's: oldest-created Action first. "tracking" is the owner's one decision per instance: without it every tie's attribution is null, and with
// it every tie is "best-effort" or "provisional" (an excluded tie is never sent, so there is no third value and no way to tell that one was dropped).
function readActions(result) {
  const data = result.data
  if (result.status !== 200 || !isObject(data)) return null
  if (data.status === "history-unavailable") return historyNotHere(data)
  if (data.status !== undefined) return unavailableAnswer(data) ? { unavailable: true } : null
  if (!inOrder(data, ["session", "tracking", "actions", "continuation"]) || !isHandleOnly(data.session) || typeof data.tracking !== "boolean") return null
  if (data.continuation !== null && !(typeof data.continuation === "string" && HANDLE.test(data.continuation))) return null
  if (!Array.isArray(data.actions) || data.actions.length > MAX_ACTIONS) return null
  const actions = [], seen = new Set(), order = [...TIES.keys()]
  for (const item of data.actions) {
    if (!inOrder(item, ["handle", "title", "goal", "state", "ties", "plan"])) return null
    if (typeof item.handle !== "string" || !HANDLE.test(item.handle) || seen.has(item.handle)) return null
    if (!textOf(item.title, 4000) || !textOf(item.goal, 100000) || !STATES.includes(item.state)) return null
    // Which ties apply, in the owner's fixed order; an Action is only listed because at least one does. Each tie names its own attribution.
    if (!Array.isArray(item.ties) || item.ties.length < 1 || item.ties.length > TIES.size) return null
    const ties = []
    for (const tie of item.ties) {
      if (!inOrder(tie, ["tie", "attribution"]) || !order.includes(tie.tie) || (ties.length > 0 && order.indexOf(tie.tie) <= order.indexOf(ties[ties.length - 1].tie))) return null
      if (data.tracking ? !ATTRIBUTIONS.includes(tie.attribution) : tie.attribution !== null) return null
      ties.push({ tie: tie.tie, attribution: tie.attribution })
    }
    const plan = item.plan
    if (!isObject(plan)) return null
    if (plan.state === "saved") {
      if (!inOrder(plan, ["state", "revision"]) || !Number.isInteger(plan.revision) || plan.revision < 1 || plan.revision > 1000000000) return null
    } else if ((plan.state !== "none" && plan.state !== "unavailable") || !inOrder(plan, ["state"])) return null
    seen.add(item.handle)
    // The Action's own attribution is the best of its ties (ARS-025 section 11.2), which a Plan answer for it must say again.
    const attribution = !data.tracking ? null : ties.some(tie => tie.attribution === "best-effort") ? "best-effort" : "provisional"
    actions.push({ handle: item.handle, title: item.title, goal: item.goal, state: item.state, ties, attribution,
      plan: plan.state === "saved" ? { state: "saved", revision: plan.revision } : { state: plan.state } })
  }
  return { session: data.session, tracking: data.tracking, actions, continuation: data.continuation }
}

function readProgress(value) {
  if (!isObject(value) || !PROGRESS.has(value.state) || !Object.keys(value).every(key => ["state", "reason", "last_report"].includes(key))) return null
  if (value.reason !== undefined && !REASONS.has(value.reason)) return null
  const progress = { state: value.state, reason: value.reason }
  const report = value.last_report
  if (report !== undefined) {
    if (!isObject(report) || !Object.keys(report).every(key => ["kind", "revision", "agent", "recorded_at", "entry"].includes(key))) return null
    if ((report.kind !== "completion" && report.kind !== "reopen") || typeof report.agent !== "string" || !AGENT.test(report.agent)) return null
    if (report.revision !== undefined && !(Number.isInteger(report.revision) && report.revision >= 1 && report.revision <= 1000000000)) return null
    if (report.recorded_at !== undefined && !(typeof report.recorded_at === "string" && WHEN.test(report.recorded_at) && !Number.isNaN(Date.parse(report.recorded_at)))) return null
    // The report's own journal entry (ADR-007 section 4), present only when the owner could establish it: the reporting
    // Session's handle and the entry's sealed handle, nothing else.
    if (report.entry !== undefined && !(inOrder(report.entry, ["session", "entry"]) && typeof report.entry.session === "string" && HANDLE.test(report.entry.session) &&
        typeof report.entry.entry === "string" && ENTRY.test(report.entry.entry))) return null
    progress.report = { kind: report.kind, revision: report.revision, agent: report.agent, at: report.recorded_at,
      entry: report.entry === undefined ? undefined : { session: report.entry.session, entry: report.entry.entry } }
  }
  return progress
}

// One task of a saved Plan, key by key. Optional keys appear only when saved and are never replaced.
function readNode(raw, shown) {
  const keys = ["id", "kind", "title", "parent", "depends_on", "outcome", "context", "criteria", "agent", "roles", "skills", "progress"]
  if (!isObject(raw) || !Object.keys(raw).every(key => keys.includes(key))) return null
  if (typeof raw.id !== "string" || !NODE_ID.test(raw.id) || !NODE_KINDS.has(raw.kind) || typeof raw.title !== "string" || raw.title.length < 1 || raw.title.length > 500) return null
  if (raw.parent !== undefined && !(typeof raw.parent === "string" && NODE_ID.test(raw.parent))) return null
  for (const key of ["outcome", "context", "agent"]) if (raw[key] !== undefined && !textOf(raw[key], 8000)) return null
  const each = item => textOf(item, 2000)
  for (const key of ["criteria", "roles", "skills"]) if (raw[key] !== undefined && !listOf(raw[key], 50, each)) return null
  if (raw.depends_on !== undefined && !listOf(raw.depends_on, 50, item => typeof item === "string" && NODE_ID.test(item))) return null
  const node = { id: raw.id, kind: raw.kind, title: raw.title }
  for (const key of ["parent", "depends_on", "outcome", "context", "criteria", "agent", "roles", "skills"]) if (raw[key] !== undefined) node[key] = raw[key]
  if (raw.progress !== undefined) {
    if (!shown) return null
    node.progress = readProgress(raw.progress)
    if (!node.progress) return null
  }
  return node
}

// The exact Plan answer of ARS-025 section 11.2 for one Action, or null for anything else: the wrapper's keys in the order the wire lists them, around ADR-006's Plan
// body. The Action's attribution qualifies the Plan's association with this Session (null exactly when "tracking" is false), never the Plan's text or progress.
function readPlan(result) {
  const data = result.data
  if (result.status !== 200 || !isObject(data)) return null
  if (data.status !== undefined) return unavailableAnswer(data) ? { unavailable: true } : null
  if (!inOrder(data, ["session", "tracking", "action", "plan"]) || !isHandleOnly(data.session) || typeof data.tracking !== "boolean") return null
  const action = data.action
  if (!inOrder(action, ["handle", "title", "attribution"]) || typeof action.handle !== "string" || !HANDLE.test(action.handle) || !textOf(action.title, 4000)) return null
  if (data.tracking ? !ATTRIBUTIONS.includes(action.attribution) : action.attribution !== null) return null
  const plan = data.plan
  if (!isObject(plan)) return null
  const answer = { session: data.session, tracking: data.tracking, action: { handle: action.handle, title: action.title, attribution: action.attribution } }
  if (plan.state === "none" || plan.state === "unavailable") return keysOf(plan) === "state" ? { ...answer, state: plan.state } : null
  const wanted = plan.saved_by === undefined ? "nodes,progress,revision,state" : "nodes,progress,revision,saved_by,state"
  if (plan.state !== "saved" || keysOf(plan) !== wanted || !Number.isInteger(plan.revision) || plan.revision < 1 || plan.revision > 1000000000) return null
  if (plan.saved_by !== undefined && !(typeof plan.saved_by === "string" && AGENT.test(plan.saved_by))) return null
  if ((plan.progress !== "shown" && plan.progress !== "withheld") || !Array.isArray(plan.nodes) || plan.nodes.length > MAX_NODES) return null
  const nodes = [], ids = new Set()
  for (const raw of plan.nodes) {
    const node = readNode(raw, plan.progress === "shown")
    if (!node || ids.has(node.id)) return null
    ids.add(node.id)
    nodes.push(node)
  }
  // A task's link to its reporter's entry is a Session association, so the owner gives one only while it tracks (ARS-025 section 11.3): under "tracking": false
  // a body that carries one is not an answer of this contract, and nothing of it is shown.
  if (!data.tracking && nodes.some(node => node.progress && node.progress.report && node.progress.report.entry)) return null
  // The saved structure is complete or it is not shown: every parent and dependency is a task of this revision and a
  // parent is always of a higher level (phase, wave, task, subtask), as the Plan tool saves it. That also makes every
  // task reachable from a top-level one, so nothing is dropped from the reading order and nesting stays four deep.
  const level = new Map([...NODE_KINDS.keys()].map((kind, index) => [kind, index]))
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    const parent = node.parent === undefined ? undefined : byId.get(node.parent)
    if ((node.parent !== undefined && (!parent || level.get(parent.kind) >= level.get(node.kind))) || (node.depends_on || []).some(id => !ids.has(id))) return null
  }
  return { ...answer, state: "saved", revision: plan.revision, savedBy: plan.saved_by, progress: plan.progress, nodes }
}

// The dashboard's compatibility status (ARS-026 sections 3 and 4.1): why the catalog is unavailable, in words, and whether Retry can help. Only the closed
// status object is accepted, in its key order; anything else is no answer (null). No value of it is ever interpreted: each is inserted as text by the caller.
const STATUS_KEYS = ["state", "reason", "element", "found", "consecutive_failures", "host"]
const NO_HISTORY = "History isn't available for this Session right now"
// ARS-026 section 4.1 (2842980): the heading of every view that shows an access reason, or one of the two texts for a failed status request.
const DASHBOARD_UNAVAILABLE = "Dashboard unavailable"
const STATUS_NETWORK = "Loom isn't answering. Retry."
const STATUS_UNEXPECTED = "Loom couldn't say why this isn't available right now. Retry."
const STRUCTURAL = ["schema", "migration-table", "workspace-table", "placement-column", "row-shape", "journal-mode"]
const LABEL = /^[0-9A-Za-z.+_-]{1,64}$/
function explainStatus(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).join() !== STATUS_KEYS.join()) return null
  const host = data.host
  if (!host || typeof host !== "object" || Array.isArray(host) || Object.keys(host).join() !== "version,channel") return null
  const text = value => value === null || typeof value === "string"
  if (!text(data.reason) || !text(data.element) || !text(data.found) || !text(host.version) || !text(host.channel)) return null
  if (!Number.isSafeInteger(data.consecutive_failures) || data.consecutive_failures < 0) return null
  // Section 3 sanitizes the version; a value that is not a label is treated as unreported, never shown.
  const version = typeof host.version === "string" && LABEL.test(host.version) ? host.version : null
  const v = version === null ? "this version" : version
  const reason = data.reason || "unknown", element = data.element || "unknown", found = data.found
  const said = (words, retry) => ({ text: words + " " + (version === null ? "OpenCode did not report its version" : "OpenCode " + version), retry })
  switch (data.state) {
    case "starting": return said("Loom is still checking this OpenCode instance. Retry in a moment.", true)
    case "available": return said("This OpenCode instance isn't providing its Session catalog right now. That does not mean there are no Sessions. Retry.", true)
    case "stopped": return said("This OpenCode instance is shutting down.", false)
    case "unsupported":
      if (reason === "platform") return said("The dashboard reads OpenCode's database only on Linux.", false)
      if (reason === "owner-placed") return said("This OpenCode instance is running inside a workspace. The dashboard serves only instances outside a workspace.", false)
      if (reason === "unsupported-launch") return said("The dashboard works when OpenCode is started with opencode --standalone. This OpenCode process was started another way, for example as a background service.", false)
      if (reason === "unsupported-config") return said("The dashboard reads only OpenCode's default database location, and " + element + " changes it here.", false)
      if (reason === "data-directory") return said("OpenCode's data directory is reached through a symbolic link, so Loom can't confirm which database file OpenCode uses.", false)
      if (reason === "database-not-held" || reason === "database-ambiguous" || reason === "proc-unreadable")
        return said("Loom couldn't confirm which database file OpenCode " + v + " is using (" + reason + "). The dashboard stays off for this OpenCode process. Restarting OpenCode may help if the database was moved or replaced.", false)
      if (reason === "sqlite-library" || reason === "loaded-code-unreadable")
        return said("This OpenCode process has loaded native code that Loom can't rule out as a second copy of SQLite (" + reason + "), so reading its database might not be safe. The dashboard stays off for this OpenCode process.", false)
      return said("The dashboard can't read OpenCode's database here (" + reason + "). The dashboard stays off for this OpenCode process.", false)
    case "latched":
      if (reason === "engine-version") return said("OpenCode " + v + " runs SQLite " + (found === null ? "of an unknown version" : found) + ". The dashboard needs SQLite 3.53.4 or later.", false)
      return said("The dashboard stopped reading OpenCode's database to keep it safe (" + reason + "). Restart OpenCode to try again.", false)
    case "degraded": {
      if (STRUCTURAL.includes(reason)) {
        // 7fdf0f6: "found" for schema does not say why the column failed, so the wording never claims it is missing.
        const what = reason === "schema" ? " isn't declared the way the dashboard reads it" + (found !== null ? "; its declared type is " + found : "")
          : reason === "workspace-table" ? " is missing" : reason === "placement-column" ? " is new" : ""
        return said("OpenCode " + v + "'s database isn't in the form the dashboard reads (" + element + what + "). The dashboard stays off for this OpenCode until Loom supports the change.", false)
      }
      const tries = data.consecutive_failures
      if (tries >= 3) return said("Loom hasn't been able to read OpenCode's database for the last " + tries + " tries (" + reason + "). Retry; if it keeps failing, restart OpenCode.", true)
      return said("Loom couldn't read OpenCode's database just now (" + reason + "). Retry.", true)
    }
    default: return null
  }
}

// A named problem state. The old rail is cleared: stale Sessions must not sit
// beside a message that says the view can't be trusted.
// "heading" replaces the view's own heading (ARS-026 section 4.1: "Dashboard unavailable" where the cause is the dashboard's access); without it the view
// shows its own.
function problem(name, text, retry, heading) {
  setBusy(false)
  // Only the catalog-unavailable view has a Retry, and a permanent reason (ARS-026 section 4.1, "Retry control: no") hides it.
  el.retryDown.hidden = name === "down" && retry === false
  model = { rows: [], continuation: null, coverage: "end-reached" }
  selected = ""
  // The Session on screen is no longer trusted either: nothing of it stays in the page.
  reading = null
  screen = null
  familyLinks = new Map()
  el.journal.replaceChildren()
  el.familyList.replaceChildren()
  el.relatedList.replaceChildren()
  el.team.replaceChildren()
  el.plans.replaceChildren()
  renderRows()
  el.prev.hidden = true
  el.next.hidden = true
  el.coverage.textContent = ""
  if (name === "down") el.downText.textContent = text
  else el.changedText.textContent = text
  const named = heading || views[name][2]
  views[name][1].textContent = named
  say(named + ". " + text)
  show(name, views[name][1])
}
// "access" is an ARS-026 section 4.1 message (accessProblem): the reason replaces the generic sentence, and the view keeps its Start again.
const changed = access => access ? problem("changed", access.text, undefined, DASHBOARD_UNAVAILABLE)
  : problem("changed", "Sessions can come and go while Loom runs, so this page can no longer be trusted. Start again to read the current list.")

// ARS-026 section 4.1 on every route that can answer the unavailable body: the status is asked once per such answer. Only a section 3 answer with state
// "available" resolves to null (the cause is this Session, and the route keeps its own view and wording). Any other state resolves to its section 4.1
// message; a failed status request to one of the two neutral texts, because the cause is unknown and must not be blamed on the Session.
async function statusProblem() {
  const status = await post("/dashboard/status", {})
  if (status.status === 0) return { text: STATUS_NETWORK, retry: true }
  const explained = status.status === 200 ? explainStatus(status.data) : null
  if (!explained) return { text: STATUS_UNEXPECTED, retry: true }
  return status.data.state === "available" ? { available: explained } : explained
}
// The Session routes and a rail continuation: null for "available", else the text that replaces the route's generic sentence.
async function accessProblem() {
  const problem = await statusProblem()
  return problem.available ? null : problem
}
// An answer read from the wire: an unavailable one is given its "access" (the message, or null) before any view uses it.
async function withAccess(answer) {
  if (answer && answer.unavailable && !answer.notHere) answer.access = await accessProblem()
  return answer
}
// The Timeline's own unavailable panel: its heading and sentence about this Session, or "Dashboard unavailable" and the access text in their place. A text
// whose section 4.1 row has a Retry control (both failed-status texts too) gets the panel's Retry, which reads the Timeline again (reload).
const NO_HISTORY_TEXT = "Loom can't show this Session's activity. That is not a statement that nothing was recorded, and nothing here changes it."
// DS-004 "First milestone": only for the finding that history cannot be verified here, and in place of history, never as an empty journal, with no Retry.
const NOT_HERE = "History unavailable here"
const NOT_HERE_TEXT = "The OpenCode instance serving this site can list this Session, but it can\u2019t verify which Loom records belong to it. Choose another Session."
function paintNoHistory(page) {
  const access = page.access
  el.noHistoryHeading.textContent = page.notHere ? NOT_HERE : access ? DASHBOARD_UNAVAILABLE : NO_HISTORY
  el.noHistoryText.textContent = page.notHere ? NOT_HERE_TEXT : access ? access.text : NO_HISTORY_TEXT
  el.noHistoryRetry.hidden = page.notHere || !(access && access.retry === true)
}
const noHistorySaid = page => page.notHere ? NOT_HERE + "." : page.access ? DASHBOARD_UNAVAILABLE + ". " + page.access.text : NO_HISTORY + "."

// Each link says where it is among the choices of its group, outside the title and as part of its accessible name, because titles repeat and can be
// missing. The position describes where to act; it is never a name, an identity or a rank (DS-004 "Choosing between links"). Only the selected
// rail link says "Current", in text and programmatically.
const cueOf = (group, row) => group + " · row " + row
let railCues = new Map()   // handle -> the cue element of its rail link, and the row it says

// One section per group, in order of first appearance in this response's rows, rows in wire order inside it (DS-004 "Root order and refresh": A1, B1, A2 gives A [A1, A2],
// B [B1]). Every unknown row of the response joins the one Unknown working directory section, at the place of the first of them. Nothing is merged across responses.
// Groups are told apart by token alone: two tokens with one path are two sections.
function sectionsOf(rows) {
  const found = new Map(), order = []
  for (const row of rows) {
    const key = row.group.kind === "directory" ? row.group.token : "unknown"
    if (!found.has(key)) { const section = { key, directory: row.group.kind === "directory", path: row.group.kind === "directory" ? row.group.path : null, rows: [] }; found.set(key, section); order.push(section) }
    found.get(key).rows.push(row)
  }
  return order
}

// ---- Directory labels (ARS-025 section 2 "Labels"; DS-004 "Directory disclosures") ----
// A directory group's heading is derived from its own path, and from the other paths of this response only to tell them apart. Nothing is matched by a label.
const UNKNOWN_LABEL = "Unknown working directory"
// Control characters and invisible format and direction controls are shown as visible escapes, never acted on: a directional override must not reorder what is around it.
// A path's own backslash is shown doubled, so that "\\u0007" (the path holds a backslash, "u", "0007") never reads as "\u0007" (the path holds the control character U+0007).
const invisible = code => code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0xad || code === 0x61c || code === 0x180e || (code >= 0x200b && code <= 0x200f)
  || (code >= 0x2028 && code <= 0x202e) || (code >= 0x2060 && code <= 0x206f) || code === 0xfeff || (code >= 0xfff9 && code <= 0xfffb)
const BACKSLASH = String.fromCharCode(92)
function visibly(text) {
  let out = ""
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    out += invisible(code) ? BACKSLASH + "u" + code.toString(16).toUpperCase().padStart(4, "0") : code === 92 ? BACKSLASH + BACKSLASH : text[at]
  }
  return out
}
// The separator is "/" and nothing else. q is the path without its trailing "/"s; a path of only "/"s is its own whole label, so a filesystem root stays intact. The suffix of k
// folders is the text of q after its k-th last "/", or all of q when it has fewer; it is always an exact substring of the path.
function folders(path) {
  const q = path.replace(/\/+$/, "")
  const slashes = []
  for (let at = q.indexOf("/"); at >= 0; at = q.indexOf("/", at + 1)) slashes.push(at)
  return { path, q, slashes }
}
const suffixOf = (item, k) => item.q === "" ? item.path : k > item.slashes.length ? item.q : item.q.slice(item.slashes[item.slashes.length - k] + 1)
// The labels of this response's directory groups, in order. A group whose whole path fits on one line shows it; the others show their last folder. Where two different paths would
// read alike (or one would read as the Unknown group), the shortened ones take just enough parent context to differ, and wrap rather than cut off the difference. Groups with
// the same path cannot differ and are not extended for each other. Exact UTF-16 comparison: no case folding, normalization or trimming.
function directoryLabels(entries) {
  const items = entries.map(entry => ({ ...folders(entry.path), k: entry.fits ? 0 : 1 }))
  const labelOf = item => item.k === 0 ? item.path : suffixOf(item, item.k)
  for (;;) {
    const classes = new Map()
    for (const item of items) { const label = labelOf(item); if (!classes.has(label)) classes.set(label, []); classes.get(label).push(item) }
    let extended = false
    for (const [label, members] of classes) {
      const alike = label === UNKNOWN_LABEL || members.some(member => member.path !== members[0].path)
      if (!alike) continue
      for (const member of members) if (member.k > 0 && labelOf({ ...member, k: member.k + 1 }) !== label) { member.k++; extended = true }
    }
    if (!extended) return items.map(labelOf)
  }
}

// Whether the whole path fits on one line in a group heading's text space: the heading's name holds it unwrapped and is measured, null when the heading has no
// layout (the rail is collapsed behind Browse Sessions) and nothing can be known.
function probe(sections) {
  for (const section of sections) { section.labelNode.textContent = visibly(section.path); section.name.classList.toggle("probe", true) }
  const fits = sections.map(section => section.name.clientWidth > 0 ? section.name.scrollWidth <= section.name.clientWidth : null)
  for (const section of sections) section.name.classList.toggle("probe", false)
  return fits
}
// Gives every directory group its heading, in place: a rail whose width changes keeps its groups, their open state, order and focus; only the text, and the heading
// button's description of the full path while the heading is shortened, change. Without layout the earlier headings stay, and a heading never shown has its whole path.
let railWidth = 0
function relabel() {
  const sections = railGroups.filter(section => section.directory)
  if (sections.length === 0) return
  const fits = probe(sections)
  if (fits.every(fit => fit === null)) {
    for (const section of sections) { section.labelNode.textContent = visibly(section.label === undefined ? section.path : section.label) }
    return
  }
  railWidth = el.list.clientWidth
  const labels = directoryLabels(sections.map((section, at) => ({ path: section.path, fits: fits[at] !== false })))
  sections.forEach((section, at) => {
    section.label = labels[at]
    section.shortened = labels[at] !== section.path
    section.labelNode.textContent = visibly(labels[at])
    if (section.shortened) section.button.setAttribute("aria-describedby", section.pathLine.id); else section.button.removeAttribute("aria-describedby")
    paintGroup(section)
  })
}
// The width of the rail is all that can change a heading: height changes of the list (what relabel itself causes) are not asked again.
function relabelOnWidth() { if (el.list.clientWidth !== railWidth) relabel() }

// A section's button says its name and, only while the group is closed and holds the Session being read, "Contains current Session" (visible text and so spoken). A
// shortened heading's full path is the button's description, never part of its name; it is also shown, once, as the group's one path line: beside the closed heading while
// the pointer or keyboard focus is on it (a preview that has no controls, timeout or Tab stop, which Escape dismisses until both have left), and below the open heading,
// instead of the preview, before the links. The token never reaches the page's text.
function paintGroup(section) {
  section.button.setAttribute("aria-expanded", String(section.open))
  section.list.hidden = !section.open
  const holds = !section.open && section.rows.some(row => row.handle === selected)
  section.cue.hidden = !holds
  section.cue.textContent = holds ? "Contains current Session" : ""
  // The name and the cue are two boxes; the space between them is in the text, so the one accessible name reads "<heading> Contains current Session".
  section.gap.textContent = holds ? " " : ""
  if (!section.directory) return
  const peek = !!section.shortened && !section.open && (section.hover || section.focused) && !section.dismissed
  section.pathLine.hidden = !(peek || (section.shortened && section.open))
  section.pathLine.className = peek ? "path peek" : "path"
  // What placePreview sets belongs to the preview alone: the open group's line, and a hidden one, are plain text that scrolls with the rail.
  if (!peek) { section.pathLine.style.maxHeight = ""; section.pathLine.style.overflowY = "" }
  section.peeking = peek
  if (peek) {
    placePreview(section)
    // A keyboard focus scrolls the heading into view after its focus event, so the place is checked again once that has happened.
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => placePreview(section))
  }
}
// The preview lies below its heading and stays inside what the reader can see of the rail (and of the window). Where the room below is too short it goes above the heading
// instead. Where neither side holds the whole path (a very short window or a very tall heading), it takes the larger side and scrolls inside itself; the whole path is then
// still the button's description and, on opening the group, the line under it. It is never over the heading it belongs to and never leaves the visible area.
function placePreview(section) {
  if (!section.peeking) return
  const line = section.pathLine
  line.classList.remove("up")
  line.style.maxHeight = ""
  line.style.overflowY = ""
  const box = $("rail").getBoundingClientRect()
  const floor = Math.min(box.bottom, window.innerHeight)
  const ceiling = Math.max(box.top, 0)
  const shown = line.getBoundingClientRect()
  if (shown.bottom <= floor + 0.5) return
  const button = section.button.getBoundingClientRect()
  const below = Math.max(0, floor - button.bottom)
  const above = Math.max(0, button.top - ceiling)
  const height = shown.bottom - shown.top
  if (above >= height) { line.classList.add("up"); return }
  if (above > below) line.classList.add("up")
  line.style.maxHeight = Math.floor(Math.max(above, below)) + "px"
  line.style.overflowY = "auto"
}
// Pointer and focus reach a group's preview; Escape dismisses it without moving focus or the pointer, and it stays dismissed until both have left.
function touch(section, change) {
  Object.assign(section, change)
  if (!section.hover && !section.focused) section.dismissed = false
  paintGroup(section)
}
function setGroup(section, open) {
  section.open = open
  if (section.directory) { if (open) groupOpen.set(section.key, true); else groupOpen.delete(section.key) }
  paintGroup(section)
}
// A return (DS-004 "Root order and refresh"): the group holding the invoking root opens, so its link can be focused.
function revealGroupOf(handle) {
  const section = railGroups.find(candidate => candidate.rows.some(row => row.handle === handle))
  if (section && !section.open) setGroup(section, true)
}

function renderRows() {
  links = new Map()
  railCues = new Map()
  railGroups = []
  el.list.replaceChildren()
  let number = 0
  for (const section of sectionsOf(model.rows)) {
    const index = railGroups.length + 1
    const head = make("h2", "group")
    const button = make("button", "group")
    button.setAttribute("type", "button")
    // The heading is its own path's text, kept apart in its own isolate from the cue beside it; the Unknown group is fixed words only.
    const name = make("span", "gname")
    const labelNode = make("bdi", "", section.directory ? section.path : UNKNOWN_LABEL)
    const gap = make("span", "")
    name.appendChild(labelNode)
    name.appendChild(gap)
    const cue = make("span", "cue")
    cue.hidden = true
    button.appendChild(name)
    button.appendChild(cue)
    head.appendChild(button)
    // The list's id, and the path line's, are the section's place among this response's sections, never anything of the group.
    const list = make("ul", "members")
    list.setAttribute("id", "rail-group-" + index)
    button.setAttribute("aria-controls", "rail-group-" + index)
    section.button = button
    section.name = name
    section.labelNode = labelNode
    section.gap = gap
    section.list = list
    section.cue = cue
    section.open = section.directory && groupOpen.get(section.key) === true
    if (section.directory) {
      // The group's one path line, hidden from reading because the button's description says the same, and shown only as the preview or the open group's line.
      const line = make("span", "path")
      line.setAttribute("id", "rail-path-" + index)
      line.setAttribute("aria-hidden", "true")
      // A preview that scrolls inside itself would otherwise be a keyboard stop in the middle of the rail, and its hiding would drop focus to the page.
      line.setAttribute("tabindex", "-1")
      line.hidden = true
      line.appendChild(make("bdi", "", visibly(section.path)))
      section.pathLine = line
      head.appendChild(line)
      section.hover = false
      section.focused = false
      section.dismissed = false
      head.addEventListener("mouseenter", () => touch(section, { hover: true }))
      head.addEventListener("mouseleave", () => touch(section, { hover: false }))
      button.addEventListener("focus", () => touch(section, { focused: true }))
      button.addEventListener("blur", () => touch(section, { focused: false }))
    }
    button.addEventListener("click", () => setGroup(section, !section.open))
    for (const row of section.rows) {
      const item = document.createElement("li")
      const link = document.createElement("a")
      link.href = "/"
      const rowCue = make("span", "cue")
      link.appendChild(nameOf(row.handle))
      link.appendChild(rowCue)
      // The row cue counts this page in its grouped reading order, closed groups included, so toggling never renumbers.
      railCues.set(row.handle, { cue: rowCue, text: cueOf("Sessions", ++number) + " on this page" })
      link.addEventListener("click", event => { event.preventDefault(); void openJournal({ handle: row.handle }, null, "") })
      item.appendChild(link)
      list.appendChild(item)
      links.set(row.handle, link)
    }
    el.list.appendChild(head)
    el.list.appendChild(list)
    railGroups.push(section)
  }
  relabel()
  markRail()
}

// The selected Session's rail link: marked current in text and programmatically; every other link is not. A closed group holding it says so on its own button.
function markRail() {
  for (const [handle, link] of links) {
    link.className = handle === selected ? "sel" : ""
    if (handle === selected) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current")
    const shown = railCues.get(handle)
    if (shown) shown.cue.textContent = shown.text + (handle === selected ? " · Current" : "")
  }
  for (const section of railGroups) paintGroup(section)
}

function describe(page, state) {
  const count = page.rows.length
  const first = state.trail.length === 0
  const shown = count === 1 ? "1 Session" : count + " Sessions"
  if (page.coverage === "end-reached") {
    // "No top-level Sessions" is said only for a confirmed empty first read (the owner's "empty"); a page whose rows were all refused, or a later page
    // with none, says nothing of the project.
    if (page.empty) return "No top-level Sessions to show."
    if (count === 0) return first ? "No Sessions to show on this page. Loom read the list to its end." : "No more Sessions. Loom read the list to its end."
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
    if (state.cont || state.trail.length) { const access = await accessProblem(); if (mine !== nav) return false; changed(access); return false }
    // No earlier answer to keep: the page asks why (ARS-026 section 4.1). The answer is read as data and its values are only ever set as text.
    const said = await statusProblem()
    if (mine !== nav) return false
    // "available" is the catalog's own row and keeps the view's heading; every other message is about the dashboard's access.
    if (said.available) problem("down", said.available.text, said.available.retry)
    else problem("down", said.text, said.retry, DASHBOARD_UNAVAILABLE)
    return false
  }
  // The list keeps the handles it names; every name comes from the title states, so a rename seen on another route shows here too.
  model = { ...page, rows: page.rows.map(row => ({ handle: row.handle, group: row.group })) }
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
  // A root that is gone from the list the reader returns to is a changed view: it is said, and focus goes to Refresh Sessions, never to a neighbour.
  const lost = move && !!focus && !links.has(focus)
  if (move) {
    setRail(true)
    // An exact return opens the group holding the invoking root before its link takes focus; a group that stays closed has no link that could.
    if (lost) el.refresh.focus()
    else if (focus && links.has(focus)) { revealGroupOf(focus); links.get(focus).focus() }
    else views.list[1].focus()
  }
  say(lost ? "This view changed. " + text : text)
  return true
}

// One request opens a Session: its journal is read for the handle the owner issued,
// never through the catalog's select, so a Session that has since changed in
// OpenCode keeps the facts this instance recorded for it.
// "key" names the control that opened it (a family link, an entry link or a task link), so Back can focus it again. "entry" is
// the sealed handle of the entry a link names: the journal is read from its first page until that entry is on screen, and the
// entry arrives opened and focused. A Session is named by its handle alone here (target.handle): its title is shown from the title states, and
// no announcement repeats it. "via" is the return: the Session left behind, by handle, and the name of the thing it returns to (never a title).
async function openJournal(target, via, key, entry, rk) {
  if (busy || !validState(current)) return
  const base = position(current)
  const input = inputs   // the press on the link; focus and scroll that follow the answers are the reader's only until they act
  const mine = ++nav
  say(entry ? "Opening linked entry…" : "Opening Session…")
  // The Actions come with the journal so the views are decided before anything is shown; the journal never waits on
  // them being available, and a failed Actions read only says so (the Timeline stays usable).
  // A handle already known to be superseded is not asked about: it opens as the changed view, with the named return that was used.
  const known = supersededHandles.has(target.handle)
  const [found, result] = known ? [null, { status: 200, data: { status: "changed" }, failure: "" }]
    : await Promise.all([post("/catalog/session/actions", { handle: target.handle }), post("/catalog/session/timeline", { handle: target.handle }, journalFor(target.handle))])
  if (mine !== nav) return
  if (result.status === 0) {
    const text = (entry ? "Couldn't open the linked entry. " : "Couldn't open this Session. ") + noAnswer(result)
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
  let page = await withAccess(readJournal(result)), searching = null
  if (mine !== nav) return
  // "interrupted" is only ever the answer to a later page: a first page that says it is not the closed wire.
  if (!page || page.interrupted || (!page.unavailable && !page.superseded && !journalFor(target.handle)(page))) {
    problem("down", "Loom gave an unexpected answer (status " + result.status + ").")
    return
  }
  if (entry) {
    // A link names one row of a retained journal. The journal that cannot show it any more is the changed view, never a guess.
    if (page.unavailable || page.superseded || page.scope !== "retained") { changed(page.access); return }
    const reached = await readThrough(target, page, (chain, added) => added.some(occurrence => occurrence.type === "fact" && occurrence.fact.entry === entry), mine)
    if (reached === "gone") return
    if (reached === "changed" || reached.fallback || reached.access) { changed(reached.access); return }
    // An interrupted search is not a loss (ARS-025 section 6): the pages already validated are shown, Retry asks for the same continuation, and the entry arrives when found.
    if (reached.interrupted === true) { page = reached.chain; searching = { entry, input, restarts: reached.restarts } } else page = reached
  }
  const at = { handle: target.handle }
  const related = known ? noRelated() : relatedOf(found, at)
  if (!related) { problem("down", "Loom gave an unexpected answer (status " + found.status + ")."); return }
  // The departing entry remembers which control opened this Session (focus), and this Session entry remembers
  // which entry opened it (openedFrom). Only a traversal from this entry back to that one is a return that puts focus
  // on the invoking control; any other way into the departing entry (from the list, a Forward) is ordinary. Where the
  // reader was in the departing journal is saved separately.
  savePosition()
  // The return key belongs to this very departure: one left through any other control carries none.
  const leaving = { ...current, focus: current.view === "list" ? target.handle : key }
  if (rk) leaving.rk = rk; else delete leaving.rk
  history.replaceState(leaving, "")
  // "from" says what the previous history entry is, so Back to Sessions knows
  // whether the browser's own Back already reaches the list.
  current = { app: "loom-catalog", epoch, n: current.n + 1, view: "session", handle: at.handle,
    from: current.view, via, list: { cont: base.cont, trail: base.trail }, focus: "", id: ++ids, openedFrom: current.id,
    pane: "timeline", seen: [], hops: 0, open: entry && !searching ? [entry] : [], arrived: searching ? "" : entry || "", through: page.unavailable || page.superseded ? "" : throughOf(page) }
  history.pushState(current, "")
  enterSession(at, via, page, "", undefined, { pane: "timeline", related, opened: new Map(entry && !searching ? [[entry, null]] : []), arrive: searching ? undefined : entry, superseded: known, input })
  if (searching && reading) {
    reading.seeking = searching
    timelineNotice("Loading older activity was interrupted. The activity already shown is unchanged.", "Retry", more)
  }
}

// The loaded sequence of one Session's Timeline: the pages read so far, as one list. "grow" adds the next page only if it continues this one
// exactly (ARS-025 sections 3 and 4, ADR-013 rule 6): the same Session and scope, the same tracking and family mode (decided once per chain), the
// comparable times newest first and then the undated group (a page adds OLDER activity below what is shown), no fact row, family note or reported child already
// shown, and a tie group that is never split. Anything else is the changed view; a later page is never spliced onto an earlier one that it does not continue.
function chainOf(page) {
  if (page.loaded) return page
  const chain = { ...page, loaded: true, occurrences: [], facts: [], entries: new Set(), noted: new Set(), reported: new Set(), lastDated: null, undated: false }
  return grow(chain, page) ? chain : null
}
function grow(chain, page) {
  if (page.session.handle !== chain.session.handle || page.scope !== chain.scope || page.tracking !== chain.tracking || page.family !== chain.family) return false
  const last = chain.occurrences[chain.occurrences.length - 1], first = page.occurrences[0]
  if (first && last) {
    if (first.dated && !last.dated) return false
    if (first.dated && last.dated && (first.at > last.at || (first.at === last.at && chain.scope === "retained" && !(first.tied && last.tied)))) return false
  }
  for (const occurrence of page.occurrences) {
    if (occurrence.type === "note") { if (chain.noted.has(occurrence.child.handle) || chain.reported.has(occurrence.child.handle)) return false }
    else {
      if (occurrence.fact.entry !== undefined && chain.entries.has(occurrence.fact.entry)) return false
      const child = occurrence.fact.dispatch && occurrence.fact.dispatch.recipient
      if (child && chain.noted.has(child.handle)) return false
    }
  }
  if (chain.scope === "retained" && !validToolPairs([...chain.occurrences, ...page.occurrences], page.continuation === null)) return false
  for (const occurrence of page.occurrences) {
    chain.occurrences.push(occurrence)
    if (occurrence.type === "note") chain.noted.add(occurrence.child.handle)
    else {
      chain.facts.push(occurrence.fact)
      if (occurrence.fact.entry !== undefined) chain.entries.add(occurrence.fact.entry)
      if (occurrence.fact.dispatch && occurrence.fact.dispatch.recipient) chain.reported.add(occurrence.fact.dispatch.recipient.handle)
    }
  }
  chain.continuation = page.continuation
  // A witnessed row carries no tie flag: rows with one recorded time are tied, whichever page they came on (the owner never splits such a group but by length).
  if (chain.scope === "this-instance") chain.occurrences.forEach((occurrence, index, list) => { occurrence.tied = [list[index - 1], list[index + 1]].some(other => other && other.at === occurrence.at) })
  return true
}
// Validate the owner’s backward references against raw merged occurrence order, including
// previously consumed pages. Never repair or infer a pair in the browser.
function validToolPairs(occurrences, complete) {
  const byEntry = new Map()
  for (let index = 0; index < occurrences.length; index++) {
    const occurrence = occurrences[index]
    if (occurrence.type === "fact" && occurrence.fact.entry !== undefined) byEntry.set(occurrence.fact.entry, { occurrence, index })
  }
  const used = new Set()
  const labelledSkills = new Set()
  for (let index = 0; index < occurrences.length; index++) {
    const current = occurrences[index]
    if (current.type !== "fact" || current.pairedEntry === undefined) continue
    if (current.pairedEntry === null) continue
    const prior = byEntry.get(current.pairedEntry)
    if (!prior || prior.index >= index || used.has(current.pairedEntry)) return false
    const a = prior.occurrence, af = a.fact, bf = current.fact
    if (a.pairedEntry !== null || (af.kind !== "tool-started" && af.kind !== "tool-finished") ||
        (bf.kind !== "tool-started" && bf.kind !== "tool-finished") || af.kind === bf.kind ||
        af.tool !== bf.tool || af.agent !== bf.agent ||
        af.tool === "subagent" && a.requestedSubagent !== current.requestedSubagent) return false
    const start = af.kind === "tool-started" ? af : bf
    const finish = af.kind === "tool-finished" ? af : bf
    const startOccurrence = af.kind === "tool-started" ? a : current
    const finishOccurrence = af.kind === "tool-finished" ? a : current
    if (start.dispatch && start.dispatch.outcome !== null && start.dispatch.outcome !== finish.status) return false
    if (startOccurrence.recordedSkill !== finishOccurrence.recordedSkill) return false
    if (startOccurrence.recordedSkill !== null) {
      if (start.tool !== "skill" || finish.status !== "completed") return false
      labelledSkills.add(start.entry)
      labelledSkills.add(finish.entry)
    }
    used.add(current.pairedEntry)
    used.add(current.fact.entry)
  }
  if (complete && occurrences.some(occurrence => occurrence.type === "fact" && occurrence.recordedSkill !== undefined &&
      occurrence.recordedSkill !== null && !labelledSkills.has(occurrence.fact.entry))) return false
  return true
}
// The facts of an occurrence list, keyed by their entry handle: what an opened entry is read for.
const factsByEntry = chain => new Map(chain.facts.filter(fact => fact.entry !== undefined).map(fact => [fact.entry, fact]))
// What names one occurrence for a reading place: a fact by its entry handle (stable across reads), a note by its child's lifetime handle.
const keyOf = occurrence => occurrence.type === "note" ? "n:" + occurrence.child.handle : occurrence.fact.entry !== undefined ? "f:" + occurrence.fact.entry : ""

// Reads a journal on from "first", a page at a time, until "done(chain, added)" holds (added: the occurrences the last page brought),
// and returns the chain (every page read so far). The bound is the journal's own, 100,000 facts (ADR-007 "Reachability of a link target"), not a number of pages: a
// page can be short, because the owner never ends one inside a group of equal recorded times, and every page before the end
// has at least one occurrence, so this ends. It returns "changed" when the journal ends first (unless "lenient": then the chain as read),
// holds that many facts without reaching the point, is another Session's or the other scope's, does not continue what was read,
// repeats an entry or gives an empty page that is not the last; { interrupted, chain, restarts } when the owner interrupted it, with every page read so far, the same
// continuation still to ask (ARS-023 B8: progress is kept, Retry asks again) and the fresh restarts already used, so a resumed search keeps what is left of the bound; { fallback } with the answer when the Session now answers in the other scope (a
// fresh chain of its own, never a continuation of this one); "gone" when the reader has moved on meanwhile.
// The owner's own "changed" for a continuation (a related row was added to the chain, such as the finish of a call still running at its edge) starts the search again
// from a fresh first page, which takes a new upper edge, at most SEARCH_RESTARTS more times (ARS-025 section 6); only then is it "changed". Every other end stays as it was:
// a page that does not continue the chain, an answer that is not the closed wire, a chain that ends without the point, an unavailable or interrupted answer or another scope.
const SEARCH_RESTARTS = 2
async function readThrough(target, first, done, mine, lenient) {
  const accepts = journalFor(target.handle)
  for (let restarts = 0; ; restarts++) {
    const chain = chainOf(first)
    if (!chain) return "changed"
    let added = first.occurrences, again = false
    while (!done(chain, added)) {
      if (chain.continuation === null) return lenient ? chain : "changed"
      if (chain.facts.length >= MAX_JOURNAL) return "changed"
      // A continuation is answered by whichever scope the Session has now, and a valid answer of either is an observation of its titles (ARS-025 section 1, P3).
      const next = await withAccess(readJournal(await post("/catalog/session/timeline", { handle: target.handle, continuation: chain.continuation }, accepts)))
      if (mine !== nav) return "gone"
      if (next && next.unavailable && next.access) return { access: next.access }
      if (!next) return "changed"
      if (next.interrupted) return { interrupted: true, chain, restarts }
      if (next.superseded) { again = true; break }
      if (!next.unavailable && accepts(next) && next.scope !== chain.scope) return { fallback: next }
      if (next.unavailable || !accepts(next) || (next.occurrences.length === 0 && next.continuation !== null) || !grow(chain, next)) return "changed"
      added = next.occurrences
    }
    if (!again) return chain
    if (restarts === SEARCH_RESTARTS) return "changed"
    // A fresh first page is an ordinary read: it is read again whole, and nothing of the chain that changed is kept.
    const fresh = await withAccess(readJournal(await post("/catalog/session/timeline", { handle: target.handle }, accepts)))
    if (mine !== nav) return "gone"
    if (fresh && fresh.unavailable && fresh.access) return { access: fresh.access }
    if (!fresh || fresh.interrupted || fresh.unavailable || fresh.superseded || !accepts(fresh)) return "changed"
    if (fresh.scope !== chain.scope) return { fallback: fresh }
    first = fresh
  }
}

function familyLink(link, key, via, cue, rk) {
  const anchor = document.createElement("a")
  anchor.href = "/"
  anchor.appendChild(nameOf(link.handle))
  anchor.appendChild(make("span", "cue", cue))
  anchor.addEventListener("click", event => { event.preventDefault(); void openJournal({ handle: link.handle }, via, key, undefined, rk) })
  familyLinks.set(key, anchor)
  return anchor
}

// A link to a journal entry, from an entry's detail or a task's report: a destination, so a new history entry with a named
// return. A link with no Session names an entry of the Session on screen.
function entryLink(text, link, key, name) {
  const anchor = make("a", "", text)
  anchor.href = "/"
  anchor.addEventListener("click", event => {
    event.preventDefault()
    if (!screen) return
    const here = screen.target
    const handle = link.session === null ? here.handle : link.session
    void openJournal({ handle }, { handle: here.handle, name }, key, link.entry)
  })
  familyLinks.set(key, anchor)
  return anchor
}

const linkText = link => KINDS.get(link.kind)[0] + " · " + stamp.format(new Date(link.at))
// DS-004 "Isolated Part A": the Timeline row of a retained start the owner marked as a dispatch (its tool is exactly "subagent", no other
// spelling: readFact checks the mark against the tool) says it is a dispatch attempt that started. A finish, an entry's detail and its links
// keep the kind's own name, and only a retained fact carries the mark, so a witnessed fact is never relabelled.
const rowName = fact => fact.dispatch ? "Tool call · Dispatch started" : KINDS.get(fact.kind)[0]
const inline = (parent, label, value) => { parent.appendChild(make("span", "", label)); parent.appendChild(make("bdi", "", value)); return parent }

// What the list says of one entry beyond its kind and agent, from the closed keys of its kind: the tool, skill or lens, the
// host's status, the agent's verdict and the start of its text. Text is marked as an excerpt when it was cut. What Loom knows
// as a subject (a tool, a skill, a lens, a verdict) is the entry's headline; an agent's own text is never promoted to one.
function summaryOf(fact, paired = false) {
  const box = make("div", "what")
  switch (fact.kind) {
    case "tool-started":
      box.appendChild(inline(make("h3"), "Tool: ", fact.tool))
      // DS-004 A1: the host status of its finish, or unknown. Plain text in the row: no control, no tab stop, and never a claim about the work.
      if (fact.dispatch && !paired) box.appendChild(make("p", "", "Host outcome: " + (fact.dispatch.outcome ?? "unknown")))
      break
    case "tool-finished": { const line = inline(make("h3"), "Tool: ", fact.tool); line.appendChild(make("span", "", " · Host outcome: " + fact.status)); box.appendChild(line); break }
    case "skill-loaded": box.appendChild(inline(make("h3"), "Skill requested: ", fact.skill)); break
    case "review-lens-loaded": box.appendChild(inline(make("h3"), "Lens: " + LENSES.get(fact.lens) + " · Skill: ", fact.skill)); break
    default:
      if (fact.verdict) box.appendChild(make("h3", "", "Verdict: " + fact.verdict + " · as reported by the agent"))
      if (fact.excerpt) {
        box.appendChild(make("p", "text", fact.excerpt))
        if (fact.truncated) box.appendChild(make("p", "qual", "Excerpt: the start of the text, shortened. Open the entry for the whole text."))
      }
  }
  return box
}

// A concern the agent reported, a verdict of fail it reported, or a call the host says ended in error. Only these are set apart; the
// treatment never says more than their own text does (the verdict stays "as reported by the agent", the outcome "Host outcome: error").
const raises = fact => fact.kind === "concern" || fact.verdict === "fail" || (fact.kind === "tool-finished" && fact.status === "error")

// DESIGN.md "Portraits": only an agent whose configured name is exactly one of the study's five gets its portrait; everyone else, and an
// unknown attribution, gets a neutral monogram. Both are decorative: the name is always written beside them.
const FACES = ["general", "coder", "reviewer", "debugger", "researcher"]
function portrait(agent) {
  const face = make("span", "face")
  face.setAttribute("aria-hidden", "true")
  const known = FACES.find(name => name === agent.toLowerCase())
  if (known) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 64 64")
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use")
    use.setAttribute("href", "#p-" + known)
    svg.appendChild(use)
    face.appendChild(svg)
  } else {
    face.className = "face mono"
    face.textContent = agent === "Agent" ? "?" : Array.from(agent)[0].toUpperCase()
  }
  return face
}

// The supporting column holds the team, Related Actions and the skill-load records; with none of them (and no note about them) it is not there at
// all and the journal takes the width.
function syncDesk() {
  el.desk.hidden = el.teamBlock.hidden && el.related.hidden && el.relatedNote.hidden && el.stats.hidden
  el.columns.classList.toggle("solo", el.desk.hidden)
}

const ATTRIBUTION_TEXT = new Map([["best-effort", "Session attribution: best effort"], ["provisional", "Provisional · Session attribution not established"]])
const RECIPIENT_NOTE = "Best-effort match to the child reported at finish. Not proof of delivery or completion."

// One child control of the Timeline: a family note's or a reported recipient's. It names the child by its current title, says where it is among the
// displayed child controls ("link n", counted in reading order across the loaded pages) outside the title, and opens that child's own Timeline. "key" is
// the control's own identity for a return (the call's entry handle, or the note's child), never its place.
function childControl(child, key, number, index, occurrence, label) {
  const anchor = document.createElement("a")
  anchor.href = "/"
  anchor.appendChild(nameOf(child.handle))
  anchor.appendChild(make("span", "cue", "Open child Session · link " + number))
  if (label) {
    anchor.setAttribute("id", "rc-" + index)
    anchor.setAttribute("aria-labelledby", label + " rc-" + index)
    anchor.setAttribute("aria-describedby", "rd-" + index)
  }
  anchor.addEventListener("click", event => { event.preventDefault(); openChild(occurrence, index, key) })
  familyLinks.set(key, anchor)
  return anchor
}

// The return key stored when a child control is used (ARS-025 section 6): the identity of the control in the parent's Timeline. A call is its entry
// handle and the child it reported; a note is its child, one per child lifetime. The position is a search hint only and never identifies anything.
function returnKeyOf(occurrence, index, parent) {
  if (occurrence.type === "note") return { parent, control: "note", child: occurrence.child.handle, attribution: occurrence.attribution, hint: index }
  const dispatch = occurrence.fact.dispatch
  return { parent, control: "recipient", entry: occurrence.fact.entry, child: dispatch.recipient.handle, outcome: dispatch.outcome, attribution: occurrence.attribution, hint: index }
}
const controlKey = occurrence => occurrence.type === "note" ? "note:" + occurrence.child.handle : "recipient:" + occurrence.fact.entry
function openChild(occurrence, index, key) {
  if (!reading || !screen) return
  const parent = reading.target.handle
  const child = occurrence.type === "note" ? occurrence.child : occurrence.fact.dispatch.recipient
  void openJournal({ handle: child.handle }, { handle: parent }, key, undefined, returnKeyOf(occurrence, index, parent))
}

function renderSequence(from) {
  el.journal.replaceChildren()
  reading.items = []
  reading.nodes = new Map()
  const paired = new Map()
  const pairedSkill = new Map()
  const pairedFinishes = new Set()
  const factsByEntry = new Map(reading.occurrences.filter(o => o.type === "fact").map(o => [o.fact.entry, o]))
  const indexByEntry = new Map(reading.occurrences.flatMap((o, i) => o.type === "fact" ? [[o.fact.entry, i]] : []))
  for (const occurrence of reading.occurrences) {
    if (occurrence.type !== "fact" || !occurrence.pairedEntry) continue
    const earlier = factsByEntry.get(occurrence.pairedEntry)
    if (earlier) {
      const start = earlier.fact.kind === "tool-started" ? earlier : occurrence
      const finish = earlier.fact.kind === "tool-finished" ? earlier : occurrence
      paired.set(start.fact.entry, finish)
      pairedSkill.set(start.fact.entry,
        start.recordedSkill && start.recordedSkill === finish.recordedSkill && start.fact.tool === "skill" &&
        finish.fact.tool === "skill" && finish.fact.status === "completed" ? start.recordedSkill : null)
      pairedFinishes.add(finish.fact.entry)
    }
  }
  // The finishes shown inside their call rather than as a row of their own; "more" compares it before and after a page to see which finish moved (ARS-025 section 3.1, focus).
  reading.absorbed = pairedFinishes
  for (const key of [...familyLinks.keys()]) if (key.startsWith("note:") || key.startsWith("recipient:")) familyLinks.delete(key)
  let list = null, last = "", undated = false, focus = null, number = 0
  reading.occurrences.forEach((occurrence, index) => {
    const note = occurrence.type === "note", fact = note ? null : occurrence.fact
    const partner = !note ? paired.get(fact.entry) : null
    const recordedSkill = !note
      ? partner ? pairedSkill.get(fact.entry)
        : fact.tool === "skill" && (fact.kind !== "tool-finished" || fact.status === "completed") ? occurrence.recordedSkill : null
      : null
    // An owner-paired finish belongs in the start's card, not at its independently
    // recorded timestamp. Its time/status and exact phase entry remain available there.
    if (!note && pairedFinishes.has(fact.entry)) return
    // A comparable time starts or continues a date group; everything the owner could not place stays in the one final group, never moved out of it.
    if (occurrence.dated) {
      const heading = day.format(new Date(occurrence.at))
      if (heading !== last) {
        last = heading
        const title = make("h2", "day", heading)
        list = make("ol", "events")
        el.journal.appendChild(title)
        el.journal.appendChild(list)
      }
    } else if (!undated) {
      undated = true
      list = make("ol", "events")
      el.journal.appendChild(make("h2", "day", "Time unknown"))
      el.journal.appendChild(list)
    }
    const item = document.createElement("li")
    item.setAttribute("tabindex", "-1")
    const body = make("div", fact && (raises(fact) || partner && raises(partner.fact)) ? "entry warn" : "entry")
    const callKind = !note && (recordedSkill || fact.tool === "skill" || partner && fact.kind === "tool-started")
    const kindText = note ? (occurrence.dated ? "Child Session created" : "Child Session · placement unknown")
      : recordedSkill ? "Skill requested: " + recordedSkill
        : fact.tool === "skill" ? "Tool: skill · Skill name unavailable"
          : partner && fact.kind === "tool-started" ? fact.tool === "subagent" ? "Tool call · Dispatch" : "Tool call · " + fact.tool
            : rowName(fact)
    const kind = make("span", callKind ? "kind call-kind" : "kind", kindText)
    kind.setAttribute("id", "ek-" + index)
    const by = make("p", "by")
    if (!note) {
      if (fact.tool === "subagent") by.appendChild(inline(make("span", "actor"), "Caller: ", fact.agent))
      else by.appendChild(make("bdi", "actor", fact.agent))
    }
    by.appendChild(kind)
    body.appendChild(by)
    if (!note && fact.tool === "subagent") {
      body.appendChild(make("p", "requested-subagent", occurrence.requestedSubagent === null
        ? "Requested subagent unavailable" : "Requested subagent: " + occurrence.requestedSubagent))
    }
    if (!note && fact.entry !== undefined) body.appendChild(summaryOf(fact, !!partner))
    if (partner) {
      const finish = partner.fact
      const phase = make("p", "phase-result")
      phase.appendChild(make("span", finish.status === "error" ? "qual warn" : "qual", "Host outcome: " + finish.status + "."))
      if (partner.tied) phase.appendChild(make("span", "qual tie", "Relative order unknown: another entry shares the finish's recorded time."))
      if (partner.attribution !== null) phase.appendChild(make("span", "qual", ATTRIBUTION_TEXT.get(partner.attribution)))
      body.appendChild(phase)
    }
    // A reported recipient stands directly before its control, under the call and outside every disclosure (DS-004 "Family path and reported recipients").
    if (!note && fact.dispatch && fact.dispatch.recipient) {
      const row = make("p", "child")
      const label = make("span", "rl", "Reported recipient")
      label.setAttribute("id", "rl-" + index)
      row.appendChild(label)
      row.appendChild(childControl(fact.dispatch.recipient, controlKey(occurrence), ++number, index, occurrence, "rl-" + index))
      body.appendChild(row)
      const why = make("p", "note", RECIPIENT_NOTE)
      why.setAttribute("id", "rd-" + index)
      body.appendChild(why)
    }
    if (note) {
      body.appendChild(make("span", "qual", "Family relationship only."))
      const row = make("p", "child")
      row.appendChild(childControl(occurrence.child, controlKey(occurrence), ++number, index, occurrence))
      body.appendChild(row)
    } else {
      const basis = make("span", "qual", KINDS.get(fact.kind)[1] === "observed" ? "Observed by Loom" : "Reported by the agent, not independently checked")
      body.appendChild(basis)
    }
    if (occurrence.attribution !== null) body.appendChild(make("span", "qual", ATTRIBUTION_TEXT.get(occurrence.attribution)))
    // The owner says which occurrences share a time; the page never infers a tie or an order from neighbours.
    if (occurrence.tied) {
      body.appendChild(make("span", "qual tie", note ? "Relative order unknown: another item has the same time." : "Relative order unknown: another entry has the same recorded time."))
      item.className = "tie"
    }
    if (note) item.className = (item.className ? item.className + " " : "") + "note"
    if (!note && fact.entry !== undefined) {
      const toolPhase = fact.kind === "tool-started" || fact.kind === "tool-finished"
      const phases = toolPhase
        ? [{ occurrence, fact, label: fact.kind === "tool-started" ? "Start details" : "Finish details" },
          ...(partner ? [{ occurrence: partner, fact: partner.fact, label: "Finish details" }] : [])]
        : [{ occurrence, fact, label: "Entry details" }]
      const controls = toolPhase ? make("div", "phase-details") : body
      const phasePanels = toolPhase ? make("div", "phase-detail-panels") : null
      for (const [phaseIndex, phase] of phases.entries()) {
        const phaseHandle = phase.fact.entry
        const button = make("button", "disclose", phase.label)
        button.type = "button"
        button.setAttribute("id", "eb-" + index + (phaseIndex === 0 ? "" : "-finish"))
        if (toolPhase) {
          const time = phase.occurrence.dated ? clock.format(new Date(phase.occurrence.at)) : "Time unknown"
          const date = phase.occurrence.dated && occurrence.dated &&
            day.format(new Date(phase.occurrence.at)) !== day.format(new Date(occurrence.at))
            ? " · " + day.format(new Date(phase.occurrence.at)) : ""
          button.setAttribute("aria-label", phase.label + " · Tool: " + phase.fact.tool + " · Recorded " + time + date)
        } else button.setAttribute("aria-labelledby", button.id + " ek-" + index)
        button.setAttribute("aria-expanded", "false")
        button.setAttribute("aria-controls", "en-" + phaseHandle)
        const region = make("div", "detail")
        region.setAttribute("id", "en-" + phaseHandle)
        region.hidden = true
        button.addEventListener("click", () => toggleEntry(phaseHandle))
        controls.appendChild(button)
        if (toolPhase) phasePanels.appendChild(region)
        else controls.appendChild(region)
        reading.nodes.set(phaseHandle, { button, region, index, handles: [phaseHandle] })
      }
      if (toolPhase) {
        body.appendChild(controls)
        body.appendChild(phasePanels)
      }
    }
    if (!note && (fact.kind === "tool-started" || fact.kind === "tool-finished")) {
      const baseDay = occurrence.dated ? day.format(new Date(occurrence.at)) : null
      const phaseTime = (phase, label) => {
        const line = make("p", "phase-time")
        line.appendChild(make("span", "phase-time-label", label))
        if (!phase.dated) line.appendChild(make("span", "untimed", "Time unknown"))
        else {
          const time = document.createElement("time")
          time.dateTime = phase.at
          time.textContent = clock.format(new Date(phase.at))
          line.appendChild(time)
          const date = day.format(new Date(phase.at))
          if (baseDay && date !== baseDay) line.appendChild(make("span", "phase-date", date))
        }
        return line
      }
      const times = make("div", "call-times")
      times.appendChild(phaseTime(occurrence, fact.kind === "tool-started" ? "Started" : "Finished"))
      if (partner) times.appendChild(phaseTime(partner, "Finished"))
      item.appendChild(times)
    } else if (occurrence.dated) {
      const time = document.createElement("time")
      time.setAttribute("datetime", occurrence.at)
      time.textContent = clock.format(new Date(occurrence.at))
      item.appendChild(time)
    } else item.appendChild(make("span", "untimed", "Time unknown"))
    // A family note has no portrait, sender or timestamp of its own: its place in the grid is empty.
    if (note) { const blank = make("span", "face blank"); blank.setAttribute("aria-hidden", "true"); item.appendChild(blank) } else item.appendChild(portrait(fact.agent))
    item.appendChild(body)
    list.appendChild(item)
    reading.items[index] = item
    if (partner) reading.items[indexByEntry.get(partner.fact.entry)] = item
    // A finish grouped into a start from an earlier page is not a newly appended row; choose the first new visible row instead.
    if (from >= 0 && index >= from && focus === null) focus = item
  })
  for (const handle of reading.opened.keys()) paintEntry(handle)
  el.empty.hidden = reading.occurrences.length > 0
  el.more.hidden = reading.continuation === null
  el.more.setAttribute("aria-disabled", "false")
  return focus
}

// The entries opened on screen, by entry handle: remembered in the history entry so Back brings them back (read again).
function syncOpen() {
  if (!reading || !validState(current) || current.view !== "session") return
  current = { ...current, open: [...reading.opened.keys()] }
  history.replaceState(current, "")
}

function toggleEntry(handle) {
  const node = reading?.nodes.get(handle)
  if (!reading || !node || !validState(current)) return
  const handles = node.handles || [handle]
  if (handles.some(entry => reading.opened.has(entry))) {
    for (const entry of handles) reading.opened.delete(entry)
    paintEntry(handle)
    syncOpen()
    say("Entry closed.")
    return
  }
  // Every exact phase is remembered by its handle, so one more than can be remembered is not opened.
  if (reading.opened.size + handles.length > MAX_OPEN) {
    el.openStatus.textContent = "Too many entries are open to keep them for Back and Forward. Close one to open another."
    el.openStatus.hidden = false
    say(el.openStatus.textContent)
    return
  }
  for (const entry of handles) reading.opened.set(entry, null)
  paintEntry(handle)
  syncOpen()
  handles.forEach((entry, index) => void loadEntry(entry, index !== 0))
}

// One entry's disclosure: closed, loading or its detail. Nothing here is kept but the detail the reader asked for.
function paintEntry(handle) {
  const node = reading && reading.nodes.get(handle)
  if (!node) return
  const handles = node.handles || [handle]
  const open = handles.some(entry => reading.opened.has(entry))
  node.button.setAttribute("aria-expanded", String(open))
  node.region.hidden = !open
  node.region.replaceChildren()
  node.region.removeAttribute("aria-busy")
  if (!open) return
  if (handles.some(entry => reading.opened.get(entry) === null)) {
    node.region.setAttribute("aria-busy", "true")
    node.region.appendChild(make("p", "note", "Loading entry details…"))
    return
  }
  for (const entry of handles) {
    const detail = reading.opened.get(entry)
    if (!detail) continue
    const fact = reading.byEntry.get(entry)
    if (fact && (fact.kind === "tool-started" || fact.kind === "tool-finished")) {
      const phase = make("section", "phase-detail")
      const label = fact.kind === "tool-started" ? "Start phase" : "Finish phase"
      const recorded = fact.at ? clock.format(new Date(fact.at)) : "time unknown"
      phase.appendChild(make("h3", "phase-heading", label + " · recorded " + recorded))
      if (fact.tool === "subagent") {
        phase.appendChild(make("p", "phase-caller", "Caller: " + fact.agent))
      }
      fillEntry(phase, entry, detail)
      node.region.appendChild(phase)
    } else fillEntry(node.region, entry, detail)
  }
}

async function fetchEntry(target, handle, fact) {
  const accepts = entryFor(target.handle, fact)
  const result = await post("/catalog/session/entry", { handle: target.handle, entry: handle }, accepts)
  if (result.failure === "superseded") return { failure: "changed", result }
  if (result.status === 0) return { failure: "network", result }
  const answer = readEntry(result)
  if (!answer) return { failure: "bad", result }
  if (answer.unavailable) return { failure: "unavailable", result, access: await accessProblem() }
  if (answer.changed) { supersededHandles.add(target.handle); return { failure: "changed", result } }
  // It is the answer for the entry that was asked, as the list showed it: the same Session, kind, agent and recorded time, and no link to itself.
  if (!accepts(answer)) return { failure: "bad", result }
  return { detail: answer.entry }
}

// Reads the entries that are opened and not read yet, at most POOL at a time: the ones a destination brought back beyond those it
// waited for. Each is one request, and no more are asked for than the reader opened.
function pump(owner) {
  if (reading !== owner) return
  for (const [handle, detail] of owner.opened) {
    if (owner.pending.size >= POOL) return
    if (detail === null && !owner.pending.has(handle)) void loadEntry(handle, true)
  }
}

// "quiet" is a read nobody just asked for (a link's target, or an entry brought back): it announces nothing and keeps focus.
async function loadEntry(handle, quiet) {
  const owner = reading
  if (!owner || owner.opened.get(handle) !== null || owner.pending.has(handle)) return
  owner.pending.add(handle)
  try {
    if (!quiet) say("Loading entry…")
    const outcome = await fetchEntry(owner.target, handle, owner.byEntry.get(handle))
    // The reader may have closed it, or moved to another Session or journal, meanwhile.
    if (reading !== owner || !owner.opened.has(handle) || owner.opened.get(handle) !== null) return
    if (outcome.detail) {
      owner.opened.set(handle, outcome.detail)
      el.openStatus.hidden = true
      paintEntry(handle)
      if (!quiet) say("Entry opened.")
      return
    }
    if (outcome.failure === "bad") { problem("down", "Loom gave an unexpected answer (status " + outcome.result.status + ")."); return }
    // A row removed, rewritten or reclassified since the list is no longer the journal that was read.
    if (outcome.failure === "unavailable") { changed(outcome.access); return }
    // The handle names a superseded lifetime (ARS-025 section 4.4): this Session's view changed, and nothing more is read for it.
    if (outcome.failure === "changed") { entryChanged(owner); return }
    owner.opened.delete(handle)
    paintEntry(handle)
    syncOpen()
    el.openStatus.textContent = "Couldn't open this entry. " + noAnswer(outcome.result)
    el.openStatus.hidden = false
    say(el.openStatus.textContent)
    const node = owner.nodes.get(handle)
    if (node && !quiet) node.button.focus()
  } finally {
    owner.pending.delete(handle)
    pump(owner)
  }
}

// The entry route answered {"status":"changed"} (ARS-025 section 4.4): the Session's handle names a superseded lifetime, so the view in front of the reader is no
// longer the Session's current one. The Timeline's own first-page "changed" state replaces the journal in place: its heading, its text and the Session view's
// named return (or Back to Sessions) stay where they are, and nothing is read again for this handle, so there is no Retry. The recorded activity of the same
// handle says the same in its own words. The answer names no Session, so no name changes; nothing of the Timeline stays for a script or a screen reader.
function supersededStatistics(on) {
  on.superseded = true
  on.stats = { phase: "down", words: DOWN.changed, detail: "" }
  paintStatistics(on)
}
function entryChanged(owner) {
  if (reading !== owner || !screen) return
  // A late reply that reaches the Plan view is not the Timeline's view to replace: the page can no longer be trusted, as for any other late loss.
  if (screen.pane !== "timeline") { changed(); return }
  const on = screen
  reading = null  // pump and every read still in flight for this chain end here
  for (const key of [...familyLinks.keys()]) if (/^(note|recipient|entry):/.test(key)) familyLinks.delete(key)
  el.journal.replaceChildren()
  el.journalView.hidden = true
  el.noHistory.hidden = true
  el.supersededView.hidden = false
  el.family.hidden = true
  el.familyNote.hidden = true
  el.noticeBox.hidden = true
  el.openStatus.hidden = true
  // The history entry no longer remembers entries of a journal that cannot be shown: Back and Forward do not ask for them again.
  if (validState(current) && current.view === "session") { current = { ...current, open: [], through: "" }; history.replaceState(current, "") }
  supersededStatistics(on)
  // Nothing of its Actions and Plans is offered or read again: the Plan view link, the Plan links and "Show more Actions" go, and the reader is told once.
  for (const key of [...familyLinks.keys()]) if (key.startsWith("action:")) familyLinks.delete(key)
  on.related = noRelated()
  renderRelated()
  renderViews()
  el.sessionHeading.focus()
  say("This view changed.")
}

const RECIPIENT_TEXT = { dispatcher: "the dispatcher", user: "the user", session: "a Session" }
// What an opened entry shows (ADR-007 "What an opened entry is, and is not"): Loom's own record of the step, never an original.
// Authored text is exactly as recorded and complete; everything Loom supplied is a fixed label. Every value is text only.
function fillEntry(region, handle, detail) {
  const part = (label, body) => { region.appendChild(make("p", "tag", label)); if (body !== undefined) region.appendChild(make("p", "text", body)) }
  const listPart = (label, items) => {
    if (!items.length) return
    region.appendChild(make("p", "tag", label))
    const list = make("ul")
    for (const item of items) list.appendChild(make("li", "text", item))
    region.appendChild(list)
  }
  const note = text => region.appendChild(make("p", "note", text))
  const name = "the " + KINDS.get(detail.kind)[0] + " entry"
  const link = (label, target) => {
    const line = make("p")
    line.appendChild(make("span", "", label))
    line.appendChild(entryLink(linkText(target), target, "entry:" + handle + ">" + target.entry, name))
    region.appendChild(line)
  }
  note("Loom's record of this step (some stored fields are not shown)")
  // The entry's own attribution (ARS-025 section 4.4), in the words the Timeline uses; with tracking off the owner sends none and nothing is said.
  if (detail.attribution !== null) region.appendChild(make("span", "qual", ATTRIBUTION_TEXT.get(detail.attribution)))
  if (detail.work) {
    const work = detail.work
    region.appendChild(make("p", "text", "Work: " + work.action + (work.task ? " › " + (work.title ? work.title + " (" + work.task + ")" : work.task) : "") + (work.revision ? " · Plan revision " + work.revision : "")))
  }
  switch (detail.kind) {
    case "claim": case "result": case "concern": case "assessment": case "qa": case "completion-reported": case "reopened":
      part("Text as recorded", detail.text)
      if (detail.verdict) region.appendChild(make("p", "", "Verdict: " + detail.verdict + " · the agent's own verdict, not verified"))
      if (detail.kind === "completion-reported") note("A completion report is the agent's own. It is not verification.")
      if (detail.references) listPart("References, unverified (shown as text, never opened)", detail.references)
      if (detail.links) {
        if (detail.links.length) {
          region.appendChild(make("p", "tag", "Cited records from this Session"))
          const list = make("ul")
          detail.links.forEach(target => {
            const item = make("li")
            item.appendChild(entryLink(linkText(target), target, "entry:" + handle + ">" + target.entry, name))
            list.appendChild(item)
          })
          region.appendChild(list)
        }
        note("Only cited records from this Session are linked here.")
      }
      break
    case "question":
      part("Question as recorded", detail.text)
      if (detail.context) part("Context", detail.context)
      listPart("Choices", detail.choices.map(choice => choice.id + ": " + choice.label))
      region.appendChild(make("p", "", "Blocking: " + (detail.blocking ? "yes" : "no")))
      region.appendChild(make("p", "text", "Asked of: " + (detail.recipient.agent !== null ? detail.recipient.kind + " " + detail.recipient.agent : RECIPIENT_TEXT[detail.recipient.kind])))
      listPart("Attached references, not resolved", detail.attachments)
      break
    case "answer":
      // A chosen option is copied from its question and shown only with the question's link (ARS-025 section 4.4 rule 3). Where that link is withheld the
      // option goes with it and the words stay ADR-007's: the same whether the question is restricted, removed, out of scope or, now, not an established match.
      if (detail.text === null) note("The chosen option is shown with its question.")
      else part("Answer as recorded", detail.text)
      if (detail.reason !== null) part("Reason", detail.reason)
      if (detail.question) link("The question this answers: ", detail.question)
      listPart("Attached references, not resolved", detail.attachments)
      break
    case "tool-started":
      region.appendChild(inline(make("p"), "Tool: ", detail.tool))
      if (detail.capture_gap) note("Loom's capture had a gap before this call.")
      note("Loom kept a fingerprint of the input, not the input. The input, the result and any error text are not kept.")
      if (detail.finish) link("Its finish: ", detail.finish)
      break
    case "tool-finished":
      region.appendChild(inline(make("p"), "Tool: ", detail.tool))
      region.appendChild(make("p", "", "Host status: " + detail.status))
      note("This is the host's status for the call. It says nothing about whether a task or an assignment succeeded.")
      note(detail.matched ? "Loom matched this to its start when it recorded it."
        : "Loom did not match this to a start when it recorded it" + (detail.unmatched ? " (" + UNMATCHED.get(detail.unmatched) + ")" : "") + ".")
      note("Loom kept a fingerprint of the input and of the result (or error), not their content. The input, the result and any error text are not kept.")
      if (detail.start) link("Its start: ", detail.start)
      break
    case "skill-loaded":
      region.appendChild(inline(make("p"), "Skill requested: ", detail.skill))
      note(CONTENT_CHECKS.get(detail.content_check) + ".")
      note("Loom kept a fingerprint of the returned content, not the content. A load is not proof that the skill was applied.")
      break
    case "review-lens-loaded":
      region.appendChild(inline(make("p"), "Lens: " + LENSES.get(detail.lens) + " · Skill: ", detail.skill))
      note("Loom kept a fingerprint of the lens content, not the content.")
      break
  }
}

// What the Actions route said, as the Session screen holds it. Unavailable and unreachable are the one quiet note:
// they never say the Session has no Actions or Plans. Null is an answer that is not the closed wire.
function relatedOf(found, target) {
  if (found.status === 0) return { status: "down", text: "Related Actions and Plans couldn't be read. " + noAnswer(found), actions: [], continuation: null }
  const answer = readActions(found)
  if (!answer) return null
  // A Session whose history is not verified here shows no Action, Plan or note about them: the one finding is told once, in the Session view.
  if (answer.notHere) return { status: "none", text: "", actions: [], continuation: null }
  if (answer.unavailable) return { status: "down", text: "Related Actions and Plans aren't available for this Session right now. That is not a statement that it has none.", actions: [], continuation: null }
  if (answer.session.handle !== target.handle) return null
  return { status: "ok", text: "", tracking: answer.tracking, actions: answer.actions, continuation: answer.continuation, loading: false }
}
// The Actions read again as far as the reader had read them: the first page, then continuations until the count Actions are
// covered or the list ends. A later page that is not the same Session's, or repeats a handle is the changed view. One that decides tracking differently from the pages before it is not an answer
// of the contract (the owner decides it once), so it is the unexpected answer.
async function readRelated(target, count) {
  let found = await post("/catalog/session/actions", { handle: target.handle })
  let related = relatedOf(found, target)
  for (let pages = 1; related && related.status === "ok" && related.actions.length < count && related.continuation !== null && pages < MAX_LISTED / MAX_ACTIONS; pages++) {
    found = await post("/catalog/session/actions", { handle: target.handle, continuation: related.continuation })
    if (found.status === 0) return { related: relatedOf(found, target), found }
    const next = readActions(found)
    if (!next) return { related: null, found }
    const known = new Set(related.actions.map(action => action.handle))
    if (next.unavailable || next.session.handle !== target.handle) return { related: { status: "changed" }, found }
    if (next.tracking !== related.tracking) return { related: null, found }
    if (next.actions.some(action => known.has(action.handle))) return { related: { status: "changed" }, found }
    related = { ...related, actions: related.actions.concat(next.actions), continuation: next.continuation }
  }
  return { related, found }
}
const readable = related => related.actions.filter(action => action.plan.state === "saved")
// What a Session known to be superseded says of its Actions and Plans: nothing is read, so no Plan is offered and the reader is told once, as for a first page that said so.
const noRelated = () => ({ status: "down", text: "Related Actions and Plans aren't available for this Session right now. That is not a statement that it has none.", actions: [], continuation: null })

// Recorded activity (ARS-025 section 7, BR-012): what Loom recorded for the Session on screen and its eligible descendants, from the one closed
// statistics route. The page accepts only that exact answer, key by key and in the order listed. Every number is Loom's eligible recorded
// facts, never proof that a skill was applied or a count of all activity that occurred. "Not counted" (a state), 0 (a recorded zero inside a
// counted state) and an answer that cannot be given (unknown) are three different things, and none is drawn as another. Attribution (best
// effort or provisional) is kept apart from scope (a subtotal, or this Session only), and a group is never merged with another that looks like it.
const isTally = value => Number.isSafeInteger(value) && value >= 0
// The two attribution partitions of a tracked answer, and the single block of an untracked one (ARS-025 section 7 "Attribution is separate from scope").
const PARTITIONS = [["attributed", "Attributed · best effort"], ["provisional", "Provisional · Session attribution not established"]]
const nameOk = value => typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT

const readCheck = raw => inOrder(raw, ["included", "not_included", "not_checked"]) && isTally(raw.included) && isTally(raw.not_included) && isTally(raw.not_checked)
  ? { included: raw.included, notIncluded: raw.not_included, notChecked: raw.not_checked } : null

// One breakdown row of a tool block: its closed keys in order, its count and its content check, which must add up to the count. "who" names the text
// fields it carries (a skill, an agent). null for anything else.
function readRow(raw, keys, who) {
  if (!inOrder(raw, keys) || !isTally(raw.count)) return null
  const check = readCheck(raw.content_check)
  if (!check || check.included + check.notIncluded + check.notChecked !== raw.count) return null
  const row = { count: raw.count, check }
  for (const key of who) {
    if (key === "agent" ? !(typeof raw.agent === "string" && AGENT.test(raw.agent)) : !nameOk(raw[key])) return null
    row[key] = raw[key]
  }
  return row
}
// The recorded work of one group: null ("No work shown") or the Action's shown title with the recorded task node ID, or null when none was recorded.
// This is the one identity the answer carries besides the Session itself; no other ID is ever in it.
const workOk = work => work === null || (inOrder(work, ["action", "task"]) && textOf(work.action, MAX_TEXT) && (work.task === null || (typeof work.task === "string" && NODE_ID.test(work.task))))

// One partition of the tools figure, or null. Each of the three breakdowns adds up to the loads of its own partition (section 7 "Page validation").
function readTools(block) {
  if (!inOrder(block, ["tool_calls_recorded", "skill_tool_calls", "skill_loads", "by_skill", "by_agent", "by_work"]) || !isTally(block.tool_calls_recorded) || !isTally(block.skill_loads) ||
      !inOrder(block.skill_tool_calls, ["completed", "error"]) || !isTally(block.skill_tool_calls.completed) || !isTally(block.skill_tool_calls.error)) return null
  const lists = {}
  for (const [name, keys, who] of [["by_skill", ["skill", "count", "content_check"], ["skill"]], ["by_agent", ["agent", "count", "content_check"], ["agent"]],
    ["by_work", ["skill", "agent", "work", "count", "content_check"], ["skill", "agent"]]]) {
    if (!listOf(block[name], MAX_JOURNAL, isObject)) return null
    const rows = []
    for (const raw of block[name]) {
      const row = readRow(raw, keys, who)
      if (!row || (name === "by_work" && !workOk(raw.work))) return null
      if (name === "by_work") row.work = raw.work && { action: raw.work.action, task: raw.work.task }
      rows.push(row)
    }
    if (rows.reduce((sum, row) => sum + row.count, 0) !== block.skill_loads) return null
    lists[name] = rows
  }
  return { calls: block.tool_calls_recorded, completed: block.skill_tool_calls.completed, error: block.skill_tool_calls.error, loads: block.skill_loads,
    skills: lists.by_skill, agents: lists.by_agent, work: lists.by_work }
}
// One partition of the team figure, or null: entries by recorded acting agent, adding up to the entries.
function readTeam(block) {
  if (!inOrder(block, ["entries", "by_agent"]) || !isTally(block.entries) || !listOf(block.by_agent, MAX_JOURNAL, isObject)) return null
  const agents = []
  for (const raw of block.by_agent) {
    if (!inOrder(raw, ["agent", "entries"]) || typeof raw.agent !== "string" || !AGENT.test(raw.agent) || !isTally(raw.entries)) return null
    agents.push({ agent: raw.agent, entries: raw.entries })
  }
  return agents.reduce((sum, row) => sum + row.entries, 0) === block.entries ? { entries: block.entries, agents } : null
}
// A figure of the answer (tools or team), as its partitions, or null for "Not counted". undefined is anything else. The state is the component's,
// decided over both partitions together: a counted figure has something counted, and a split is present exactly when the answer tracks (never one
// filled in for the other, never a zero standing in for a figure that is not counted).
function readFigure(figure, tracking, readBlock, anyCounted) {
  if (inOrder(figure, ["state"]) && figure.state === "not-counted") return null
  if (!inOrder(figure, tracking ? ["state", "attributed", "provisional"] : ["state", "recorded"]) || figure.state !== "counted") return undefined
  const parts = []
  for (const [key, label] of tracking ? PARTITIONS : [["recorded", null]]) {
    const block = readBlock(figure[key])
    if (!block) return undefined
    parts.push({ label, block })
  }
  return anyCounted(parts) ? parts : undefined
}

// The exact statistics answer for the Session with this handle, or null for anything else. "Unavailable" is the one answer that carries no field.
function parseStatistics(result, handle) {
  const data = result.data
  if (result.status !== 200 || !isObject(data)) return null
  if (unavailableAnswer(data)) return { unavailable: true }
  // The one changed body (ARS-025 section 7): exactly {"status":"changed"}, the Timeline's own. It names no Session, so it observes no title.
  if (inOrder(data, ["status"]) && data.status === "changed") return { changed: true }
  if (!inOrder(data, ["session", "scope", "tracking", "tools", "team"]) || !inOrder(data.session, ["handle", "title"]) || !isIdentity(data.session) || data.session.handle !== handle ||
      (data.scope !== "inclusive" && data.scope !== "own") || typeof data.tracking !== "boolean") return null
  const tools = readFigure(data.tools, data.tracking, readTools, parts => parts.some(part => part.block.calls + part.block.loads > 0))
  const team = readFigure(data.team, data.tracking, readTeam, parts => parts.some(part => part.block.entries > 0))
  if (tools === undefined || team === undefined) return null
  return { session: { handle: data.session.handle, title: data.session.title }, scope: data.scope, tracking: data.tracking, tools, team }
}

const narrow = () => typeof window.matchMedia === "function" && window.matchMedia("(max-width:1100px)").matches
const plural = (count, one, many) => count + " " + (count === 1 ? one : many)
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0

// Content added above the journal or the Plan, such as the summary at the top of the Session, must not move what the reader is
// reading, whether or not the engine anchors scrolling itself: when the page is scrolled, the entry (Timeline) or task (Plan) at the
// top of the window stays where it was. Only an entry or task the reader can actually see is an anchor: above all of them (the reader
// is still reading the summary that is about to change) nothing is held, so the viewport stays and the first figures stay in it.
// With "keepFocus" (a repaint of Session names, which can be far taller than what they replace) the control that has focus is held too when
// the reader can see it, wherever it is: the reading place first (when the window is scrolled), then the focused control's own place, held exactly
// rather than only once it has left the window, because later changes of the same reply (the records) can still move it. A control inside an
// independently scrolling container, the desktop rail, is held by scrolling that container, never the window, so the reading place does not jump.
function holdPlace(change, keepFocus) {
  const items = !el.planView.hidden ? planBoxes() : reading && !el.journalView.hidden && !el.timelinePane.hidden ? reading.items || [] : []
  const shows = item => { const box = item.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight }
  const top = node => node.getBoundingClientRect().top
  const anchor = window.scrollY > 0 ? items.find(shows) : undefined
  const seen = document.activeElement && document.activeElement !== document.body && typeof document.activeElement.getBoundingClientRect === "function" && shows(document.activeElement) ? document.activeElement : undefined
  const focus = keepFocus ? seen : undefined
  const box = focus ? scrollerOf(focus) : null
  // The control with focus, when it is wholly on screen, stays wholly on screen: holding the reading place cannot always hold it too (the page cannot scroll above its top, and a
  // change above it at the top of the page has no reading place to hold).
  const whole = seen ? !(top(seen) < 0 || seen.getBoundingClientRect().bottom > window.innerHeight) : false
  const before = { anchor: anchor ? top(anchor) : 0, focus: focus ? top(focus) : 0 }
  change()
  if (anchor) { const moved = top(anchor) - before.anchor; if (moved !== 0) window.scrollTo(0, window.scrollY + moved) }
  if (focus) {
    const moved = top(focus) - before.focus
    if (moved !== 0) {
      if (box) box.scrollTop += moved
      else if (!anchor || !shows(focus)) window.scrollTo(0, window.scrollY + moved)
    }
  }
  if (whole && seen.isConnected) reveal(seen)
}
// The nearest ancestor that scrolls on its own (an overflow of auto or scroll), or null when the window does the scrolling.
function scrollerOf(node) {
  if (typeof window.getComputedStyle !== "function") return null
  for (let at = node.parentElement; at; at = at.parentElement) {
    const flow = window.getComputedStyle(at).overflowY
    if (flow === "auto" || flow === "scroll") return at
  }
  return null
}

// Rows are shown by descending count, and equal counts keep the order the answer gave them (DS-004 "Recorded activity across the family"). Work groups
// are never re-sorted: they are shown in the order supplied.
const byCount = (rows, key) => rows.map((row, index) => [row, index]).sort((a, b) => b[0][key] - a[0][key] || a[1] - b[1]).map(entry => entry[0])

// The two qualifications of scope (BR-012): a subtotal over the Sessions Loom counted, or only the selected Session when the combined figure cannot be given.
// Neither is a statement of how many Sessions were counted, and neither says an eligible member was omitted.
const SUBTOTAL = "Subtotal · counted Sessions only"
const OWN_ONLY = "This Session only · descendant coverage unknown"
const scopeOf = answer => answer.scope === "inclusive" ? SUBTOTAL : OWN_ONLY
// A figure's partitions in words, each with its own label ("Attributed · best effort: 2; Provisional · Session attribution not established: 1"),
// never one sum. An untracked answer has one block and no label.
const partsText = (parts, text) => parts.map(part => (part.label ? part.label + ": " : "") + text(part.block)).join("; ")
const loadsText = block => plural(block.loads, "load", "loads")
const entriesText = block => plural(block.entries, "entry", "entries")

// Not counted is a state the answer gives, and it is never zero; these are its words and those of the three read failures, for each place that shows them.
const NOT_COUNTED_TOOLS = "Not counted: Loom counted no finished tool call and no skill-load receipt in this scope. That is not zero."
const NOT_COUNTED_TEAM = "Not counted: Loom counted no journal entry in this scope. That is not zero people and not a statement that nobody worked here."
const DOWN = {
  unavailable: { short: "not available", activity: "Recorded activity unavailable. That is not a statement that nothing was recorded.",
    team: "Team counts unavailable. That is not a statement that nobody worked in this Session.", records: "Recorded activity unavailable. That is not a statement that no skills were loaded." },
  // ARS-025 section 7 "Changed": the handle names a superseded lifetime. The Session view's own named return and Back to Sessions stay where they are, and
  // nothing is read again for this handle (the answer would be the same), so there is no Retry.
  changed: { short: "this view changed", activity: "This view changed. Recorded activity can't be shown for this link, and no figure or team count is shown. Go back to find this Session's current version.",
    team: "This view changed. No team counts are shown.", records: "This view changed. No recorded activity is shown." },
  read: { short: "couldn't be read", activity: "Couldn't read recorded activity.", team: "Couldn't read team counts.", records: "Couldn't read recorded activity." },
  unexpected: { short: "unexpected answer", activity: "Unexpected answer. No recorded activity is shown.", team: "Unexpected answer. No team counts are shown.", records: "Unexpected answer. No recorded activity is shown." },
}

// One recorded row of a breakdown: its name, its count and the skill-content check of Loom's own record (Included, Not included, Not checked), zeros kept.
function checkLine(check) {
  return make("p", "note", "Skill content check · Included: " + check.included + " · Not included: " + check.notIncluded + " · Not checked: " + check.notChecked)
}
function countRow(name, text, check) {
  const item = make("li", "r")
  const head = make("p", "r1")
  head.appendChild(make("bdi", "", name))
  head.appendChild(make("span", "c", text))
  item.appendChild(head)
  item.appendChild(checkLine(check))
  return item
}
function countList(title, rows, name, unit) {
  const box = make("div")
  box.appendChild(make("p", "tag", title))
  const list = make("ul", "rows")
  for (const row of byCount(rows, "count")) list.appendChild(countRow(row[name], plural(row.count, unit[0], unit[1]), row.check))
  box.appendChild(list)
  return box
}
// One recorded group, as the answer holds it: its own row even when another looks the same. The task is the recorded task node ID, the one
// identifier the answer releases, shown as written.
function groupItem(group) {
  const item = make("li", "grp")
  const work = make("p")
  if (group.work === null) work.appendChild(make("span", "", "No work shown"))
  else {
    inline(work, "Work: ", group.work.action)
    work.appendChild(make("span", "", group.work.task === null ? " · no task selected" : " · task "))
    if (group.work.task !== null) work.appendChild(make("bdi", "", group.work.task))
  }
  item.appendChild(work)
  const who = inline(make("p"), "Skill: ", group.skill)
  who.appendChild(make("span", "", " · Agent: "))
  who.appendChild(make("bdi", "", group.agent))
  item.appendChild(who)
  item.appendChild(make("p", "c", plural(group.count, "load", "loads")))
  item.appendChild(checkLine(group.check))
  return item
}
// The breakdowns of one partition of the tools figure. A partition with no load is a recorded zero and has none to list.
function loadBreakdowns(block) {
  const split = make("div", "split")
  split.appendChild(countList("Skill loads by skill", block.skills, "skill", ["load", "loads"]))
  split.appendChild(countList("Skill loads by agent", block.agents, "agent", ["load", "loads"]))
  const work = make("div")
  work.appendChild(make("p", "tag", "Skill loads by work, one row per recorded group"))
  const list = make("ul", "rows")
  for (const group of block.work) list.appendChild(groupItem(group))
  work.appendChild(list)
  split.appendChild(work)
  return split
}
// One roster row of the team: the decorative portrait or monogram, the name as recorded, and the entries Loom counted for it.
function teamRows(block) {
  const list = make("ul", "tally")
  for (const row of byCount(block.agents, "entries")) {
    const item = make("li")
    item.appendChild(portrait(row.agent))
    const who = make("span", "who")
    who.appendChild(make("bdi", "", row.agent))
    who.appendChild(make("small", "", entriesText(row)))
    item.appendChild(who)
    list.appendChild(item)
  }
  return list
}

// "kept" is what this history entry had open when it was left; a fresh arrival opens the team and the records where the supporting column is beside
// the journal and closes them where it sits above it, so the journal stays first on a narrow screen.
function renderStatistics(kept) {
  clearStatistics()
  screen.stats = { phase: "reading" }
  el.activity.hidden = false
  for (const [box, was] of [[el.stats, kept && kept.records], [el.teamBlock, kept && kept.team]]) {
    box.hidden = false
    box.open = was !== undefined ? was === true : !narrow()
  }
  paintStatistics(screen)
}

// The one live status of recorded activity: always rendered and outside the disclosures, so a read that finishes while they are closed is still
// announced, and never focused. The text is set again from empty so the same words are announced again.
function announceStatistics(text) {
  el.statsLive.textContent = ""
  el.statsLive.textContent = text
}

// The summary at the top of the Session: the Session's inclusive figures (or, when the combined figures cannot be given, its own and no more), from
// the same answer as the team and the records. It is plain text, not a live region: the one polite status (announceStatistics) is the only
// announcement, so nothing is announced twice.
function paintActivity(state) {
  // "readAt" is set only for an answer that counted something: the time the figures (the team's too) were read.
  const show = (text, className, retry, readAt) => {
    el.activityFigures.replaceChildren()
    el.activityFigures.hidden = true
    el.activityRead.hidden = !readAt
    el.activityRead.textContent = readAt ? "Read by this page at " + clock.format(readAt) + " (" + zone + "). Not updated while this page is open." : ""
    el.activityState.hidden = false
    el.activityState.className = className
    el.activityState.textContent = text
    el.activityRetry.hidden = !retry
    el.activityRetry.setAttribute("aria-disabled", retry === "busy" ? "true" : "false")
  }
  const scope = (text, limited) => { el.activityScope.hidden = !text; el.activityScope.textContent = text; el.activityLimit.hidden = !limited }
  if (state.phase === "reading") { scope("", false); show("Reading recorded activity…", "note", state.retrying ? "busy" : ""); return }
  if (state.phase === "down") { scope("", false); show(state.words.activity + (state.detail ? " " + state.detail : ""), "miss", state.words === DOWN.read || state.retry ? "ready" : ""); return }
  const answer = state.answer
  // The inclusive scope, or the own figures in its place: the combined figure is unknown then, never zero and never shown beside a descendant number.
  scope(answer.scope === "inclusive" ? "This Session and eligible descendants" : OWN_ONLY, answer.scope !== "inclusive")
  // Tools not counted is a state of its own: the team may still be counted from the same read, and then the read time is shown for it.
  if (answer.tools === null) { show(NOT_COUNTED_TOOLS, "miss", "", answer.team === null ? undefined : state.read); return }
  const rows = [["Skill loads recorded", block => block.loads], ["Finished tool calls (all tools)", block => block.calls],
    ["Skill calls completed", block => block.completed], ["Skill calls ended in error", block => block.error]]
  el.activityFigures.replaceChildren(...rows.map(([name, pick]) => {
    const row = make("div", "m")
    const term = make("dt")
    term.appendChild(make("span", "", name))
    term.appendChild(make("small", "q", scopeOf(answer)))
    row.appendChild(term)
    const value = make("dd")
    for (const part of answer.tools) {
      if (!part.label) { value.textContent = String(pick(part.block)); continue }
      const piece = make("span", "part")
      piece.appendChild(make("span", "pl", part.label + ": "))
      piece.appendChild(make("b", "", String(pick(part.block))))
      value.appendChild(piece)
    }
    row.appendChild(value)
    return row
  }))
  el.activityFigures.hidden = false
  // Zero is a recorded answer and not the absence of one: tool calls were counted and none was a successful skill load.
  el.activityState.className = "note"
  const none = answer.tools.every(part => part.block.loads === 0)
  el.activityState.hidden = !none
  el.activityState.textContent = none ? "0 recorded loads in the counted scope: Loom counted finished tool calls but no successful skill load. Skill tool calls may still have run." : ""
  el.activityRetry.hidden = true
  el.activityRead.hidden = false
  el.activityRead.textContent = "Read by this page at " + clock.format(state.read) + " (" + zone + "). Not updated while this page is open."
}

// Nothing of a Session's recorded activity stays anywhere on the page once it is left or another is entered: not a figure, a scope, a read time, a
// partition, a status or a summary, shown or hidden, so no later reader of the page (a script, a find, a screen reader) meets another Session's numbers.
function clearStatistics() {
  el.activity.hidden = true
  el.activityLimit.hidden = true
  el.activityScope.hidden = true
  el.activityScope.textContent = ""
  el.activityFigures.replaceChildren()
  el.activityFigures.hidden = true
  el.activityState.className = "note"
  el.activityState.hidden = false
  el.activityState.textContent = ""
  el.activityRead.hidden = true
  el.activityRead.textContent = ""
  el.activityRetry.hidden = true
  el.activityRetry.setAttribute("aria-disabled", "false")
  el.teamBlock.hidden = true
  el.teamSummary.textContent = "Session team"
  el.teamStatus.hidden = false
  el.teamStatus.textContent = ""
  el.teamBody.hidden = true
  el.teamScope.textContent = ""
  el.team.replaceChildren()
  el.stats.hidden = true
  el.statsSummary.textContent = "Skill-load records"
  el.statsStatus.hidden = false
  el.statsStatus.textContent = ""
  el.statsBody.hidden = true
  el.statsScope.textContent = ""
  el.statsParts.replaceChildren()
  el.statsLive.textContent = ""
}

// The Session team: recorded entries by acting agent across every page and every counted Session, never the entries loaded so far.
function paintTeam(state) {
  el.team.replaceChildren()
  el.teamBody.hidden = true
  const status = (text, short) => { el.teamStatus.hidden = false; el.teamStatus.textContent = text; el.teamSummary.textContent = "Session team · " + short }
  if (state.phase === "reading") { status("Reading recorded activity…", "reading"); return }
  if (state.phase === "down") { status(state.words.team + (state.detail ? " " + state.detail : ""), state.words.short); return }
  const answer = state.answer
  if (answer.team === null) { status(NOT_COUNTED_TEAM, "Not counted · " + (answer.scope === "own" ? OWN_ONLY : "this Session and eligible descendants")); return }
  el.teamStatus.hidden = true
  el.teamStatus.textContent = "" // hidden is not gone: no earlier status stays in the page beside the figures
  el.teamBody.hidden = false
  el.teamSummary.textContent = "Session team · Recorded entries by agent · " + partsText(answer.team, entriesText) + " · " + scopeOf(answer)
  el.teamScope.textContent = (answer.scope === "inclusive" ? "This Session and eligible descendants · " : "") + scopeOf(answer)
  for (const part of answer.team) {
    const box = make("div", "part")
    box.appendChild(make("p", "tag", (part.label || "Recorded") + ": " + entriesText(part.block)))
    if (part.block.entries > 0) box.appendChild(teamRows(part.block))
    el.team.appendChild(box)
  }
}

// The skill-load records: loads by skill, by acting agent and by recorded work, each partition reconciled on its own.
function paintRecords(state) {
  el.statsParts.replaceChildren()
  el.statsBody.hidden = true
  const status = (text, short) => { el.statsStatus.hidden = false; el.statsStatus.textContent = text; el.statsSummary.textContent = "Skill-load records · " + short }
  if (state.phase === "reading") { status("Reading recorded activity…", "reading"); return }
  if (state.phase === "down") { status(state.words.records + (state.detail ? " " + state.detail : ""), state.words.short); return }
  const answer = state.answer
  if (answer.tools === null) { status(NOT_COUNTED_TOOLS, "Not counted · " + (answer.scope === "own" ? OWN_ONLY : "this Session and eligible descendants")); return }
  el.statsStatus.hidden = true
  el.statsStatus.textContent = ""
  el.statsBody.hidden = false
  el.statsSummary.textContent = "Skill-load records · " + partsText(answer.tools, loadsText) + " · " + scopeOf(answer)
  el.statsScope.textContent = (answer.scope === "inclusive" ? "This Session and eligible descendants · " : "") + scopeOf(answer) +
    (answer.tracking ? ". Attributed and provisional figures are kept apart and never added into one figure for this Session." : "")
  for (const part of answer.tools) {
    const box = make("section", "part")
    box.appendChild(make("h3", "", (part.label || "Recorded") + ": " + loadsText(part.block)))
    if (part.block.loads > 0) box.appendChild(loadBreakdowns(part.block))
    el.statsParts.appendChild(box)
  }
}

// What the page says aloud once the read ends: the same words the summary and the closed disclosures carry, never a number without its scope.
function statisticsSpeech(state) {
  if (state.phase === "reading") return "Reading recorded activity…"
  if (state.phase === "down") return state.words.activity
  const answer = state.answer
  const scope = answer.scope === "inclusive" ? "This Session and eligible descendants. " + SUBTOTAL : "Combined figures unavailable. " + OWN_ONLY
  return "Recorded activity. " + scope + ". Skill loads recorded: " + (answer.tools === null ? "Not counted" : partsText(answer.tools, loadsText)) +
    ". Team entries: " + (answer.team === null ? "Not counted" : partsText(answer.team, entriesText)) + "."
}

// Paints one Session's recorded activity; only the Session on screen is ever painted (loadStatistics drops an answer for any other).
function paintStatistics(owner) {
  const state = owner.stats
  paintActivity(state)
  paintTeam(state)
  paintRecords(state)
  announceStatistics(statisticsSpeech(state))
  syncDesk()
}

// The read of recorded activity. "again" is the reader's Retry of a read that failed: the old words leave at once, the control stays (and keeps focus)
// while it reads, and the reader's place is held like any other change above the journal.
async function loadStatistics(owner, again) {
  if (supersededHandles.has(owner.target.handle)) { if (screen === owner && !owner.retired) supersededStatistics(owner); return }
  if (again) holdPlace(() => { owner.stats = { phase: "reading", retrying: true }; paintStatistics(owner) })
  const result = await post("/catalog/session/statistics", { handle: owner.target.handle })
  // An answer for a Session that is no longer on screen is dropped, whether another Session replaced it or the reader went back to the
  // list (retired); so is one for the same Session entered again (a later read owns the panels).
  if (screen !== owner || owner.retired || owner.superseded) return
  const read = result.status === 200 ? await withAccess(readStatistics(result, owner.target.handle)) : undefined
  if (screen !== owner || owner.retired || owner.superseded) return
  // A failed read is not an unexpected answer: the status is the host's, so a non-200 reads as one that could not be read, with Retry.
  // "retry": an access text whose section 4.1 row has a Retry control (ARS-026), which offers the read's own Retry like a failed read.
  const down = (words, detail, retry = false) => ({ phase: "down", words, detail, retry })
  const retried = again && document.activeElement === el.activityRetry
  // The reply can add a good deal above a summary the reader is on, so the control that has focus is held where it was; Retry is the exception, as it goes.
  holdPlace(() => {
    owner.stats = result.status !== 200 ? down(DOWN.read, result.status === 0 ? noAnswer(result) : "Loom answered with status " + result.status + ". " + reopen)
      : !read ? down(DOWN.unexpected, "")
      : read.unavailable ? (read.access ? down({ ...DOWN.unavailable, activity: read.access.text }, "", read.access.retry === true) : down(DOWN.unavailable, ""))
      : read.changed ? down(DOWN.changed, "")
      : { phase: "ok", read: new Date(), answer: read }
    paintStatistics(owner)
  }, document.activeElement !== el.activityRetry)
  // A retry the reader is still on keeps focus on its control, and when the control is gone (the read worked) on the summary it belonged to. That focus
  // must be seen: the page held the reader's place in the journal while the figures grew above it, so the heading can have been pushed out of the window,
  // and a focus nobody can see is no continuity. A reader who has moved on (focus is not on Retry) is never given focus or moved.
  if (retried) {
    const target = el.activityRetry.hidden ? el.activityHeading : el.activityRetry
    target.focus({ preventScroll: true })
    const box = target.getBoundingClientRect()
    if (box.top < 0 || box.bottom > window.innerHeight) window.scrollTo(0, Math.max(0, window.scrollY + box.top - 8))
  }
}
function retryStatistics() {
  const owner = screen
  if (!owner || owner.retired || !owner.stats || owner.stats.phase !== "down" || (owner.stats.words !== DOWN.read && !owner.stats.retry)) return
  void loadStatistics(owner, true)
}

// Leaving the Session view for the list or another view ends the work of recorded activity: nothing of it stays in the page and an answer still
// outstanding is dropped by loadStatistics.
function retireStatistics() {
  if (screen) screen.retired = true
  clearStatistics()
  syncDesk()
}

function enterSession(target, via, page, focusKey, kept, extra) {
  selected = target.handle
  markRail()
  // The heading names the Session by its current title: a title observed later, on any route, repaints this name in place.
  el.sessionHeading.replaceChildren(nameOf(target.handle))
  el.openStatus.hidden = true
  familyLinks = new Map()
  el.familyList.replaceChildren()
  reading = null
  // Nothing of the Timeline that was on screen stays under a view that has no history to show: a hidden list is still a list a script could read.
  el.journal.replaceChildren()
  screen = { target, pane: extra.pane, related: extra.related, panels: new Map(), saved: extra.saved }
  // The notice a Timeline can carry about itself (a later page that was interrupted, or a view that changed) belongs to the chain that was on screen.
  el.noticeBox.hidden = true
  if (page.unavailable || page.superseded) {
    el.family.hidden = true
    el.journalView.hidden = true
    el.noHistory.hidden = !!page.superseded
    paintNoHistory(page)
    el.supersededView.hidden = !page.superseded
    el.familyNote.hidden = true
  } else {
    el.noHistory.hidden = true
    el.supersededView.hidden = true
    el.journalView.hidden = false
    const chain = chainOf(page)
    if (!chain) { changed(); return }
    // "opened" is the entries on screen opened, by entry handle: the detail when it is read, null while it is still to be read.
    reading = Object.assign(chain, { target, loading: false, opened: extra.opened || new Map(), nodes: new Map(), pending: new Set(), byEntry: factsByEntry(chain) })
    el.coverageText.textContent = coverageText(page.tracking)
    // Without family navigation the Timeline still shows its calls and outcomes, and says so once, beside its heading.
    el.familyNote.hidden = page.family !== "unavailable"
    // A Session no longer in this site's scope keeps only what this instance itself recorded, and says so without saying why.
    el.scopeNote.hidden = page.scope !== "this-instance"
    el.reading.textContent = "Times are when Loom recorded each entry, shown in your time zone (" + zone + "), newest first. They are not when the work ran. " +
      "Entries and Child Session notes with the same time are marked: their relative order is unknown. Anything Loom could not place in time is listed last, under Time unknown. " +
      "Paired calls appear at their start. A call may finish after entries shown above it. " +
      "Observed entries are recorded by Loom when a tool or skill runs; reported entries are written by the agent. The name is the configured agent that ran the step."
    // DS-004 "Instance-only family navigation (O3)": a witnessed answer's links are one compact list after the loaded entries and their paging control, in the Timeline,
    // the parent first unless the named return already goes to that same parent, then the children in the order supplied. A retained answer has none. The key a return
    // keeps is the control's source, direction and destination (ARS-025 section 6); its place in the list is a search hint only.
    const here = { handle: target.handle }
    const witness = (direction, handle, hint) => ({ origin: target.handle, control: "witness", direction, target: handle, hint })
    let links = 0
    if (page.parent && !(via && via.handle === page.parent.handle)) {
      const item = document.createElement("li")
      item.appendChild(familyLink(page.parent, "parent", here, "Open parent Session", witness("parent", page.parent.handle, 0)))
      el.familyList.appendChild(item)
      links++
    }
    page.children.forEach((child, index) => {
      const item = document.createElement("li")
      item.appendChild(familyLink(child, "child:" + child.handle, here, "Open child Session · link " + (index + 1), witness("child", child.handle, index)))
      el.familyList.appendChild(item)
      links++
    })
    el.family.hidden = links === 0
    el.timeLabel.textContent = "Times in " + zone
    renderSequence(-1)
  }
  paintReturn(via, target)
  railTrip = null
  setRail(false)
  renderRelated()
  // A Session whose history is not verified here shows no counts and no team (DS-004 "First milestone"): nothing is asked about it.
  if (page.notHere) { clearStatistics(); syncDesk() } else renderStatistics(kept)
  renderViews()
  if (extra.pane === "plan") renderPlans(extra.plans || new Map(), extra.expanded)
  applyPane()
  // Reading position and focus are separate. The view is shown, the position is restored, then focus goes to the
  // invoking link (brought into view, so it is never hidden) or to the heading without moving the restored position.
  const invoker = focusKey && familyLinks.get(focusKey)
  if (kept && kept.related !== undefined && !el.related.hidden) el.related.open = kept.related
  // A fresh arrival (no saved place) starts with Coverage and limitations closed; Back, Forward and a view switch bring back what that
  // entry had. Both are set here, before the reading position is restored, because an open note moves the journal below it.
  el.limits.open = !!kept && kept.coverage === true
  show("session", null)
  // A restoration the reader has interrupted by any input since it began moves nothing: no scroll, and focus stays where they put it.
  const touched = extra.input !== undefined && extra.input !== inputs
  if (!touched) { if (extra.pane === "plan") restorePlan(kept); else restoreReading(kept) }
  // A link's target arrives focused, in view and opened; the entries the reader had opened come back opened. Reaching that
  // destination again by Back or Forward is the same continuation: focus goes to the target when the restored reading place
  // shows it, otherwise to the entry at the top of that place, never to a heading the place has scrolled out of view.
  const place = extra.arrive && !invoker && reading && extra.pane === "timeline" ? reading.occurrences.findIndex(occurrence => occurrence.type === "fact" && occurrence.fact.entry === extra.arrive) : -1
  const arrivedOccurrence = place >= 0 && reading ? reading.occurrences[place] : null
  const exactPhaseControl = arrivedOccurrence?.type === "fact" &&
    (arrivedOccurrence.fact.kind === "tool-started" || arrivedOccurrence.fact.kind === "tool-finished")
    ? reading.nodes.get(extra.arrive)?.button : undefined
  const arrived = place >= 0 && !kept ? place : -1
  if (touched) keepSight()
  else if (extra.lost) lostReturn(extra.lost, !!page.unavailable)
  else if (invoker) { invoker.focus(); if (document.activeElement !== invoker) el.sessionHeading.focus({ preventScroll: true }); else reveal(invoker) }
  else if (arrived >= 0) (exactPhaseControl || reading.items[arrived]).focus()
  else if (place >= 0) focusInView(exactPhaseControl || reading.items[place])
  // An ordinary Back or Forward (a restored place, no invoking link) with the heading scrolled out of view: focus goes to a control the
  // reader can see and the restored place does not move. Focus on an off-screen heading would be invisible.
  else if (kept && !inView(extra.pane === "plan" ? el.planHeading : el.sessionHeading) && extra.heading !== "timeline") {
    if (extra.pane === "plan") focusVisible([...screen.panels.values()].flatMap(panel => [panel.toggle, ...[...panel.details.values()].map(details => details.children[0])]).concat(planBoxes()))
    else if (reading && reading.items.length) focusInView(reading.items[Math.min(kept.index !== undefined ? kept.index : 0, reading.items.length - 1)])
    else focusVisible([])
  } else if (extra.pane === "plan") el.planHeading.focus()
  else if (extra.heading === "timeline" && kept && reading && reading.items.length && !inView(el.timelineHeading)) {
    // Choosing Timeline puts the reader back at the entry they were reading, which can be far below its heading: focus then goes
    // to that entry, on screen, and the place is not moved.
    focusInView(reading.items[Math.min(kept && kept.index !== undefined ? kept.index : 0, reading.items.length - 1)])
  // The panel's Retry read the Timeline again and it is still unavailable: focus stays on Retry while Retry is shown, so the reader can try again.
  } else if (extra.retried && page.unavailable && !el.noHistoryRetry.hidden) el.noHistoryRetry.focus()
  else if (extra.heading === "timeline") el.timelineHeading.focus(kept ? { preventScroll: true } : undefined)
  else el.sessionHeading.focus(kept ? { preventScroll: true } : undefined)
  // An unavailable Timeline says why before anything else, also when the Timeline was asked for (Reload, Retry, choosing Timeline): the reason, not "Timeline.".
  say(extra.lost ? "This view changed. Session." : "Session. " + (page.superseded ? "This view changed." : page.unavailable && extra.pane !== "plan" ? noHistorySaid(page) : extra.heading === "timeline" ? "Timeline." : extra.pane === "plan" ? planAnnouncement()
    : page.superseded ? "This view changed."
    : reading.occurrences.length === 0 ? "No records to show for this Session."
    : arrived >= 0 ? "Opened the " + KINDS.get(reading.occurrences[arrived].fact.kind)[0] + " entry."
    : (reading.facts.length === 1 ? "1 entry" : reading.facts.length + " entries") + " shown." + (reading.continuation ? " More activity is available." : "")))
  calmY = window.scrollY
  travelling = false
  if (extra.superseded) supersededStatistics(screen)  // The handle is known to be a superseded lifetime: nothing is asked about it again.
  else if (!page.notHere) void loadStatistics(screen)
  if (reading) pump(reading)
}

// The named return of a destination reached through a link: "Back to the Plan" and the other same-Session returns say what they return to and need no
// name; one that leaves the Session named by title says "Back to Session" (or "Back to the Answer entry in Session") and then the title on its own line.
// The return keeps the handle of where it leads (in history.state), never its title, and its name is repainted like every other.
function paintReturn(via, target) {
  el.ret.hidden = !via
  el.ret.replaceChildren()
  if (!via) return
  if (via.name && via.handle === target.handle) { el.ret.appendChild(make("span", "", "Back to " + via.name)); return }
  const line = make("span", "line")
  line.appendChild(nameOf(via.handle))
  el.ret.appendChild(make("span", "", "Back to " + (via.name ? via.name + " in Session" : "Session")))
  el.ret.appendChild(make("span", "", " "))
  el.ret.appendChild(line)
}

// The focused control stays when the reader can still see it; otherwise focus goes to the first entry they can see (never moving the place), else the heading in view.
function keepSight() {
  const active = document.activeElement
  if (active && active !== document.body && active.isConnected && typeof active.getClientRects === "function" && active.getClientRects().length > 0 && inView(active)) return
  if (reading && reading.items.length) { focusInView(reading.items[0]); if (document.activeElement !== el.main && document.activeElement !== document.body) return }
  // Nothing of the entries or the heading is on screen where the reader has scrolled to: the first control that is.
  const near = [...document.querySelectorAll("#view-session a[href], #view-session button, #view-session summary")].find(node => typeof node.getClientRects === "function" && node.getClientRects().length > 0 && starts(node))
  if (near) near.focus({ preventScroll: true }); else focusVisible([])
}
// The focus indicator is an outline 3px wide drawn 3px outside its control (":focus-visible" above), so it reaches 6px beyond the control's box. Every control that can take focus has that
// much "scroll-margin" (above), so a focus the browser itself scrolls to (Tab, Shift+Tab, a script's focus() and scrollIntoView alike) leaves room for the whole outline.
const RING = 6
// A focused control that fits needs its whole outline on screen, moved as little as that takes: the browser leaves one that is only partly shown where it is, and the outline would be cut.
// One taller than the window keeps the part of it the reader has (the outline runs along it) and moves only when none of it shows.
const reveal = node => {
  const box = node.getBoundingClientRect(), room = window.innerHeight
  if (box.height + 2 * RING <= room ? box.top < RING || box.bottom > room - RING : box.bottom <= 0 || box.top >= room) {
    node.scrollIntoView({ block: "nearest" })
  }
}
// The control's whole outline is on screen: what a button that keeps focus must have.
const ringed = node => { const box = node.getBoundingClientRect(); return box.top >= RING && box.bottom <= window.innerHeight - RING }
const inView = node => { const box = node.getBoundingClientRect(); return box.bottom > 0 && box.top < window.innerHeight }
const starts = node => { const top = node.getBoundingClientRect().top; return top >= 0 && top < window.innerHeight }
// Focus on a control the reader can see, without moving the reading place: the one asked for when it starts on screen, else the
// first entry that starts on screen, else the asked-for one if any of it shows (an entry taller than the screen), else the first
// that shows at all.
function focusInView(preferred) {
  const items = reading.items
  const node = starts(preferred) ? preferred : items.find(starts) || (inView(preferred) ? preferred : items.find(inView))
  if (node) node.focus({ preventScroll: true }); else focusVisible([])
}
// The first of these controls that starts on screen, else the first that shows at all, else the main region (large, so on screen
// wherever the reader is): never a heading that has scrolled away, and never moving the place.
function focusVisible(nodes) {
  const node = nodes.find(starts) || nodes.find(inView)
  if (node) node.focus({ preventScroll: true })
  else if (inView(el.sessionHeading)) el.sessionHeading.focus({ preventScroll: true })
  else el.main.focus({ preventScroll: true })
}

function make(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  // Text written by an agent or recorded from the host is isolated from its surroundings, whatever direction it runs in.
  if (className && className.split(" ").includes("text")) node.setAttribute("dir", "auto")
  if (text !== undefined) node.textContent = text
  return node
}

// "Session attribution" in visible text, beside what it qualifies and in reading order, never by colour or tooltip (DS-004 "When a Session moves or is replaced").
const labelled = (text, attribution) => {
  const line = make("p", "note", text + " · ")
  line.appendChild(make("span", "qual inline", ATTRIBUTION_TEXT.get(attribution)))
  return line
}
// The lines of one Action's state and ties (ARS-025 section 11.4). Without tracking every attribution is null and the line is the earlier one, with no label. With it,
// an Action whose ties all carry one value shows that value once, after the ties (a group that is unambiguous); otherwise each tie has its own line with its own label
// beside the tie's words, so one label never speaks for ties it does not describe.
function tieLines(action) {
  const head = "State: " + action.state + " · Tied to this Session by:"
  const values = new Set(action.ties.map(tie => tie.attribution))
  if (values.size > 1) return [make("p", "note", head)].concat(action.ties.map(tie => labelled(TIES.get(tie.tie), tie.attribution)))
  const text = head + " " + action.ties.map(tie => TIES.get(tie.tie)).join(", ")
  const [attribution] = values
  return [attribution === null ? make("p", "note", text) : labelled(text, attribution)]
}

// Related Actions (ADR-006, ARS-025 section 11): every Action Loom's records tie to this Session, in the owner's order, with its title,
// goal and state as written. An Action without a saved Plan stays listed and says so; nothing is implied from a
// Plan that is not shown. The list is in both views: it is the Session's, not a filter of the Timeline.
function relatedItem(action, index) {
  const item = make("li")
  item.setAttribute("tabindex", "-1")
  const name = make("p", "name text", action.title)
  name.setAttribute("id", "rt-" + index)
  item.appendChild(name)
  item.appendChild(make("p", "note text", "Goal: " + action.goal))
  for (const line of tieLines(action)) item.appendChild(line)
  if (action.plan.state === "saved") {
    const link = make("a", "", "View Plan · Revision " + action.plan.revision)
    link.setAttribute("id", "rl-" + index)
    link.setAttribute("aria-labelledby", "rl-" + index + " rt-" + index)
    link.href = "/"
    link.addEventListener("click", event => { event.preventDefault(); void openAction(action.handle) })
    familyLinks.set("action:" + action.handle, link)
    item.appendChild(link)
  } else item.appendChild(make("p", "note", action.plan.state === "none" ? "No saved Plan" : "Plan unavailable"))
  return item
}

function renderRelated() {
  const related = screen.related
  el.relatedNote.hidden = related.status !== "down"
  el.relatedNote.textContent = related.status === "down" ? related.text : ""
  const shown = related.status === "ok" && related.actions.length > 0
  el.related.hidden = !shown
  el.relatedList.replaceChildren()
  el.moreActions.hidden = !shown || related.continuation === null
  el.moreActions.setAttribute("aria-disabled", "false")
  if (shown) {
    const count = related.actions.length
    el.relatedSummary.textContent = "Related Actions · " + (count === 1 ? "1 Action" : count + " Actions") + (related.continuation === null ? "" : " shown")
    related.actions.forEach((action, index) => el.relatedList.appendChild(relatedItem(action, index)))
  }
  syncDesk()
}

// Plan is offered only when at least one associated Plan is readable; otherwise Timeline stands alone, with no
// disabled control, empty tab or prompt (SC-008).
function renderViews() {
  const plans = screen.related.status === "ok" && readable(screen.related).length > 0
  el.views.hidden = !plans
  familyLinks.set("view:timeline", el.goTimeline)
  familyLinks.set("view:plan", el.goPlan)
  for (const [link, pane] of [[el.goTimeline, "timeline"], [el.goPlan, "plan"]]) {
    if (screen.pane === pane) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current")
  }
}

function applyPane() {
  const plan = screen.pane === "plan"
  el.timelinePane.hidden = plan
  el.planView.hidden = !plan
}

const planAnnouncement = () => {
  const count = readable(screen.related).length
  return (count === 1 ? "Plan. 1 Plan." : "Plans by Action. " + count + " Plans.")
}

// A Plan as saved, in reading order: the hierarchy, every task's name and dependencies verbatim, each task's reported
// status and its saved details on expansion. Nothing here says a task was verified; a status is what an agent reported.
function field(label, body) {
  const box = make("div", "field")
  box.appendChild(make("p", "tag", label))
  if (typeof body === "string") box.appendChild(make("p", "text", body))
  else {
    const list = make("ul")
    for (const entry of body) list.appendChild(make("li", "text", entry))
    box.appendChild(list)
  }
  return box
}

// "key" names the task's link to its report's entry, so a return can focus it again.
function progressLines(progress, key) {
  const box = make("div")
  const line = make("p")
  line.appendChild(make("span", progress.state === "needs-reconfirmation" || progress.state === "validity-unknown" ? "status reconfirm" : "status", PROGRESS.get(progress.state)))
  if (progress.reason) line.appendChild(make("span", "note", " · Reason: " + REASONS.get(progress.reason)))
  box.appendChild(line)
  const report = progress.report
  if (report) {
    const text = (report.kind === "completion" ? "Completion" : "Reopening") + " reported by " + report.agent +
      (report.at ? ", recorded " + stamp.format(new Date(report.at)) : "") + (report.revision ? ", against Plan revision " + report.revision : "")
    // The report that decides the task's status opens its own journal entry, where the owner could establish it (ADR-007 section 4).
    if (report.entry) {
      const entry = make("p", "note")
      const open = entryLink(text, { session: report.entry.session, entry: report.entry.entry }, key, "the Plan")
      entry.appendChild(open)
      box.appendChild(entry)
    } else box.appendChild(make("p", "note", text))
    box.appendChild(make("p", "note", "Reported by the agent, not independently checked"))
  }
  return box
}

function taskBox(node, byId, panel, position, expanded) {
  const box = make("div", "task")
  // Focusable by script only (no tab stop), like a journal entry: a restored place can put focus on the task the reader was at.
  box.setAttribute("tabindex", "-1")
  panel.boxes.push(box)
  box.appendChild(make("p", "tag", NODE_KINDS.get(node.kind) + " · " + node.id))
  box.appendChild(make("p", "name text", node.title))
  if (node.progress) box.appendChild(progressLines(node.progress, "task:" + panel.action.handle + ":" + position))
  if (node.depends_on && node.depends_on.length) box.appendChild(make("p", "note text", "Depends on: " + node.depends_on.map(id => byId.get(id).title + " (" + id + ")").join("; ")))
  const fields = []
  for (const [key, label] of [["outcome", "Outcome"], ["context", "Context"]]) if (node[key]) fields.push(field(label, node[key]))
  for (const [key, label] of [["criteria", "Acceptance criteria"]]) if (node[key] && node[key].length) fields.push(field(label, node[key]))
  if (node.agent) fields.push(field("Planned agent", node.agent))
  for (const [key, label] of [["roles", "Planned roles"], ["skills", "Planned skills"]]) if (node[key] && node[key].length) fields.push(field(label, node[key]))
  if (fields.length) {
    const details = make("details")
    details.appendChild(make("summary", "", "Task details"))
    for (const part of fields) details.appendChild(part)
    // Expanding a task is not a destination, but Back brings it back: the entry keeps which ones are open.
    if (expanded.has(position)) details.open = true
    panel.details.set(position, details)
    details.addEventListener("toggle", syncSeen)
    box.appendChild(details)
  }
  return box
}

function taskTree(plan, panel, expanded) {
  const byId = new Map(plan.nodes.map(node => [node.id, node]))
  const positions = new Map(plan.nodes.map((node, index) => [node.id, index]))
  const children = new Map(), top = []
  for (const node of plan.nodes) {
    if (node.parent === undefined) top.push(node)
    else children.set(node.parent, (children.get(node.parent) || []).concat(node))
  }
  const build = nodes => {
    const list = make("ol")
    for (const node of nodes) {
      const item = make("li")
      item.appendChild(taskBox(node, byId, panel, positions.get(node.id), expanded))
      if (children.has(node.id)) item.appendChild(build(children.get(node.id)))
      list.appendChild(item)
    }
    return list
  }
  const root = build(top)
  root.className = "tasks"
  return root
}

function showPlan(panel, plan, expanded = new Set()) {
  panel.region.replaceChildren()
  panel.details = new Map()
  panel.boxes = []
  panel.region.appendChild(make("p", "note", "Revision " + plan.revision + (plan.savedBy ? " · saved by " + plan.savedBy : "")))
  if (plan.progress === "withheld") panel.region.appendChild(make("p", "note", "Progress isn't available for this Plan"))
  if (plan.nodes.length === 0) panel.region.appendChild(make("p", "notice", "No tasks in this revision"))
  else panel.region.appendChild(taskTree(plan, panel, expanded))
}

// The Plans the reader has open on this entry, with their revision and expanded task details: what Back reads again
// and checks. Only positions are kept; the text is always read again.
function syncSeen() {
  if (!screen || screen.pane !== "plan" || !validState(current)) return
  current = { ...current, seen: [...screen.panels.values()].filter(panel => panel.open && !panel.loading).map(panel =>
    [panel.action.handle, panel.action.plan.revision, [...(panel.details || [])].filter(([, details]) => details.open).map(([position]) => position)]) }
  history.replaceState(current, "")
}

function addPanel(action, plan, expanded) {
  const index = screen.panels.size
  const section = make("section", "job")
  section.setAttribute("aria-labelledby", "pt-" + index)
  section.appendChild(make("p", "tag", "Plan · Revision " + action.plan.revision))
  const title = make("h3", "text", action.title)
  title.setAttribute("id", "pt-" + index)
  section.appendChild(title)
  // The heading names the Action and the revision; beside it, in the Session's own words, how well that Action is tied to this Session (ARS-025 section 11.4). The label
  // qualifies the association, never the Plan's text or progress, and it is the Action's attribution the Plan answer must repeat (fetchPlan), so it is the same
  // whether the panel is closed or open. Without tracking there is none. The names of the heading, the link and the button do not change.
  if (action.attribution !== null) section.appendChild(make("span", "qual", ATTRIBUTION_TEXT.get(action.attribution)))
  const toggle = make("button", "quiet", "View plan · Revision " + action.plan.revision)
  toggle.setAttribute("type", "button")
  toggle.setAttribute("aria-expanded", "false")
  toggle.setAttribute("aria-controls", "pb-" + index)
  const region = make("div", "region")
  region.setAttribute("id", "pb-" + index)
  region.hidden = true
  section.appendChild(toggle)
  section.appendChild(region)
  const panel = { action, section, toggle, region, open: false, loading: false, token: 0, details: new Map(), boxes: [] }
  toggle.addEventListener("click", () => { void togglePanel(panel) })
  screen.panels.set(action.handle, panel)
  el.plans.appendChild(section)
  if (plan) { panel.open = true; toggle.setAttribute("aria-expanded", "true"); region.hidden = false; showPlan(panel, plan, expanded) }
  return panel
}

function renderPlans(plans, expanded = new Map()) {
  el.plans.replaceChildren()
  el.planStatus.hidden = true
  screen.panels = new Map()
  const list = readable(screen.related)
  el.planHeading.textContent = list.length === 1 ? "Plan" : "Plans by Action"
  el.planTime.textContent = "Times are when Loom recorded each report, shown in your time zone (" + zone + ")."
  for (const action of list) addPanel(action, plans.get(action.handle), expanded.get(action.handle) || new Set())
}

// One Plan, read fresh for an Action the list offered. It is shown only if it is that Action's saved revision as the
// list said: a Plan revised or renamed since, or no longer saved, is a different view and is never spliced in. So is one whose association with the Session reads
// differently from the list's (another attribution of the same Action): two labels for one tie would be a splice of two reads. Another tracking decision is not a different view but an
// answer the contract does not allow. The
// request names the Session by the very handle the list was read for and the Action by the handle that list issued (ARS-025 section 11.1); nothing else is sent.
// This route is title-neutral (section 1): its answer, the unavailable one included, observes no title.
async function fetchPlan(target, action, tracking) {
  const result = await post("/catalog/session/plan", { handle: target.handle, action: action.handle })
  if (result.status === 0) return { failure: "network", result }
  const answer = readPlan(result)
  if (!answer) return { failure: "bad", result }
  if (answer.unavailable) return { failure: "unavailable", result }
  if (answer.session.handle !== target.handle || answer.action.handle !== action.handle) return { failure: "bad", result }
  // The owner decides tracking once for the whole answer set, so a Plan that decides it differently from the list is not an answer of this contract (ARS-025 section 11.4).
  // That is read before the Plan's own state: a nested "unavailable" or "none" still carries the decision. Only the one top-level unavailable body, which has none, is exempt.
  if (answer.tracking !== tracking) return { failure: "bad", result }
  if (answer.state === "unavailable") return { failure: "unavailable", result }
  if (answer.state !== "saved" || answer.revision !== action.plan.revision || answer.action.title !== action.title || answer.action.attribution !== action.attribution) return { failure: "changed", result }
  return { plan: answer }
}

// What a failed Plan read says, and where the reader stands afterwards. Returns true when the page was replaced.
function planFailed(outcome, name, notice) {
  if (outcome.failure === "bad") { problem("down", "Loom gave an unexpected answer (status " + outcome.result.status + ")."); return true }
  if (outcome.failure === "changed") { changed(); return true }
  notice.textContent = outcome.failure === "network" ? "Couldn't open " + name + ". " + noAnswer(outcome.result)
    : name + " isn't available right now. That is not a statement that it has no tasks."
  notice.hidden = false
  say(notice.textContent)
  return false
}

async function togglePanel(panel) {
  if (!screen || screen.pane !== "plan") return
  if (panel.open) {
    panel.token++
    panel.open = false
    panel.loading = false
    panel.toggle.setAttribute("aria-expanded", "false")
    panel.region.hidden = true
    panel.region.replaceChildren()
    panel.boxes = []
    syncSeen()
    return
  }
  const mine = ++panel.token, owner = screen, gen = nav
  panel.open = true
  panel.loading = true
  panel.toggle.setAttribute("aria-expanded", "true")
  panel.region.hidden = false
  panel.region.setAttribute("aria-busy", "true")
  panel.region.replaceChildren(make("p", "note", "Loading Plan…"))
  el.planStatus.hidden = true
  say("Loading Plan…")
  const outcome = await fetchPlan(owner.target, panel.action, owner.related.tracking)
  if (gen !== nav || screen !== owner || panel.token !== mine) return
  panel.loading = false
  panel.region.removeAttribute("aria-busy")
  if (outcome.plan) {
    showPlan(panel, outcome.plan)
    syncSeen()
    say("Plan opened. Revision " + outcome.plan.revision + ", " + (outcome.plan.nodes.length === 0 ? "no tasks." : outcome.plan.nodes.length === 1 ? "1 task." : outcome.plan.nodes.length + " tasks."))
    return
  }
  panel.open = false
  panel.toggle.setAttribute("aria-expanded", "false")
  panel.region.hidden = true
  panel.region.replaceChildren()
  if (planFailed(outcome, "this Plan", el.planStatus)) return
  panel.toggle.focus()
}

// The Session read again as far as the reader had read it, which is how every view of it is redisplayed (DS-004: eligibility is
// rechecked before anything is shown again): the journal from its first page until the last recorded time the reader had reached is
// covered with all the entries that share it, and the Actions as far as they had been loaded. Work committed into that range
// meanwhile appears in place; a range that cannot be reached again is the changed view. Returns { page, related, interrupted, fresh, fallback } or exactly one of
// { gone }, { changed }, { superseded } (the handle is known to be a superseded lifetime: nothing was asked), { network: the failed answer } and { down: the text to say }. "noJournal": the reader's view had no
// journal, so a journal that is still unavailable is not a change.
async function rereadSession(target, state, mine, noJournal, rk) {
  if (supersededHandles.has(target.handle)) return { superseded: true }  // Nothing is asked: the Session is shown as the changed view, with its way back.
  const answer = await post("/catalog/session/timeline", { handle: target.handle }, journalFor(target.handle))
  const first = await withAccess(readJournal(answer))
  if (mine !== nav) return { gone: true }
  if (answer.status === 0) return { network: answer }
  // A first page is never "interrupted". A superseded lifetime on a return is shown as such; anywhere else it is the changed view.
  if (!first || first.interrupted || (!first.unavailable && !first.superseded && !journalFor(target.handle)(first))) return { changed: true }
  if (first.superseded) { if (!rk) return { changed: true } }
  // A Session whose history is not verified here (the closed history-unavailable body) answers the same way for as long as it is the same lifetime, so a Back or Forward to
  // it is not a change; a replacement is "changed" or superseded, never this. Any other unavailable journal on a restore is still the changed view.
  else if (first.unavailable && !first.notHere && !noJournal && !rk) return { changed: true, access: first.access }
  let page = first, interrupted = false, fresh = false, fallback = false, restarts = 0
  if (!first.unavailable && !first.superseded) {
    if (rk && (rk.control === "witness") !== (first.scope === "this-instance")) {
      // The origin now answers in the other scope: no control of the key's source can be in it, so the search ends here, with this first page as the Session's fresh view
      // (ARS-025 section 6). A witness control is likewise looked for in a first page only, and no later page is read for it.
      fresh = true
    } else if (rk && rk.control === "witness") page = first
    else {
      // A return finds its own control, by identity, as far as the chain goes (the hint does not choose it); every other restore reads on to the occurrence the reader had reached.
      const had = reach.get(state.id)
      // A witnessed chain is read to the time it had reached, and the end of the chain also ends that read (ARS-025 section 4.2), so it is lenient like a return.
      page = await readThrough(target, first, readDone(state.through || "", had, rk), mine, !!rk || first.scope === "this-instance")
      if (page === "gone") return { gone: true }
      if (page.access) return { changed: true, access: page.access }
      // A search that meets a changed lifetime or a page that does not continue the chain ends as "no match", not as a catalog failure (ARS-025 section 6).
      if (page === "changed") { if (!rk) return { changed: true }; page = { superseded: true } }
      else if (page.interrupted === true && page.chain) { interrupted = true; restarts = page.restarts; page = page.chain }
      else if (page.fallback) { if (!rk) return { changed: true }; page = page.fallback; fresh = true; fallback = true }
    }
  }
  if (first.superseded || page.superseded) return { page, related: noRelated() }
  const { related, found } = await readRelated(target, (reach.get(state.id) || { actions: 0 }).actions)
  if (mine !== nav) return { gone: true }
  if (!related) return { down: "Loom gave an unexpected answer (status " + found.status + ")." }
  if (related.status === "changed") return { changed: true }
  return { page, related, interrupted, fresh, fallback, restarts }
}

// Where a return's control is in a chain, by the identity the return key holds (ARS-025 section 6), or -1. A call is its entry handle with the
// child it reported, its outcome and attribution; a note is its child with its attribution. A rename alone is not a change, a replacement child has a
// new handle, and no position ever stands in for a match.
function locate(chain, rk) {
  // A witness control matches only a witnessed answer's own links (they come on its first page only); a retained note or reported recipient never stands in for it, nor it for them.
  if (rk.control === "witness") return chain.scope !== "this-instance" ? -1 : rk.direction === "parent" ? (chain.parent && chain.parent.handle === rk.target ? 0 : -1) : chain.children.findIndex(child => child.handle === rk.target)
  if (chain.scope !== "retained") return -1
  return chain.occurrences.findIndex(occurrence => rk.control === "note"
    ? occurrence.type === "note" && occurrence.child.handle === rk.child && occurrence.attribution === rk.attribution
    : occurrence.type === "fact" && occurrence.fact.entry === rk.entry && !!occurrence.fact.dispatch && !!occurrence.fact.dispatch.recipient &&
      occurrence.fact.dispatch.recipient.handle === rk.child && occurrence.fact.dispatch.outcome === rk.outcome && occurrence.attribution === rk.attribution)
}
const returnControl = rk => rk.control === "witness" ? (rk.direction === "parent" ? "parent" : "child:" + rk.target) : rk.control === "note" ? "note:" + rk.child : "recipient:" + rk.entry
// The return key a history entry holds, only if it is exactly the key of ARS-025 section 6 for this Session: "parent" names the Session whose Timeline held a retained
// control, "origin" the one whose witness list held a witness control.
function returnKeyOfState(state) {
  const rk = state.rk
  if (!isObject(rk) || !Number.isInteger(rk.hint) || rk.hint < 0 || rk.hint > MAX_JOURNAL + 2000) return null
  if (rk.control === "witness") {
    return inOrder(rk, ["origin", "control", "direction", "target", "hint"]) && rk.origin === state.handle && (rk.direction === "parent" || rk.direction === "child") &&
      typeof rk.target === "string" && HANDLE.test(rk.target) ? rk : null
  }
  if (rk.parent !== state.handle || typeof rk.child !== "string" || !HANDLE.test(rk.child) || !(rk.attribution === null || ATTRIBUTIONS.includes(rk.attribution))) return null
  if (rk.control === "note") return inOrder(rk, ["parent", "control", "child", "attribution", "hint"]) ? rk : null
  return rk.control === "recipient" && inOrder(rk, ["parent", "control", "entry", "child", "outcome", "attribution", "hint"]) && typeof rk.entry === "string" && ENTRY.test(rk.entry) &&
    (rk.outcome === null || rk.outcome === "completed" || rk.outcome === "error") ? rk : null
}
// A return whose control is no longer in the Timeline (a replaced child, a changed call, a shorter chain, another scope). The reader is told, and focus goes to a
// control of the same entry when the entry is still there (a reported recipient's call), otherwise to the Timeline view control: never to a neighbouring child or a
// substitute for the lost control.
function lostReturn(rk, unavailable) {
  // The origin itself is unavailable: nothing of it survives, and the way out is Back to Sessions.
  if (unavailable) { el.back.focus(); return }
  let near
  if (rk.control === "recipient" && reading) {
    const index = reading.occurrences.findIndex(occurrence => occurrence.type === "fact" && occurrence.fact.entry === rk.entry)
    const item = index >= 0 ? reading.items[index] : undefined
    if (item) near = controlsIn(item).find(node => { node.focus(); return document.activeElement === node })
    if (near) reveal(near)
  }
  if (!near) (el.views.hidden ? el.timelineHeading : el.goTimeline).focus()
}
// The controls of one Timeline entry, in reading order: its child control, then its disclosure.
const controlsIn = item => item.descendants ? item.descendants().filter(node => node.tag === "a" || node.tag === "button") : [...item.querySelectorAll("a, button")]

// The entries the reader had opened, read again, which is how they are redisplayed. Those the reader needs first are read before
// the view is shown: the one holding the invoking link ("focusKey" names it), then the ones nearest the reading place ("near", an
// index into the facts), at most EAGER in all, POOL at a time. The rest are shown opened and read afterwards the same way (pump).
// Every one is a single request, and none is dropped: a handle the journal read does not hold is the changed view. Returns
// { opened: a Map of handle to detail, null where it is still to be read } or one of { gone }, { changed }, { superseded }, { network }, { down }.
// "superseded" is the entry route's own {"status":"changed"} (ARS-025 section 4.4): the Session's lifetime was replaced, so the Session is shown as
// the Timeline's changed view with its named return and Back to Sessions. "changed" is every other loss, the page-level state. A network or
// unexpected answer outranks both, and an unavailable one outranks "superseded".
async function readOpened(target, page, wanted, near, focusKey, mine) {
  const place = new Map(page.unavailable || page.superseded ? [] : page.occurrences.flatMap((occurrence, index) => occurrence.type === "fact" && occurrence.fact.entry !== undefined ? [[occurrence.fact.entry, index]] : []))
  if (wanted.some(entry => !place.has(entry))) return { changed: true }
  const holder = focusKey && focusKey.startsWith("entry:") ? focusKey.slice(6, focusKey.indexOf(">")) : ""
  const eager = wanted.filter(entry => entry === holder).concat(wanted.filter(entry => entry !== holder)
    .sort((a, b) => Math.abs(place.get(a) - near) - Math.abs(place.get(b) - near))).slice(0, EAGER)
  const read = new Map()
  let next = 0
  const worker = async () => { while (next < eager.length && !supersededHandles.has(target.handle)) { const entry = eager[next++]; read.set(entry, await fetchEntry(target, entry, page.occurrences[place.get(entry)].fact)) } }
  await Promise.all(Array.from({ length: Math.min(POOL, eager.length) }, worker))
  if (mine !== nav) return { gone: true }
  const missing = [...read.values()].filter(outcome => !outcome.detail)
  const first = failure => missing.find(outcome => outcome.failure === failure)
  if (first("network")) return { network: first("network").result }
  if (first("bad")) return { down: "Loom gave an unexpected answer (status " + first("bad").result.status + ")." }
  if (missing.some(outcome => outcome.failure !== "changed")) return { changed: true, access: (missing.find(outcome => outcome.access) || {}).access || null }
  // Reads still queued when one said "changed" were never sent: the lifetime is superseded whether or not every one of them was answered.
  if (missing.length || supersededHandles.has(target.handle)) return { superseded: true }
  return { opened: new Map(wanted.map(entry => [entry, read.has(entry) ? read.get(entry).detail : null])) }
}

// A Plan view or Timeline view is a retraceable destination (DS-004): a new history entry on the same Session. The
// entry before it is the one it was reached from, so Back returns there with the invoking control focused, and a
// named return leaves the whole run of views at once.
function viewEntry(pane, seen) {
  return { ...current, n: current.n + 1, from: "session", focus: "", id: ++ids, switchedFrom: current.id, hops: (current.hops || 0) + 1, pane, seen, arrived: "" }
}

async function switchPane(pane, key, only) {
  if (busy || !validState(current) || current.view !== "session" || !screen || screen.pane === pane) return
  const mine = ++nav
  const owner = screen, target = screen.target
  if (pane === "timeline") {
    // The Timeline is read again, never shown from what was on screen before the Plan: what the reader had read and opened is
    // redisplayed only if it is still eligible, and is otherwise the changed view.
    say("Opening Timeline…")
    const saved = screen.saved
    const refuse = (text, link) => { el.openStatus.textContent = text; el.openStatus.hidden = false; say(text); const anchor = familyLinks.get(link); if (anchor) anchor.focus() }
    const read = await rereadSession(target, current, mine, !reading)
    if (mine !== nav || screen !== owner || read.gone) return
    if (read.changed) { changed(read.access); return }
    if (read.down) { problem("down", read.down); return }
    if (read.network) { refuse("Couldn't open the Timeline. " + noAnswer(read.network), key); return }
    // A handle already known to be superseded is not read at all.
    const opened = read.superseded ? { superseded: true } : await readOpened(target, read.page, current.open, saved && saved.index !== undefined ? saved.index : 0, "", mine)
    if (mine !== nav || screen !== owner || opened.gone) return
    if (opened.changed) { changed(opened.access); return }
    if (opened.down) { problem("down", opened.down); return }
    if (opened.network) { refuse("Couldn't open the Timeline. " + noAnswer(opened.network), key); return }
    // The entry route said this Session's handle names a superseded lifetime: the Timeline view is the changed view, in the same place a first page that
    // said so is shown, and nothing is asked about the handle again.
    const replaced = !!opened.superseded
    savePosition()
    history.replaceState({ ...current, focus: key }, "")
    if (!replaced) screen.related = read.related
    current = viewEntry("timeline", [])
    if (replaced) current = { ...current, open: [], through: "" }
    history.pushState(current, "")
    el.openStatus.hidden = true
    enterSession(target, current.via || null, replaced ? { superseded: true } : read.page, "", replaced ? undefined : saved, { pane: "timeline", related: replaced ? noRelated() : read.related, opened: replaced ? new Map() : opened.opened, heading: "timeline", superseded: replaced })
    return
  }
  say("Opening Plans…")
  const { related, found } = await readRelated(target, owner.related.actions.length)
  if (mine !== nav || screen !== owner) return
  if (!related) { problem("down", "Loom gave an unexpected answer (status " + found.status + ")."); return }
  if (related.status === "changed") { changed(); return }
  if (found.status === 0) {
    el.openStatus.textContent = "Couldn't open Plans. " + noAnswer(found)
    el.openStatus.hidden = false
    say(el.openStatus.textContent)
    const link = familyLinks.get(key); if (link) link.focus()
    return
  }
  const plans = readable(related)
  // Plan was offered, and is not any more: that is the changed view, never an empty Plan.
  if (related.status !== "ok" || plans.length === 0 || (only && !plans.some(action => action.handle === only))) { changed(); return }
  // One Plan opens directly; several stay collapsed, except the one an Action link named.
  const open = only ? plans.filter(action => action.handle === only) : plans.length === 1 ? plans : []
  const fetched = await Promise.all(open.map(action => fetchPlan(target, action, related.tracking)))
  if (mine !== nav || screen !== owner) return
  const failure = fetched.find(outcome => !outcome.plan)
  if (failure) {
    if (!planFailed(failure, "the Plan", el.openStatus)) { const link = familyLinks.get(key); if (link) link.focus() }
    return
  }
  el.openStatus.hidden = true
  const opened = new Map(open.map((action, index) => [action.handle, fetched[index].plan]))
  savePosition()
  history.replaceState({ ...current, focus: key }, "")
  current = viewEntry("plan", open.map(action => [action.handle, action.plan.revision, []]))
  history.pushState(current, "")
  screen.related = related
  screen.pane = "plan"
  familyLinks = new Map([...familyLinks].filter(([name]) => !name.startsWith("action:")))
  renderRelated()
  renderViews()
  renderPlans(opened)
  applyPane()
  show("session", null)
  const panel = only && screen.panels.get(only)
  if (panel) panel.toggle.focus(); else el.planHeading.focus()
  say("Session. " + planAnnouncement())
}

// A Related Actions link: open that Action's Plan, as a new view when the Timeline is showing, in place when the
// Plan view already is. Neither chooses a Plan for the reader or hides the others.
async function openAction(handle) {
  if (!screen) return
  if (screen.pane === "timeline") { await switchPane("plan", "action:" + handle, handle); return }
  const panel = screen.panels.get(handle)
  if (!panel) return
  if (!panel.open) await togglePanel(panel)
  panel.toggle.focus()
}

async function moreRelated() {
  const owner = screen
  if (!owner || owner.related.status !== "ok" || owner.related.loading || owner.related.continuation === null || !validState(current)) return
  const related = owner.related, gen = nav
  related.loading = true
  el.moreActions.setAttribute("aria-disabled", "true")
  say("Loading more Actions…")
  const found = await post("/catalog/session/actions", { handle: owner.target.handle, continuation: related.continuation })
  if (gen !== nav || screen !== owner) return
  related.loading = false
  el.moreActions.setAttribute("aria-disabled", "false")
  if (found.status === 0) {
    el.openStatus.textContent = "Couldn't load more Actions. " + noAnswer(found); el.openStatus.hidden = false
    say(el.openStatus.textContent)
    el.moreActions.focus()
    return
  }
  const answer = readActions(found)
  if (!answer) { problem("down", "Loom gave an unexpected answer (status " + found.status + ")."); return }
  const known = new Set(related.actions.map(action => action.handle))
  if (answer.unavailable || answer.session.handle !== owner.target.handle) { changed(); return }
  if (answer.tracking !== related.tracking) { problem("down", "Loom gave an unexpected answer (status " + found.status + ")."); return }
  if (answer.actions.some(action => known.has(action.handle))) { changed(); return }
  el.openStatus.hidden = true
  const before = related.actions.length
  related.actions = related.actions.concat(answer.actions)
  related.continuation = answer.continuation
  familyLinks = new Map([...familyLinks].filter(([name]) => !name.startsWith("action:")))
  renderRelated()
  renderViews()
  if (owner.pane === "plan") for (const action of answer.actions) if (action.plan.state === "saved") addPanel(action, undefined)
  const items = [...el.relatedList.children]
  if (items[before]) items[before].focus(); else el.moreActions.focus()
  say(answer.actions.length === 1 ? "1 more Action added." : answer.actions.length + " more Actions added.")
}

// The Timeline's own notice: a later page that was interrupted (Retry posts the same continuation, the rows shown stay) or a view that changed (Reload reads a
// fresh first page; nothing of the old chain stays). One element, one action at a time; it never moves focus by itself.
function timelineNotice(text, label, action) {
  el.noticeText.textContent = text
  el.noticeAction.textContent = label
  el.noticeBox.hidden = false
  noticeAction = action
  say(text)
}
let noticeAction = null
// The Session answered a continuation in the other scope and the chain began again: its family links come on a first read, so a first read is offered.
const offerReload = () => timelineNotice("This view changed. Reload the Timeline for this Session's family links.", "Reload Timeline", reload)

// The chain on screen ends: its rows and notes leave the page together, so nothing of a superseded account is shown beside what replaces it.
function endChain() {
  reading = null
  el.journal.replaceChildren()
  el.journalView.hidden = true
  el.familyNote.hidden = true
  el.family.hidden = true
  el.familyList.replaceChildren()
  for (const key of [...familyLinks.keys()]) if (key.startsWith("note:") || key.startsWith("recipient:") || key === "parent" || key.startsWith("child:")) familyLinks.delete(key)
  if (validState(current) && current.view === "session") { current = { ...current, through: "", open: [], arrived: "" }; history.replaceState(current, "") }
}

// The entry handle of the finish that stands in a row of its own and holds focus (the focus is anywhere inside that row), or "".
function finishWithFocus(owner) {
  const active = document.activeElement
  const index = active && owner.items ? owner.items.findIndex(item => item && item.contains(active)) : -1
  const occurrence = index >= 0 ? owner.occurrences[index] : undefined
  return occurrence && occurrence.type === "fact" && occurrence.fact.kind === "tool-finished" && !(owner.absorbed && owner.absorbed.has(occurrence.fact.entry)) ? occurrence.fact.entry : ""
}

// What holds focus at the moment a page replaces the rows, which is after the answer arrived and not when the page was asked for (ARS-025 section 3.1 rules 2 and 3):
// the continuation control, or the finish whose own row it is.
const focusAtTurnover = owner => ({ more: document.activeElement === el.more, finish: finishWithFocus(owner) })

// A search that was interrupted and resumes (a return to a control, or an entry link): after a page was added, found ends it, a chain that ended without the target is
// the lost control, and otherwise the next page is read. "restarts" is how many fresh first pages the search has already used.
function seekStep(owner) {
  const seeking = owner.seeking
  const entry = seeking.entry !== undefined
  if (entry ? owner.entries.has(seeking.entry) : locate(owner, seeking.rk) >= 0) {
    owner.seeking = undefined
    if (entry) {
      // The entry the link names arrives opened, focused and announced, as it does when the first read finds it (the reader's own input since then keeps their place).
      current = { ...current, open: [seeking.entry], arrived: seeking.entry, through: throughOf(owner) }
      history.replaceState(current, "")
      enterSession(owner.target, current.via || null, owner, "", undefined, { pane: "timeline", related: screen.related, opened: new Map([[seeking.entry, null]]), arrive: seeking.entry, input: seeking.input })
    } else {
      const link = inputs === seeking.input ? familyLinks.get(returnControl(seeking.rk)) : undefined
      if (link) link.focus(); else keepSight()
      say("Found the place you came from.")
    }
  } else if (owner.continuation !== null) { void more() }
  else {
    owner.seeking = undefined
    if (entry) { changed(); return }
    if (inputs === seeking.input) lostReturn(seeking.rk); else keepSight()
    say("This view changed.")
  }
}

// The owner answered a resumed search's continuation "changed" (a related row was added inside what was read): the cursor and the rows it belongs to are no longer a
// consistent account, so they leave the page at once and nothing on it can ask for that cursor again. The search then starts again from a fresh first page, which takes a new
// upper edge, with the same target. This restart is charged to the bound when it is issued, not when it is answered, and it is the only one in flight: while it is pending
// the page has no continuation control, and an answer that is not a valid first page of the same scope ends the search as the changed view.
async function restartSeeking(owner, mine) {
  const target = owner.target, seeking = { ...owner.seeking, restarts: owner.seeking.restarts + 1 }
  const accepts = journalFor(target.handle)
  const held = el.journal.contains(document.activeElement) || document.activeElement === el.more
  endChain()
  if (held) el.timelineHeading.focus()
  say("This view changed. Looking again from the latest activity…")
  const answer = await post("/catalog/session/timeline", { handle: target.handle }, accepts)
  if (mine !== nav) return
  const fresh = answer.status === 0 ? null : await withAccess(readJournal(answer))
  if (mine !== nav) return
  const usable = fresh && !fresh.interrupted && !fresh.unavailable && !fresh.superseded && accepts(fresh) && fresh.scope === owner.scope
  if (!usable) {
    timelineNotice(answer.status === 0 ? "Couldn't read the Timeline again. " + noAnswer(answer) : "This view changed. Reload the current version.", "Reload", reload)
    el.noticeAction.focus()
    return
  }
  current = { ...current, through: throughOf(fresh), open: [], arrived: "" }
  history.replaceState(current, "")
  enterSession(target, current.via || null, fresh, "", undefined, { pane: "timeline", related: screen.related, opened: new Map(), input: seeking.input })
  if (!reading) return
  reading.seeking = seeking
  seekStep(reading)
}

async function more() {
  if (!reading || reading.loading || reading.continuation === null || !validState(current)) return
  const owner = reading, target = reading.target, requested = reading.continuation
  const input = inputs   // the press that asked for this page; anything after it is the reader going elsewhere
  const mine = ++nav
  owner.loading = true
  el.more.setAttribute("aria-disabled", "true")
  el.noticeBox.hidden = true
  say("Loading older activity…")
  // Any scope's answer for this Session is an answer to this request: a retained chain can be replaced by a witnessed first page (ARS-025 section 4.1).
  const accepts = journalFor(target.handle)
  const result = await post("/catalog/session/timeline", { handle: target.handle, continuation: requested }, accepts)
  if (mine !== nav) return
  owner.loading = false
  el.more.setAttribute("aria-disabled", "false")
  if (result.status === 0) {
    el.openStatus.textContent = "Couldn't load older activity. " + noAnswer(result); el.openStatus.hidden = false
    say(el.openStatus.textContent)
    el.more.focus()
    return
  }
  const page = await withAccess(readJournal(result))
  if (mine !== nav) return
  if (!page) { problem("down", "Loom gave an unexpected answer (status " + result.status + ")."); return }
  el.openStatus.hidden = true
  // The owner could not decide just now (ARS-023 B8, transient): the rows shown are still what they were, and Retry asks for the same continuation.
  if (page.interrupted) { timelineNotice("Loading older activity was interrupted. The activity already shown is unchanged.", "Retry", more); if (!owner.seeking) el.noticeAction.focus(); return }
  // A known loss clears the superseded content: unavailable ends the chain, and a changed view or a page that does not continue it is read again from its first page.
  if (page.unavailable) { endChain(); paintNoHistory(page); el.noHistory.hidden = false; say(noHistorySaid(page)); el.timelineHeading.focus(); return }
  // A resumed search met the owner's "changed": it starts again from a fresh first page while it has restarts left (ARS-025 section 6), keeping its target.
  if (page.superseded && owner.seeking && owner.seeking.restarts < SEARCH_RESTARTS) { await restartSeeking(owner, mine); return }
  const sameScope = !page.superseded && page.scope === owner.scope
  if (page.superseded || !accepts(page) || (!sameScope && !(owner.scope === "retained" && page.scope === "this-instance")) || (sameScope && (page.occurrences.length === 0 && page.continuation !== null))) {
    if (!page.superseded && !accepts(page)) { changed(); return }
    endChain()
    timelineNotice("This view changed. Reload the current version.", "Reload", reload)
    el.noticeAction.focus()
    return
  }
  if (!sameScope) {
    // A retained chain answered by a witnessed body: the retained rows are discarded and this is the first page of a witnessed chain (a fresh fallback).
    current = { ...current, through: throughOf(page), open: [], arrived: "" }
    history.replaceState(current, "")
    enterSession(owner.target, current.via || null, page, "", undefined, { pane: "timeline", related: screen.related, opened: new Map(), heading: "timeline", input })
    // A continuation's answer carries no family links (they come on a first read only), and "no links" is not "no children": the old chain and its links are gone, and
    // a fresh first read is offered (DS-004 O3).
    if (page.scope === "this-instance") { offerReload(); if (inputs === input) el.noticeAction.focus() }
    return
  }
  const start = owner.occurrences.length
  if (!grow(owner, page)) {
    endChain()
    timelineNotice("This view changed. Reload the current version.", "Reload", reload)
    el.noticeAction.focus()
    return
  }
  for (const fact of page.occurrences.flatMap(occurrence => occurrence.type === "fact" ? [occurrence.fact] : [])) if (fact.entry !== undefined) owner.byEntry.set(fact.entry, fact)
  // Remember how far this destination has been read, so Back or a named return can bring the same range back.
  current = { ...current, through: throughOf(owner) }
  history.replaceState(current, "")
  // Where focus is now, at the render that replaces the rows, not when the page was asked for: the reader may have moved while it was loading (ARS-025 section 3.1).
  const held = focusAtTurnover(owner), absorbedBefore = new Set(owner.absorbed)
  const first = renderSequence(start)
  // A return whose search was interrupted goes on with this page: the control it names is focused when found, unless the reader has acted since, and a chain that ends
  // without it is the lost control.
  if (owner.seeking) { seekStep(owner); return }
  // Focus after an appended page (ARS-025 section 3.1), the first rule that matches (rule 1, a search, returned above):
  // 2. focus was in a finish's own row and this page moved that finish into its call: its Finish details control, in the call;
  // 3. the continuation control had focus and another page remains: it stays there;
  // 4. the page added a new visible row (a call whose start is on this page counts, even if its finish came earlier): the first one, in display order;
  // 5. no new row, because every occurrence of the page went into calls shown earlier: More while the chain continues, and when it has ended the call that took the page's first finish, else the heading.
  const movedFinish = held.finish && owner.absorbed.has(held.finish) && !absorbedBefore.has(held.finish) ? owner.nodes.get(held.finish) : undefined
  if (movedFinish) movedFinish.button.focus()
  else if (held.more && owner.continuation !== null) el.more.focus()
  else if (first) first.focus()
  else if (owner.continuation !== null) el.more.focus()
  else {
    const taken = owner.occurrences.findIndex((occurrence, index) => index >= start && occurrence.type === "fact" && owner.absorbed.has(occurrence.fact.entry))
    if (taken >= 0 && owner.items[taken]) owner.items[taken].focus(); else el.sessionHeading.focus()
  }
  const facts = page.occurrences.filter(occurrence => occurrence.type === "fact").length, notes = page.occurrences.length - facts
  say((facts === 1 ? "1 older entry" : facts + " older entries") + (notes ? " and " + (notes === 1 ? "1 Child Session note" : notes + " Child Session notes") : "") + " added." + (owner.continuation ? " More activity is available." : ""))
}

// "Reload the current version": the Timeline of this Session read again from its first page, nothing kept of the chain that changed. The answer is a first page
// like any other (a superseded lifetime or an unavailable history is shown as such).
// "retried": the panel's own Retry asked (el.noHistoryRetry), so focus stays on it while the Timeline is still unavailable.
async function reload(retried = false) {
  if (busy || !screen || !validState(current) || current.view !== "session") return
  const target = screen.target, mine = ++nav
  const input = inputs   // the press on Reload Timeline; focus and scroll that follow the answer are the reader's only until they act
  say("Reloading the Timeline…")
  const result = await post("/catalog/session/timeline", { handle: target.handle }, journalFor(target.handle))
  if (mine !== nav) return
  if (result.status === 0) { timelineNotice("Couldn't reload the Timeline. " + noAnswer(result), "Reload", reload); if (inputs === input) el.noticeAction.focus(); return }
  const page = await withAccess(readJournal(result))
  if (mine !== nav) return
  if (!page || page.interrupted || (!page.unavailable && !page.superseded && !journalFor(target.handle)(page))) { problem("down", "Loom gave an unexpected answer (status " + result.status + ")."); return }
  current = { ...current, through: page.occurrences ? throughOf(page) : "", open: [], arrived: "" }
  history.replaceState(current, "")
  enterSession(target, current.via || null, page, "", undefined, { pane: "timeline", related: screen.related, opened: new Map(), heading: "timeline", input, retried })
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
  // A page turn navigates to the list, not to a root (DS-004 "Root order and refresh"): focus goes to the first directory button, or to the Sessions heading
  // when the page has none. Every group starts as it was left this visit, so no link is assumed visible.
  ;(railGroups.length ? railGroups[0].button : views.list[1]).focus()
}

// "Refresh Sessions" (DS-004 "Root order and refresh"): the first page of this project's roots is read again and the rail's pages are replaced together. Focus stays on
// the button, the Session being read stays where it is, and the status is title-free. A failed read changes nothing and can be tried again with the same button.
let railRead = 0
// Refresh Sessions does not move the page: the button the reader pressed stays where they see it, with its focus ring, while the rows below it change. (A reading pane that
// sits below the narrow list is pushed down by them, and is where it was once the list is closed again.)
async function refreshRail() {
  if (busy || !validState(current)) return
  const mine = ++railRead
  el.refresh.setAttribute("aria-disabled", "true")
  el.railStatus.textContent = "Reading Sessions…"
  say("Reading Sessions…")
  const result = await post("/catalog/sessions", {})
  if (mine !== railRead) return
  el.refresh.setAttribute("aria-disabled", "false")
  const page = result.status === 0 ? null : readPage(result)
  if (!page || page.unavailable) {
    el.railStatus.textContent = "Couldn't refresh Sessions. Use Refresh Sessions to try again."
    say(el.railStatus.textContent)
    return
  }
  model = { ...page, rows: page.rows.map(row => ({ handle: row.handle, group: row.group })) }
  renderRows()
  el.railStatus.textContent = "Sessions refreshed."
  el.prev.hidden = true
  el.next.hidden = !page.continuation
  const first = { cont: null, trail: [] }
  current = current.view === "list" ? { ...current, ...first } : { ...current, list: first }
  history.replaceState(current, "")
  if (current.view === "list") el.coverage.textContent = describe(page, { trail: [] })
  say("Sessions refreshed. " + describe(page, { trail: [] }))
}

async function restart() {
  if (busy) return
  const state = listState((validState(current) ? current.n : 0) + 1, null, [], "")
  selected = ""
  if (!await loadList(state, "", true)) return
  current = state
  history.pushState(state, "")
}

// A Session whose handle names a superseded lifetime (the entry route said so, now or earlier on this page) is shown as the Timeline's changed view with the history
// entry's own named return and Back to Sessions. No Plan, Action or entry of it comes back, nothing is asked about it, and the history entry stops remembering them.
function restoreSuperseded(target, state) {
  current = { ...state, pane: "timeline", seen: [], open: [], through: "", arrived: "" }
  history.replaceState(current, "")
  enterSession(target, state.via || null, { superseded: true }, "", undefined, { pane: "timeline", related: noRelated(), opened: new Map(), superseded: true })
}

// Back, Forward and restored pages: every destination is read again, so
// eligibility is rechecked before anything is redisplayed.
async function restore(state) {
  const input = inputs
  nav++
  if (!validState(state)) { changed(); return }
  // Navigation intent: this is a RETURN (the invoking control is focused) only when the entry being left is the one this
  // entry opened. Arriving from the Sessions list or by a Forward is ordinary: the reading position decides, not focus.
  const departing = current
  // A view change is a return the same way: leaving a view for the entry that opened it puts focus on the view link.
  const returning = !!departing && departing.view === "session" && !!state.id && (departing.openedFrom === state.id || departing.switchedFrom === state.id)
  current = state
  const base = position(state)
  const handle = state.view === "session" ? state.handle : ""
  selected = handle
  const ok = await loadList(listState(state.n, base.cont, base.trail, state.focus), handle ? "" : state.focus, true)
  if (!ok || !handle) return
  const mine = ++nav
  const target = { handle }
  let kept = positions.get(state.id)
  // Bring back the range the reader had read here, and the Actions: the whole Session is read again, so work committed meanwhile
  // appears in place with its ties marked, and every continuation is also checked by the owner against what this read has
  // consumed, so nothing is skipped or spliced. A range that cannot be reached again is the changed view.
  // A return to a child's parent carries the key of the control the reader used (ARS-025 section 6); the chain is read until that control is found, by identity.
  const rk = returning ? returnKeyOfState(state) : null
  const read = await rereadSession(target, state, mine, false, rk)
  if (read.gone) return
  if (read.network) { changed(); return }
  if (read.changed) { changed(read.access); return }
  if (read.down) { problem("down", read.down); return }
  if (read.superseded) { restoreSuperseded(target, state); return }
  const { page, related, interrupted, fresh, fallback, restarts } = read
  // A Session that answers in another scope starts a fresh chain: nothing of the old reading place or open entries is carried over to it.
  if (fresh) kept = undefined
  // The control is where its identity says, or this view changed: the reader is told and focus goes to the nearest surviving control, never to a substitute.
  const found = rk && !page.unavailable && !page.superseded ? locate(page, rk) : -1
  // A search that was interrupted has not failed: the control may be on a page not read yet.
  const lost = rk && found < 0 && !interrupted ? rk : undefined
  // A Plan view comes back only if every Plan the reader had open is still listed at the revision they read, and each is read
  // again; otherwise it is the changed view, not a different Plan.
  const plans = new Map(), expanded = new Map()
  if (state.pane === "plan") {
    const offered = new Map(readable(related).map(action => [action.handle, action]))
    if (offered.size === 0 || state.seen.some(([name, revision]) => !offered.has(name) || offered.get(name).plan.revision !== revision)) { changed(); return }
    const fetched = await Promise.all(state.seen.map(([name]) => fetchPlan(target, offered.get(name), related.tracking)))
    if (mine !== nav) return
    const failure = fetched.find(outcome => !outcome.plan)
    if (failure) { if (failure.failure === "network") problem("down", noAnswer(failure.result)); else if (failure.failure === "bad") problem("down", "Loom gave an unexpected answer (status " + failure.result.status + ")."); else changed(); return }
    // Each Plan is the same revision the reader had open, read again. Only then are the task details they had expanded
    // opened again, and only in tasks that are there to open.
    state.seen.forEach(([name, , details], index) => { plans.set(name, fetched[index].plan); expanded.set(name, new Set(details)) })
  }
  // The entries the reader had opened come back opened, each read again: a row that is gone from what was read, or that the owner
  // no longer opens, is the changed view rather than a different entry.
  const focusKey = rk ? (found >= 0 ? returnControl(rk) : "") : returning ? state.focus : ""
  const opened = await readOpened(target, page, page.superseded || fresh ? [] : state.open, kept && kept.index !== undefined ? kept.index : 0, focusKey, mine)
  if (opened.gone) return
  if (opened.changed) { changed(opened.access); return }
  if (opened.network) { problem("down", noAnswer(opened.network)); return }
  if (opened.down) { problem("down", opened.down); return }
  if (opened.superseded) { restoreSuperseded(target, state); return }
  // The Plan view is a different place from the Timeline it was reached from. Where the reader was reading that Timeline stays with
  // the history entry it was left as (the one this view was switched from), so it comes back when Timeline is chosen again.
  const saved = state.pane === "plan" ? positions.get(state.switchedFrom) : undefined
  enterSession(target, state.via || null, page, focusKey, kept, { pane: state.pane, related, plans, expanded, opened: opened.opened, arrive: state.arrived || undefined, saved, lost, input })
  // An interrupted reread keeps what it read, the Timeline says so, and Retry asks for the same continuation (ARS-023 B8); a return resumes its search with the page that follows.
  if (interrupted && reading) {
    if (rk) reading.seeking = { rk, input, restarts }
    timelineNotice("Loading older activity was interrupted. The activity already shown is unchanged.", "Retry", more)
    return
  }
  // The answer to a continuation carries no family links (they come on a first read only), and "no links" is not "no children": a fresh first read is offered.
  if (fallback && reading) offerReload()
  // What was accepted is now the boundary this entry has: Back, then Forward or any later return, reads to it and not to a range that has since shrunk or changed scope.
  if (mine === nav && (reading || page.unavailable || page.superseded)) {
    current = { ...current, through: reading ? throughOf(reading) : "", ...(fresh ? { open: [], arrived: "" } : {}) }
    history.replaceState(current, "")
    reach.set(current.id, reachOf(reading, related.actions.length))
  }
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
el.refresh.addEventListener("click", () => { void refreshRail() })
el.back.addEventListener("click", event => { event.preventDefault(); void goBack() })
// Only offered when this Session was opened from another one, whose entry is the previous destination.
// The named return leaves every view of this Session at once: the Session it came from is just before the first of them.
el.ret.addEventListener("click", event => { event.preventDefault(); if (validState(current) && current.view === "session" && current.via) history.go(-1 - (current.hops || 0)) })
el.more.addEventListener("click", () => { void more() })
el.noHistoryRetry.addEventListener("click", () => { void reload(true) })
// Retry belongs to the search it resumes: the press that asks for it is not input that ends the search; anything after it is.
el.noticeAction.addEventListener("click", () => { if (reading && reading.seeking) reading.seeking.input = inputs; if (noticeAction) void noticeAction() })
el.moreActions.addEventListener("click", () => { void moreRelated() })
el.goTimeline.addEventListener("click", event => { event.preventDefault(); void switchPane("timeline", "view:timeline") })
el.goPlan.addEventListener("click", event => { event.preventDefault(); void switchPane("plan", "view:plan") })
el.activityRetry.addEventListener("click", () => { if (el.activityRetry.getAttribute("aria-disabled") !== "true") retryStatistics() })
// Deliberate reader input ends the wait of a return that is still reading the records, so focus is never pulled back to the link after
// the reader has scrolled, pressed a key or pointed somewhere. The page's own scrolling is not input and does not.
for (const type of ["wheel", "touchstart", "keydown", "pointerdown", "mousedown"]) window.addEventListener(type, () => { inputs++ }, { capture: true, passive: true })
el.browse.addEventListener("click", () => {
  const opening = el.rail.classList.contains("collapsed")
  if (opening) railTrip = startRailTrip()
  setRail(opening)
  if (!opening) endRailTrip()
})
views.session[0].addEventListener("focusin", event => { if (!travelling) paneFocus = event.target })
window.addEventListener("scroll", trackReading, { passive: true })
window.addEventListener("keydown", event => {
  if (event.key === "Tab") travelling = event.shiftKey
  else if (event.key === "Home") travelling = true
  else if (event.key !== "Shift" && event.key !== "Control" && event.key !== "Alt" && event.key !== "Meta") travelling = false
}, { capture: true, passive: true })
for (const type of ["wheel", "touchstart", "pointerdown"]) window.addEventListener(type, () => { travelling = false }, { capture: true, passive: true })
// DS-004 "First milestone": from the heading of a Session whose history is not verified here and which was opened from the rail (no named return above it),
// Shift+Tab reaches Back to Sessions, which sits after the hidden history in reading order. Every other heading keeps the browser's own order.
el.sessionHeading.addEventListener("keydown", event => {
  if (event.key === "Tab" && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && el.ret.hidden && !el.noHistory.hidden && el.noHistoryHeading.textContent === NOT_HERE) {
    event.preventDefault()
    el.back.focus()
  }
})
$("skip").addEventListener("click", event => { event.preventDefault(); el.main.focus() })
// The departing entry is still on screen when the browser reports a Back or Forward, so its reading position is saved first.
window.addEventListener("popstate", event => { savePosition(); void restore(event.state) })
window.addEventListener("pageshow", event => { if (event.persisted) void restore(history.state) })

window.addEventListener("resize", fitRail)
// A heading's shortening depends on the rail's width, which changes with the window, with larger text, and when Browse Sessions opens the rail (it has no width while hidden).
window.addEventListener("resize", relabelOnWidth)
if (typeof ResizeObserver === "function") new ResizeObserver(relabelOnWidth).observe(el.list)
// Escape dismisses the path preview that is showing, without moving focus or the pointer (DS-004 "Check the full path"); it is shown again only after both have left.
window.addEventListener("keydown", event => {
  if (event.key !== "Escape") return
  for (const section of railGroups) if (section.directory && section.peeking) touch(section, { dismissed: true })
})
window.addEventListener("scroll", fitRail, { passive: true })
$("rail").addEventListener("scroll", () => { for (const section of railGroups) if (section.directory) placePreview(section) }, { passive: true })
if (typeof ResizeObserver === "function") new ResizeObserver(fitRail).observe($("masthead"), { box: "border-box" })  // its padding counts: it is the masthead's whole height that the rail must clear
fitRail()

// The page restores the reading position itself, from the entry it saved; the browser's own guess is not applied.
try { history.scrollRestoration = "manual" } catch (error) { /* Older browsers keep their own restoration. */ }
current = listState(0, null, [], "")
history.replaceState(current, "")
void loadList(current, "", false)
})()
`

const mark = `<svg viewBox="0 0 40 40" aria-hidden="true"><path fill="none" stroke="#a8d6bc" stroke-width="5" d="M4 4v21q0 10 10 10h21M13 4v19q0 3 4 3h18M22 4v13h13"/><path fill="none" stroke="#edaf77" stroke-width="5" d="M4 9h21q7 0 7 8v19M22 23v13M13 29v7"/></svg>`

// DS-004 "First milestone: finding a Session versus reading its history": the rail's scope line, word for word. Finding a Session is not the same as reading its history here.
const scope = "Which Sessions you can find does not depend on which project started first. Which histories you can read here may differ."
// ADR-007 section 5: the one fixed coverage note, identical for every Session. Its last four sentences are DS-004 "Isolated Part A"'s fixed
// passage: no dispatch prompt, no subagent return, no link from a call to a child Session, and what a host status does not say.
const coverage = coverageFor(false)
// ADR-007: for a Session that is no longer in this site's scope, only what this instance itself recorded is shown. No reason is named.
const fallback = "Showing only what this OpenCode instance itself recorded for this Session."
// ADR-006: Actions and saved Plans come from Loom's own records for this Session, not from the witnessed journal.
const actionsNote = "Actions Loom's records tie directly to this Session. An Action's state is a label recorded for it, not proof of delivery."
// The visible qualification beside the Coverage and limitations disclosure; the disclosure holds the one fixed ADR-007 section 5 note.
const qualification = "Loom's own records, newest first. Times are when Loom recorded each entry, not when the work ran. The records can be incomplete."
const planNote = "Intended work, as saved. Completion reports are not independent verification."
// ARS-020 "What a reader may be told": the fixed words of the skill-load records, shown unchanged and always visible. The sentence
// about work-less groups is this page's own and follows the work sentence.
const statsNoteLoads = "Counts are Loom's records of completed native skill tool calls that returned skill text. A load is not proof that the skill was applied."
const statsNoteWork = "Work is the Action and task selected in the Session when the call started. A row with no work shown is not a statement that none was selected, and rows that look alike can be different work; they are not merged."
// BR-012 "What numbers mean": a number describes Loom's eligible recorded facts; Not counted, unavailable and a Session below this one that was not counted are never zero.
const activityNote = "Loom's eligible recorded facts, not all activity that occurred. A load is not proof the skill was applied. Not counted and unavailable are not zero, and no descendant counted does not mean there are none."
// DS-004 "Team": recorded entries by agent across every page and counted Session, never a roster of configured agents, and a portrait is not evidence of a role.
const teamNote = "Entries, not people. An agent called Agent is an unattributed group, not one person. Not everyone configured is listed. A portrait is not proof of a role or authority."

// The study's five flat-vector portraits (docs/design/prototypes/loom-ltd.html), as local, decorative SVG symbols. A portrait is only
// ever drawn for an agent whose configured name is exactly one of these five; anyone else gets a neutral monogram (DESIGN.md).
const portraits: ReadonlyArray<readonly [string, string, string, string, string, string]> = [
  ["general", "#c5d7e3", "#25465f", "#ad6541", "#392a25", "M14 30Q8 4 35 9L49 5Q58 19 49 31L44 20Q32 27 19 20Z"],
  ["coder", "#a9d7c4", "#216d5b", "#f1bc8e", "#522d25", "M13 42Q3 12 23 10Q48 1 52 24L53 48H42L45 28L32 17L18 28L22 46Z"],
  ["reviewer", "#efcf92", "#8d531c", "#8b5034", "#211f25", "M12 31Q4 23 11 17Q9 8 20 8Q26 0 33 6Q44 1 47 11Q59 12 52 25L48 32L44 22Q31 27 19 22L16 34Z"],
  ["debugger", "#edbba2", "#a4442a", "#ebad83", "#a34926", "M14 29Q8 17 20 8L23 12L36 3L36 9L49 6Q56 19 48 32L43 20L18 23Z"],
  ["researcher", "#d6c9e6", "#664b85", "#c7895b", "#302b38", "M13 37Q6 22 17 13Q12 2 30 2Q47 2 43 13Q57 18 49 38L44 24L24 17L18 27Z"],
]
const sprite = `<svg class="sprite" aria-hidden="true" focusable="false">${portraits.map(([name, field, shirt, skin, hair, style], index) =>
  `<symbol id="p-${name}" viewBox="0 0 64 64"><rect width="64" height="64" fill="${field}"/><path fill="${shirt}" d="M4 64Q8 46 32 46T60 64"/><path fill="${skin}" d="M26 38H38V51Q32 57 26 51Z"/>` +
  `<ellipse fill="${skin}" cx="32" cy="29" rx="17" ry="19"/><path fill="${hair}" d="${style}"/>` +
  (name === "debugger" ? `<path fill="${hair}" d="M16 31Q31 49 48 31Q48 51 32 50T16 31"/>` : "") +
  `<g fill="#17232c"><circle cx="25" cy="30" r="1.7"/><circle cx="39" cy="30" r="1.7"/></g><g stroke="#252938" stroke-width="1.4" fill="none"><path d="M28 38q4 4 9 0"/>` +
  ([0, 2, 4].includes(index) ? `<circle cx="24" cy="30" r="6"/><circle cx="40" cy="30" r="6"/><path d="M30 30h4"/>` : "") + `</g>` +
  (name === "general" ? `<path fill="white" d="M25 47L32 54L39 47L42 50L32 64L22 50Z"/>` : "") + `</symbol>`).join("")}</svg>`

const body = `<a class="skip" id="skip" href="#main">Skip to Sessions</a>
${sprite}
<header id="masthead">
<div class="logo">${mark}Loom Ltd.</div><span class="descriptor">Engineering journal</span>
</header>
<div class="shell">
<nav class="rail" id="rail" aria-label="Project and Sessions">
<button type="button" class="browse quiet" id="browse" aria-expanded="true" aria-controls="rail-body">Browse Sessions</button>
<div class="rail-body" id="rail-body">
<p class="label">Project</p>
<ul><li><a href="/" id="project" aria-current="page">Current project</a></li></ul>
<p class="label">Sessions</p>
<p class="note">Top-level only. Find child Sessions in the parent's Timeline.</p>
<p class="note">This list may be incomplete. Refresh to check for changes.</p>
<p><button type="button" class="quiet" id="rail-refresh" aria-disabled="false">Refresh Sessions</button></p>
<p class="note" id="rail-status"></p>
<div id="sessions" aria-busy="true"></div>
<div class="pager"><button type="button" class="quiet" id="prev" aria-disabled="false" hidden>Previous Sessions</button><button type="button" class="quiet" id="next" aria-disabled="false" hidden>More Sessions</button></div>
</div>
</nav>
<main id="main" tabindex="-1">
<p id="announce" class="sr" role="status"></p>
<p id="stats-live" class="sr" role="status"></p>
<noscript><p class="notice warn">The Session list needs JavaScript. Turn it on for this page, then reload.</p></noscript>
<section id="view-list" aria-labelledby="h-list">
<p class="label">Local only · read-only</p>
<h1 id="h-list" tabindex="-1">Sessions</h1>
<p class="intro">Choose a Session from the list. ${scope}</p>
<p id="list-status" class="notice">Loading Sessions…</p>
<p id="coverage" class="note"></p>
</section>
<section id="view-session" aria-labelledby="h-session" hidden>
<a href="/" id="return" class="return" hidden></a>
<p class="label">Session</p>
<h1 id="h-session" tabindex="-1"></h1>
<p class="note">${scope}</p>
<p id="open-status" class="notice warn" role="status" hidden></p>
<section id="activity" class="activity" aria-labelledby="h-activity" hidden>
<h2 id="h-activity" tabindex="-1">Recorded activity</h2>
<p id="activity-limit" class="miss" hidden>Combined figures unavailable</p>
<p id="activity-scope" class="label" hidden></p>
<dl id="activity-figures" hidden></dl>
<p id="activity-state" class="note"></p>
<p id="activity-read" class="note" hidden></p>
<p class="more"><button type="button" class="quiet" id="activity-retry" aria-disabled="false" hidden>Retry</button></p>
<p class="note">${activityNote}</p>
</section>
<nav id="views" class="views" aria-label="Session views" hidden><a href="/" id="go-timeline">Timeline</a><a href="/" id="go-plan">Plan</a></nav>
<div class="columns solo" id="columns">
<aside class="desk" id="desk" aria-label="Session team, skill-load records and related Actions" hidden>
<details id="team-block" class="stats" hidden>
<summary id="team-summary">Session team</summary>
<p class="note" id="team-status">Reading recorded activity…</p>
<div id="team-body" hidden>
<p class="note" id="team-scope"></p>
<div id="team"></div>
<p class="note">${teamNote}</p>
</div>
</details>
<p id="related-note" class="notice" hidden></p>
<details id="related" class="related" hidden>
<summary id="related-summary"></summary>
<p class="note">${actionsNote}</p>
<ul id="related-list"></ul>
<p class="more"><button type="button" class="quiet" id="more-actions" aria-disabled="false" hidden>Show more Actions</button></p>
</details>
<details id="stats" class="stats" hidden>
<summary id="stats-summary">Skill-load records</summary>
<p class="note" id="stats-status">Reading recorded activity…</p>
<div id="stats-body" hidden>
<p class="note" id="stats-scope"></p>
<div id="stats-parts"></div>
<div class="notes">
<p class="note">${statsNoteLoads}</p>
<p class="note">${statsNoteWork}</p>
</div>
</div>
</details>
</aside>
<div class="stream">
<div id="timeline-pane">
<div class="jhead"><h2 class="view" id="h-timeline" tabindex="-1">Timeline</h2><p class="note" id="family-note" hidden>Child Session navigation unavailable</p><span class="label" id="time-label"></span></div>
<div class="notice warn jnote" id="timeline-notice" hidden><p id="timeline-notice-text" role="status"></p><button type="button" class="quiet" id="timeline-notice-action"></button></div>
<div id="journal-view" hidden>
<p class="notice" id="scope-note" hidden>${fallback}</p>
<p class="lead">${qualification}</p>
<details class="coverage" id="coverage-limits">
<summary>Coverage and limitations</summary>
<p class="note" id="coverage-text">${coverage}</p>
<p class="note" id="reading-note"></p>
</details>
<div id="journal"></div>
<div class="paper" id="journal-empty" hidden><h2 class="doc">No records to show</h2><p>Loom has no records it can show for this Session. That is not a statement that nothing happened here.</p></div>
<p class="more"><button type="button" class="quiet" id="more" aria-disabled="false" hidden>Show older activity</button></p>
<section id="family" class="family" aria-labelledby="h-family" hidden>
<h2 class="day" id="h-family">Family links · time unknown</h2>
<p class="note">Family relationship only. These links don't identify a dispatch.</p>
<ul id="family-list"></ul>
</section>
</div>
<div class="paper" id="journal-changed" hidden><h2 class="doc">This view changed</h2><p>This Session has changed since this link was made, so its history can't be shown here. Go back to find its current version.</p></div>
<div class="paper" id="journal-unavailable" hidden><h2 class="doc" id="journal-unavailable-heading">History isn't available for this Session right now</h2><p id="journal-unavailable-text">Loom can't show this Session's activity. That is not a statement that nothing was recorded, and nothing here changes it.</p><div class="actions"><button type="button" class="quiet" id="journal-unavailable-retry" hidden>Retry</button></div></div>
</div>
<div id="plan-view" hidden>
<h2 class="view" id="h-plan" tabindex="-1"></h2>
<p class="note">${planNote}</p>
<p class="note" id="plan-time"></p>
<p id="plan-status" class="notice warn" role="status" hidden></p>
<div id="plans"></div>
</div>
</div>
</div>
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
