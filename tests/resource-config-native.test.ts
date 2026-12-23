import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { configPaths, loadConfig } from "../src/config.js"
import { decodeConfigYaml } from "../src/config-parser.js"

const globalYaml = `resources:
  enabled: true
  capacity: {cpu: 6, memory: 10GiB}
  defaults: {cpu: 2, memory: 3GiB, duration: 30m}
  reservations: {allow-exclusive: true, allow-unlimited: false, start-grace: 90s}
`

async function layers(run: (files: string[]) => Promise<void>) {
  const base = await mkdtemp(join(tmpdir(), "loom-yaml-"))
  try {
    const global = join(base, "config"), project = join(base, "repo")
    await mkdir(global)
    await mkdir(project)
    await run(configPaths(project, { OPENCODE_CONFIG_DIR: global }))
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

test("resource defaults merge per field, reload and preserve global limits", () => layers(async files => {
  await writeFile(files[0], globalYaml)
  await writeFile(files[1], "resources: {defaults: {cpu: 4, memory: 8GiB}}")
  await writeFile(files[2], "resources: {defaults: {duration: 1h, memory: 10240MiB}}")
  const first = await loadConfig(files, decodeConfigYaml)
  expect(first.errors).toEqual([])
  expect(first.config.resources).toEqual({ enabled: true, cpu: 6, memory: "10GiB",
    defaults: { cpu: 4, memory: "10240MiB", duration: "1h" },
    allowExclusive: true, allowUnlimited: false, startGrace: "90s" })
  await rm(files[2])
  expect((await loadConfig(files, decodeConfigYaml)).config.resources?.defaults.memory).toBe("8GiB")
}))

test("a missing global file never grants authority to either project layer", () => layers(async files => {
  for (const layer of [1, 2]) {
    await writeFile(files[layer], "resources: {defaults: {cpu: 3}}")
    const inert = await loadConfig(files, decodeConfigYaml)
    expect(inert.errors).toEqual([])
    expect(inert.config.resources).toBeUndefined()
    for (const key of ["enabled: true", "capacity: {cpu: 9}", "reservations: {allow-unlimited: true}"]) {
      await writeFile(files[layer], "resources: {" + key + "}")
      const invalid = await loadConfig(files, decodeConfigYaml)
      expect(invalid.errors[0]).toContain(files[layer])
      expect(invalid.config.resources).toBeUndefined()
    }
    await rm(files[layer])
  }
}))

test("invalid defaults, global overrides and bad units discard the entire snapshot", () => layers(async files => {
  await writeFile(files[0], globalYaml)
  for (const bad of ["cpu: 7", "cpu: 0", "memory: 10241MiB", "memory: 1GB", "duration: unlimited",
    "duration: 0m", "duration: null", "enabled: true"]) {
    await writeFile(files[1], "resources: {defaults: {" + bad + "}}")
    const invalid = await loadConfig(files, decodeConfigYaml)
    expect(invalid.errors[0]).toContain(files[1])
    expect(invalid.config.resources).toBeUndefined()
  }
  await rm(files[1])
  for (const bad of ["enabled: true", "enabled: true, capacity: {cpu: 2}", "reservations: {start-grace: unlimited}"]) {
    await writeFile(files[0], "resources: {" + bad + "}")
    expect((await loadConfig(files, decodeConfigYaml)).errors[0]).toContain(files[0])
  }
}))

test("full pool defaults need global consent even when quantities use different units", () => layers(async files => {
  await writeFile(files[0], "resources: {enabled: true, capacity: {cpu: 1, memory: 2GiB}}")
  const initial = await loadConfig(files, decodeConfigYaml)
  expect(initial.config.resources?.defaults).toEqual({cpu: 1, memory: "1024MiB", duration: "30m"})
  await writeFile(files[2], "resources: {defaults: {memory: 2048MiB}}")
  expect((await loadConfig(files, decodeConfigYaml)).errors[0]).toContain("allow-exclusive")
}))
