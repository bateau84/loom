import { open } from "node:fs/promises"
import { validateModelRouting } from "./model-routing.js"
import { admitConfigLoad, checkConfigCancellation } from "./config-admission.js"
import { constants, type BigIntStats } from "node:fs"
import { TextDecoder } from "node:util"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { parseEvaluatorMethod, parseEvaluatorPolicy, type EvaluatorMethodManifest, type EvaluatorPolicyRef } from "./evaluator-method.js"

export type Reasoning = "low" | "medium" | "high"
export type WorkloadTier = "standard" | "advanced" | "frontier"
export type WorkloadTierPolicy = { modelClass: string; reasoning: Reasoning }
export type WorkloadTierOverrides = Partial<Record<"advanced" | "frontier", WorkloadTierPolicy>>
export type AgentConfig = { roles: string[]; description?: string; enabled: boolean; modelClass?: string; reasoning?: Reasoning;
  minimumTier?: WorkloadTier; workloadTiers?: WorkloadTierOverrides }
export type RoleConfig = { description?: string; instructions?: string; modelClass?: string; reasoning?: Reasoning;
  minimumTier?: WorkloadTier; workloadTiers?: WorkloadTierOverrides }
export type ModelClassConfig = { models: string[] }
export type ModelRoutingConfig = { enabled: boolean; defaultClass?: string; defaultReasoning: Reasoning; paidFallback: boolean; providerOrder: string[] }
export type IncrementalInterpretationConfig = { enabled: boolean; method: EvaluatorMethodManifest | null; budget_policy: EvaluatorPolicyRef | null;
  min_sources: number; max_age_ms: number; min_interval_ms: number }
export type LearningConfig = { incremental_enabled: boolean; max_sources: number; coalesce_ms: number; interpretation: IncrementalInterpretationConfig }
export type Config = {
  resources?: ResourcePolicy
  version: 1
  agents: Record<string, AgentConfig>
  roles: Record<string, RoleConfig>
  instructions: { enabled: boolean; max_chars: number }
  context: { max_chars: number }
  ledger: { capture: "automatic" | "off" }
  learning: LearningConfig
  modelRouting: ModelRoutingConfig
  modelClasses: Record<string, ModelClassConfig>
  modelAliases: Record<string, Record<string, string>>
}
export type ConfigSnapshot = { config: Config; sources: string[]; errors: string[] }
export type Decoder = (text: string) => unknown
const forbidden = new Set(["__proto__", "prototype", "constructor"])
const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,99}$/
export const defaults = (): Config => ({
  version: 1, agents: {}, roles: {},
  instructions: { enabled: true, max_chars: 6000 },
  context: { max_chars: 16000 }, ledger: { capture: "automatic" },
  learning: { incremental_enabled: true, max_sources: 128, coalesce_ms: 250,
    interpretation: { enabled: false, method: null, budget_policy: null, min_sources: 16, max_age_ms: 60000, min_interval_ms: 60000 } },
  modelRouting: { enabled: false, defaultReasoning: "medium", paidFallback: false, providerOrder: [] },
  modelClasses: {}, modelAliases: {},
})

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path} must be a mapping`)
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) throw new Error(`${path} must be a plain mapping`)
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, allowed: string[], path: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key) || forbidden.has(key)) throw new Error(`Unknown setting: ${path}.${key}`)
}
function text(value: unknown, path: string, max = 4000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`${path} must be non-empty text, at most ${max} characters`)
  return value.trim()
}
function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${path} must be true or false`)
  return value
}
function integer(value: unknown, path: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new Error(`${path} must be an integer from ${min} to ${max}`)
  return Number(value)
}
function reasoning(value: unknown, path: string): Reasoning {
  if (value !== "low" && value !== "medium" && value !== "high") throw new Error(`${path} must be low, medium or high`)
  return value
}
function workloadTier(value: unknown, path: string): WorkloadTier {
  if (value !== "standard" && value !== "advanced" && value !== "frontier")
    throw new Error(`${path} must be standard, advanced or frontier`)
  return value
}

/** Each advanced tier is complete; null removes an override without disabling inherited roles. */
function mergeWorkloadTiers(
  previous: WorkloadTierOverrides | undefined, raw: unknown, path: string,
): WorkloadTierOverrides {
  const mapping = object(raw, path)
  keys(mapping, ["advanced", "frontier"], path)
  const next = { ...previous }
  for (const [tier, value] of Object.entries(mapping)) {
    if (value === null) { delete next[tier as keyof WorkloadTierOverrides]; continue }
    const item = object(value, `${path}.${tier}`)
    keys(item, ["model-class", "reasoning"], `${path}.${tier}`)
    if (item["model-class"] === undefined || item.reasoning === undefined)
      throw new Error(`${path}.${tier} requires model-class and reasoning`)
    next[tier as keyof WorkloadTierOverrides] = {
      modelClass: name(text(item["model-class"], `${path}.${tier}.model-class`, 100), "model-class"),
      reasoning: reasoning(item.reasoning, `${path}.${tier}.reasoning`),
    }
  }
  return next
}

function modelID(value: unknown, path: string): string {
  const id = text(value, path, 160)
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:/@+-]*$/.test(id) || forbidden.has(id)) throw new Error(`Invalid model ID at ${path}`)
  return id
}
function name(value: string, path: string) {
  if (!NAME.test(value) || forbidden.has(value)) throw new Error(`Invalid name at ${path}`)
  return value
}

export type ResourcePolicy = {
  enabled: boolean
  cpu: number
  memory: string
  defaults: { cpu: number; memory: string; duration: string }
  allowExclusive: boolean
  allowUnlimited: boolean
  startGrace: string
}

function memoryMiB(value: string): number {
  const match = /^([1-9][0-9]{0,7})(MiB|GiB)$/.exec(value)
  if (!match) throw new Error("resources memory must be a positive whole number of MiB or GiB")
  return Number(match[1]) * (match[2] === "GiB" ? 1024 : 1)
}

function duration(value: string, path: string) {
  if (!/^[1-9][0-9]{0,7}[smh]$/.test(value)) throw new Error(path + " requires a positive interval such as 30m")
}

function mergeResources(previous: ResourcePolicy | undefined, raw: unknown, global: boolean): ResourcePolicy | undefined {
  const v = object(raw, "resources")
  keys(v, global ? ["enabled", "capacity", "defaults", "reservations"] : ["defaults"], "resources")
  const enabled = global ? bool(v.enabled ?? false, "resources.enabled") : previous?.enabled === true
  const capacity = object(global ? v.capacity ?? {} : {}, "resources.capacity")
  keys(capacity, ["cpu", "memory"], "resources.capacity")
  const rules = object(v.reservations ?? {}, "resources.reservations")
  keys(rules, ["allow-exclusive", "allow-unlimited", "start-grace"], "resources.reservations")
  const d = object(v.defaults ?? {}, "resources.defaults")
  keys(d, ["cpu", "memory", "duration"], "resources.defaults")
  for (const mapping of [v, capacity, rules, d]) {
    if (Object.values(mapping).some(value => value === null)) throw new Error("resources settings cannot be null")
  }
  const base = global ? undefined : previous
  const cpu = capacity.cpu ?? base?.cpu
  const memory = capacity.memory ?? base?.memory
  if (enabled && (cpu === undefined || memory === undefined))
    throw new Error("Enabled resources require global resources.capacity.cpu and resources.capacity.memory")
  const maxCpu = cpu === undefined ? undefined : integer(cpu, "resources.capacity.cpu", 1, 100000)
  const cap = memory === undefined ? undefined : text(memory, "resources.capacity.memory")
  const maximum = cap === undefined ? undefined : memoryMiB(cap)
  const allowExclusive = bool(rules["allow-exclusive"] ?? base?.allowExclusive ?? false, "resources.reservations.allow-exclusive")
  const allowUnlimited = bool(rules["allow-unlimited"] ?? base?.allowUnlimited ?? false, "resources.reservations.allow-unlimited")
  const startGrace = text(rules["start-grace"] ?? base?.startGrace ?? "2m", "resources.reservations.start-grace")
  const requestCpu = integer(d.cpu ?? base?.defaults.cpu ?? 1, "resources.defaults.cpu", 1, 100000)
  const requestDuration = text(d.duration ?? base?.defaults.duration ?? "30m", "resources.defaults.duration")
  const requestMemory = d.memory ?? base?.defaults.memory
  const requested = requestMemory === undefined ? undefined : text(requestMemory, "resources.defaults.memory")
  if (requested !== undefined) memoryMiB(requested)
  duration(startGrace, "resources.reservations.start-grace")
  if (requestDuration !== "unlimited") duration(requestDuration, "resources.defaults.duration")
  else if (enabled && !allowUnlimited) throw new Error("resources.defaults.duration requires allow-unlimited")
  // A shared project's defaults remain inert on machines without an enabled pool.
  if (!enabled || maxCpu === undefined || cap === undefined || maximum === undefined) return
  const defaultMemory = requested ?? Math.max(1, Math.floor(maximum / 2)) + "MiB"
  const amount = memoryMiB(defaultMemory)
  if (requestCpu > maxCpu || amount > maximum)
    throw new Error("resources.defaults exceeds the global capacity")
  if (!allowExclusive && requestCpu === maxCpu && amount === maximum)
    throw new Error("Full-pool defaults require resources.reservations.allow-exclusive")
  return {
    enabled, cpu: maxCpu, memory: cap, allowExclusive, allowUnlimited, startGrace,
    defaults: { cpu: requestCpu, memory: defaultMemory, duration: requestDuration },
  }
}

/** Merge mappings; replace lists. null removes an inherited agent or custom role. */
export function mergeConfig(base: Config, input: unknown, globalLayer = false): Config {
  const out = structuredClone(base)
  if (input === null || input === undefined) return out
  const v = object(input, "loom")
  keys(v, ["version", "resources", "agents", "roles", "instructions", "context", "ledger", "learning", "model-routing", "model-classes", "model-aliases"], "loom")
  if (v.version !== undefined && v.version !== 1) throw new Error("Unsupported .loom.yaml version (expected 1)")
  if (v.resources !== undefined) {
    const policy = mergeResources(out.resources, v.resources, globalLayer)
    if (policy) out.resources = policy
    else delete out.resources
  }
  if (v.agents !== undefined) {
    const agents = object(v.agents, "agents")
    if (Object.keys(agents).length > 200) throw new Error("At most 200 agents may be configured")
    for (const [id, raw] of Object.entries(agents)) {
      name(id, "agents")
      if (raw === null) { delete out.agents[id]; continue }
      const a = object(raw, `agents.${id}`)
      keys(a, ["roles", "description", "enabled", "model-class", "reasoning", "minimum-tier", "workload-tiers"], `agents.${id}`)
      const old = out.agents[id] ?? { roles: [], enabled: true }
      let roles = old.roles
      if (a.roles !== undefined) {
        if (!Array.isArray(a.roles) || a.roles.length > 20) throw new Error(`agents.${id}.roles must be a list of at most 20 roles`)
        roles = [...new Set(a.roles.map(r => name(text(r, "role", 100), "role")))]
      }
      out.agents[id] = {
        ...old, roles,
        ...(a.description === undefined ? {} : { description: text(a.description, "description", 1000) }),
        ...(a.enabled === undefined ? {} : { enabled: bool(a.enabled, "enabled") }),
        ...(a["model-class"] === undefined ? {} : { modelClass: name(text(a["model-class"], "model-class", 100), "model-class") }),
        ...(a.reasoning === undefined ? {} : { reasoning: reasoning(a.reasoning, `agents.${id}.reasoning`) }),
        ...(a["minimum-tier"] === undefined ? {} : { minimumTier: workloadTier(a["minimum-tier"], `agents.${id}.minimum-tier`) }),
        ...(a["workload-tiers"] === undefined ? {} : { workloadTiers: mergeWorkloadTiers(old.workloadTiers, a["workload-tiers"], `agents.${id}.workload-tiers`) }),
      }
    }
  }
  if (v.roles !== undefined) {
    const roles = object(v.roles, "roles")
    if (Object.keys(roles).length > 100) throw new Error("At most 100 custom roles may be configured")
    for (const [id, raw] of Object.entries(roles)) {
      name(id, "roles")
      if (raw === null) { delete out.roles[id]; continue }
      const r = object(raw, `roles.${id}`)
      keys(r, ["description", "instructions", "model-class", "reasoning", "minimum-tier", "workload-tiers"], `roles.${id}`)
      const previous = out.roles[id] ?? {}
      out.roles[id] = {
        ...previous,
        ...(r.description === undefined ? {} : { description: text(r.description, "role description", 1000) }),
        ...(r.instructions === undefined ? {} : { instructions: text(r.instructions, "role instructions") }),
        ...(r["model-class"] === undefined ? {} : { modelClass: name(text(r["model-class"], "model-class", 100), "model-class") }),
        ...(r.reasoning === undefined ? {} : { reasoning: reasoning(r.reasoning, `roles.${id}.reasoning`) }),
        ...(r["minimum-tier"] === undefined ? {} : { minimumTier: workloadTier(r["minimum-tier"], `roles.${id}.minimum-tier`) }),
        ...(r["workload-tiers"] === undefined ? {} : { workloadTiers: mergeWorkloadTiers(previous.workloadTiers, r["workload-tiers"], `roles.${id}.workload-tiers`) }),
      }
    }
  }
  if (v["model-routing"] !== undefined) {
    const r = object(v["model-routing"], "model-routing")
    keys(r, ["enabled", "default-class", "default-reasoning", "paid-fallback", "provider-order"], "model-routing")
    if (r.enabled !== undefined) out.modelRouting.enabled = bool(r.enabled, "model-routing.enabled")
    if (r["default-class"] !== undefined) out.modelRouting.defaultClass = name(text(r["default-class"], "default-class", 100), "default-class")
    if (r["default-reasoning"] !== undefined) out.modelRouting.defaultReasoning = reasoning(r["default-reasoning"], "model-routing.default-reasoning")
    if (r["paid-fallback"] !== undefined) out.modelRouting.paidFallback = bool(r["paid-fallback"], "model-routing.paid-fallback")
    if (r["provider-order"] !== undefined) {
      if (!Array.isArray(r["provider-order"]) || r["provider-order"].length > 32)
        throw new Error("model-routing.provider-order must be a list of at most 32 providers")
      const providers = r["provider-order"].map(value => name(text(value, "provider ID", 100), "provider ID"))
      if (new Set(providers).size !== providers.length) throw new Error("model-routing.provider-order contains duplicates")
      out.modelRouting.providerOrder = providers
    }
  }
  if (v["model-classes"] !== undefined) {
    const classes = object(v["model-classes"], "model-classes")
    if (Object.keys(classes).length > 32) throw new Error("At most 32 model-classes may be configured per layer")
    for (const [id, raw] of Object.entries(classes)) {
      name(id, "model-classes")
      if (raw === null) { delete out.modelClasses[id]; continue }
      const value = object(raw, `model-classes.${id}`)
      keys(value, ["models"], `model-classes.${id}`)
      if (!Array.isArray(value.models) || !value.models.length || value.models.length > 24)
        throw new Error(`model-classes.${id}.models must be a nonempty list of at most 24 model IDs`)
      const models = value.models.map(model => modelID(model, `model-classes.${id}.models`))
      if (new Set(models).size !== models.length) throw new Error(`model-classes.${id}.models contains duplicates`)
      out.modelClasses[id] = { models }
    }
    if (Object.keys(out.modelClasses).length > 32) throw new Error("At most 32 model-classes may be configured")
  }
  if (v["model-aliases"] !== undefined) {
    const aliases = object(v["model-aliases"], "model-aliases")
    if (Object.keys(aliases).length > 64) throw new Error("At most 64 model-aliases may be configured per layer")
    for (const [id, raw] of Object.entries(aliases)) {
      modelID(id, "model-aliases")
      if (raw === null) { delete out.modelAliases[id]; continue }
      const entries = object(raw, `model-aliases.${id}`)
      if (Object.keys(entries).length > 32) throw new Error(`model-aliases.${id} exceeds 32 providers`)
      const mapping = { ...(out.modelAliases[id] ?? {}) }
      for (const [providerID, model] of Object.entries(entries)) {
        name(providerID, `model-aliases.${id}`)
        if (model === null) delete mapping[providerID]
        else mapping[providerID] = modelID(model, `model-aliases.${id}.${providerID}`)
      }
      if (Object.keys(mapping).length > 32) throw new Error(`model-aliases.${id} exceeds 32 providers`)
      if (Object.keys(mapping).length) out.modelAliases[id] = mapping
      else delete out.modelAliases[id]
    }
    if (Object.keys(out.modelAliases).length > 64) throw new Error("At most 64 model-aliases may be configured")
  }
  if (v.instructions !== undefined) {
    const i = object(v.instructions, "instructions"); keys(i, ["enabled", "max_chars"], "instructions")
    if (i.enabled !== undefined) out.instructions.enabled = bool(i.enabled, "instructions.enabled")
    if (i.max_chars !== undefined) out.instructions.max_chars = integer(i.max_chars, "instructions.max_chars", 2000, 20000)
  }
  if (v.context !== undefined) {
    const c = object(v.context, "context"); keys(c, ["max_chars"], "context")
    if (c.max_chars !== undefined) out.context.max_chars = integer(c.max_chars, "context.max_chars", 2000, 64000)
  }
  if (v.ledger !== undefined) {
    const l = object(v.ledger, "ledger"); keys(l, ["capture"], "ledger")
    if (l.capture !== undefined && l.capture !== "automatic" && l.capture !== "off") throw new Error("ledger.capture must be automatic or off")
    if (l.capture !== undefined) out.ledger.capture = l.capture
  }
  if (v.learning !== undefined) {
    const l = object(v.learning, "learning")
    keys(l, ["incremental", "max-sources", "coalesce-ms", "interpretation"], "learning")
    if (l.incremental !== undefined) out.learning.incremental_enabled = bool(l.incremental, "learning.incremental")
    if (l["max-sources"] !== undefined) out.learning.max_sources = integer(l["max-sources"], "learning.max-sources", 1, 1000)
    if (l["coalesce-ms"] !== undefined) out.learning.coalesce_ms = integer(l["coalesce-ms"], "learning.coalesce-ms", 0, 60000)
    if (l.interpretation !== undefined) {
      const i = object(l.interpretation, "learning.interpretation"), next = out.learning.interpretation
      keys(i, ["enabled", "method", "budget-policy", "min-sources", "max-age-ms", "min-interval-ms"], "learning.interpretation")
      if (i.enabled !== undefined) next.enabled = bool(i.enabled, "learning.interpretation.enabled")
      if (i.method !== undefined) next.method = i.method === null ? null : parseEvaluatorMethod(i.method)
      if (i["budget-policy"] !== undefined) next.budget_policy = i["budget-policy"] === null ? null : parseEvaluatorPolicy(i["budget-policy"])
      if (i["min-sources"] !== undefined) next.min_sources = integer(i["min-sources"], "learning.interpretation.min-sources", 1, 1000)
      if (i["max-age-ms"] !== undefined) next.max_age_ms = integer(i["max-age-ms"], "learning.interpretation.max-age-ms", 0, 86400000)
      if (i["min-interval-ms"] !== undefined) next.min_interval_ms = integer(i["min-interval-ms"], "learning.interpretation.min-interval-ms", 0, 86400000)
      if (next.enabled && !next.method) throw new Error("Enabled incremental interpretation requires a pinned method; configuration is not execution authority")
    }
  }
  return out
}

export function configPaths(project: string, env: Record<string, string | undefined> = process.env, home = homedir()): string[] {
  const custom = env.OPENCODE_CONFIG_DIR
  if (custom && !isAbsolute(custom)) throw new Error("OPENCODE_CONFIG_DIR must be an absolute path")
  const xdg = env.XDG_CONFIG_HOME
  const global = custom ?? join(xdg && isAbsolute(xdg) ? xdg : join(home, ".config"), "opencode")
  return [...new Set([join(global, ".loom.yaml"), join(resolve(project), ".loom.yaml"), join(resolve(project), ".loom.local.yaml")])]
}

// Source-byte and read-operation limits, not a native YAML allocator quota.
export const CONFIG_READ_LIMITS = Object.freeze({ fileBytes: 65536, layers: 3, readCalls: 64 })
type FileInfo = Pick<BigIntStats, "size" | "mtimeNs" | "ctimeNs" | "isFile">
/** Narrow I/O seam for deterministic short-read and concurrent-file tests. */
export interface ConfigFile {
  stat(options: { bigint: true }): Promise<FileInfo>
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
  close(): Promise<void>
}
export type ConfigOpener = (path: string, flags: number) => Promise<ConfigFile>

/**
 * One descriptor, one fixed buffer, and a sentinel byte to detect growth/overflow.
 * Only a missing open is optional. Read/stat/close/decoder errors are not absence.
 */
export async function readConfigSource(path: string, openFile: ConfigOpener = open, signal?: AbortSignal): Promise<string | undefined> {
  checkConfigCancellation(signal)
  let file: ConfigFile
  try {
    // Nonblocking open avoids waiting for a FIFO writer before the regular-file check.
    // This is not an I/O deadline; supported symlinks are checked through their target.
    file = await openFile(path, constants.O_RDONLY | constants.O_NONBLOCK)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined
    throw error
  }
  try {
    checkConfigCancellation(signal)
    const before = await file.stat({ bigint: true })
    checkConfigCancellation(signal)
    if (!before.isFile()) throw new Error("Configuration must be a regular file")
    if (before.size > BigInt(CONFIG_READ_LIMITS.fileBytes)) throw new Error("Configuration exceeds 64 KiB")
    const buffer = Buffer.alloc(CONFIG_READ_LIMITS.fileBytes + 1)
    let total = 0, eof = false
    for (let calls = 0; calls < CONFIG_READ_LIMITS.readCalls; calls++) {
      checkConfigCancellation(signal)
      const available = buffer.length - total
      const { bytesRead } = await file.read(buffer, total, available, total)
      checkConfigCancellation(signal)
      if (!Number.isSafeInteger(bytesRead) || bytesRead < 0 || bytesRead > available) throw new Error("Invalid configuration read result")
      total += bytesRead
      if (total > CONFIG_READ_LIMITS.fileBytes) throw new Error("Configuration exceeds 64 KiB")
      if (bytesRead === 0) { eof = true; break }
    }
    if (!eof) throw new Error("Configuration read-operation limit exceeded; retry with a stable local file")
    const after = await file.stat({ bigint: true })
    checkConfigCancellation(signal)
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || BigInt(total) !== after.size) {
      throw new Error("Configuration changed while being read; retry after the edit completes")
    }
    // No replacement characters that could silently change an agent ID or instruction.
    try { return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, total)) }
    catch { throw new Error("Configuration must contain valid UTF-8") }
  } finally { await file.close() }
}

/** Internal admitted operation. Its slot includes all layers and descriptor cleanup. */
async function loadConfigNow(paths: string[], decode: Decoder, openFile: ConfigOpener, signal?: AbortSignal): Promise<ConfigSnapshot> {
  let config = defaults()
  const sources: string[] = [], errors: string[] = []
  if (paths.length > CONFIG_READ_LIMITS.layers) errors.push("At most three configuration layers may be read")
  else for (const [layer, path] of paths.entries()) {
    checkConfigCancellation(signal)
    try {
      const source = await readConfigSource(path, openFile, signal)
      checkConfigCancellation(signal)
      if (source === undefined) continue
      sources.push(path)
      config = mergeConfig(config, decode(source), layer === 0)
    } catch (error) {
      errors.push(`${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  checkConfigCancellation(signal)
  if (!errors.length) {
    try { validateModelRouting(config) }
    catch (error) { errors.push(`model-routing: ${error instanceof Error ? error.message : String(error)}`) }
  }
  // Never use a partially loaded or stale role mapping. Native execution remains available.
  if (errors.length) {
    config = defaults(); config.instructions.enabled = false; config.ledger.capture = "off"
  }
  return { config, sources, errors }
}

/** No cached/shared result: each admitted caller reads its own current layers. */
export async function loadConfig(paths: string[], decode: Decoder, openFile: ConfigOpener = open, signal?: AbortSignal): Promise<ConfigSnapshot> {
  try {
    return await admitConfigLoad(() => loadConfigNow(paths, decode, openFile, signal), signal)
  } catch (error) {
    const config = defaults()
    config.instructions.enabled = false; config.ledger.capture = "off"
    return { config, sources: [], errors: [error instanceof Error ? error.message : String(error)] }
  }
}
