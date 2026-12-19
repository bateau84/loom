/**
 * OpenCode host profiles (ADR-012). A profile is the exact `ctx.app.version` it
 * serves, the reviewed official builds of that version, the migration inventory
 * of that version's database, and the Loom capabilities qualified for it. Host-
 * gated capabilities fail closed on any version without a profile that lists
 * them: there is no range and no fallback, and nothing here can be added or
 * edited from configuration, the environment, an option or a file. A new
 * version or a new build is a reviewed change to this table (ADR-012 section 4).
 *
 * A build is recognised by the SHA-256 of the executable the serving process
 * runs, never by where that file lies, what it is called or how it was started.
 * The version and channel a build reports are labels set when it was built; they
 * must agree with the reviewed build but never establish it.
 *
 * The plugin SDK dependency version is a separate identity (package.json).
 *
 * The dashboard is NOT gated here (ADR-018, ARS-026): `dashboard-placement` and `dashboard-family` depend only on the placement reader binding on the
 * serving host's runtime data contract, whatever its version. The profiles below remain the gate of the capabilities ADR-018 section 7 leaves on
 * ADR-012, and the record of the reviewed builds the Session mark qualification reads.
 */

/**
 * `session-fingerprint-read` (ADR-014 F3a, ADR-012 section 6) is a NAME ONLY: no profile lists it, so `hostCapability` answers false for every
 * version and no production process writes a Session mark. It is listed by a reviewed profile only after the release proofs of ADR-014.
 */
export type HostCapability = "semantic-native-read" | "request-local-routing" | "session-fingerprint-read"

export type ReviewedBuild = Readonly<{
  /** SHA-256 of the executable file the serving process runs (`/proc/self/exe`). */
  sha256: string
  /** The release channel compiled into the build; the host derives its database file name from it (ADR-012 section 2). */
  channel: string
  /** `sqlite_version()` executed on a `:memory:` connection inside the build's own serving process. */
  sqliteVersion: string
  /** The package or asset these bytes come from, and its published integrity. */
  origin: string
  /** Record IDs of the observations behind this entry, and what is still open. */
  evidence: string
}>

export type HostProfile = Readonly<{
  /** Exact `ctx.app.version`. */
  version: string
  /** Tag and commit every cited source fact was read at. */
  source: Readonly<{ tag: string; commit: string }>
  builds: readonly ReviewedBuild[]
  /** Complete inventory of `migration.gen.ts` at `source`, oldest first. */
  migrationIDs: readonly string[]
  capabilities: readonly HostCapability[]
}>

/** The 75 migration IDs of `packages/core/src/database/migration.gen.ts` at OpenCode `d98c6c18` (`v2.5.1`), oldest first. */
const MIGRATIONS_2_5_1: readonly string[] = Object.freeze([
  "20260127222353_familiar_lady_ursula", "20260211171708_add_project_commands", "20260213144116_wakeful_the_professor",
  "20260225215848_workspace", "20260227213759_add_session_workspace_id", "20260228203230_blue_harpoon",
  "20260303231226_add_workspace_fields", "20260309230000_move_org_to_state", "20260312043431_session_message_cursor",
  "20260323234822_events", "20260410174513_workspace-name", "20260413175956_chief_energizer",
  "20260423070820_add_icon_url_override", "20260427172553_slow_nightmare", "20260428004200_add_session_path",
  "20260501142318_next_venus", "20260504145000_add_sync_owner", "20260507164347_add_workspace_time",
  "20260510033149_session_usage", "20260511000411_data_migration_state", "20260511173437_session-metadata",
  "20260601010001_normalize_storage_paths", "20260601202201_amazing_prowler", "20260602002951_lowly_union_jack",
  "20260602182828_add_project_directories", "20260603001617_session_message_projection_indexes",
  "20260603040000_session_message_projection_order", "20260603141458_session_input_inbox",
  "20260603160727_jittery_ezekiel_stane", "20260604172448_event_sourced_session_input",
  "20260605003541_add_session_context_snapshot", "20260605042240_add_context_epoch_agent",
  "20260611035744_credential", "20260611192811_lush_chimera", "20260612174303_project_dir_strategy",
  "20260622142730_simplify_session_context_epoch", "20260622170816_reset_v2_session_state",
  "20260622202450_simplify_session_input", "20260804233008_loose_psylocke", "20260805200742_import_legacy_credentials",
  "20260808023530_workspace_domain", "20260811161259_execution_claim_attempts", "20260812181746_session_inbox",
  "20260812213948_worktree", "20260819222447_session_viewed_state", "20260823191254_nullable_workspace_binding",
  "20260910120000_clear_v1_session_permission", "20260923013825_project_time_active",
  "20261007190000_azure_cli_external_credential", "20261010180456_project_time_archived",
  "20261024002554_session_allowance", "20261024175301_drop_session_allowance", "20261025123711_blob",
  "20261025154125_drop_session_pending", "20261026223005_schedule", "20261029002625_session_part",
  "20261029073502_session_time_busy", "20261029165540_schedule_checks", "20261030054400_job",
  "20261116043204_automation", "20261116181958_automation_event_position", "20261116213417_automation_active_index",
  "20261119211416_machine", "20261120004954_machine-key", "20261123115523_space", "20261125001949_artifact",
  "20261125002931_artifact-provider", "20261130201611_blob_catalog", "20261201211559_inbox_wake_on_restart",
  "20261202041631_blob_hash", "20261202051500_blob_hash_cleanup", "20261203211648_session_parent_time_updated",
  "20261206024613_codemode_repl", "20261206082423_codemode_repl_metadata", "20261209143635_add_env_secret",
])

/** The 78 IDs of `migration.gen.ts` at OpenCode `a16cfc23` (`v2.6.1`): the 75 above and three that do not alter `session_v2`. */
const MIGRATIONS_2_6_1: readonly string[] = Object.freeze([
  ...MIGRATIONS_2_5_1,
  "20261209191917_session_media_blobs", "20261210063519_automation_timeout", "20261211112203_session_asset",
])

const freezeBuild = (build: ReviewedBuild): ReviewedBuild => Object.freeze({ ...build })
const profile = (value: Omit<HostProfile, "builds" | "capabilities"> & { builds: ReviewedBuild[]; capabilities: HostCapability[] }): HostProfile =>
  Object.freeze({
    ...value,
    source: Object.freeze({ ...value.source }),
    builds: Object.freeze(value.builds.map(freezeBuild)),
    capabilities: Object.freeze([...value.capabilities]),
  })

export const HOST_PROFILES: readonly HostProfile[] = Object.freeze([
  profile({
    version: "2.5.1",
    source: { tag: "v2.5.1", commit: "d98c6c183c72d0f9aa66108721b2a27c04936df2" },
    builds: [{
      sha256: "68a16c6e3c1ee6d1872bfdc8d5f42aeedfed863cfff3fc4a69e895678d9e025b",
      channel: "latest",
      sqliteVersion: "3.53.4",
      origin: "Stock 2.5.1 Linux x86_64 artifact (ADR-011 Q-D1, W0 a2a0cf90)",
      evidence: "ADR-011 \"Evidence to date\": W0 a2a0cf90, executed probe 0f574c37",
    }],
    migrationIDs: MIGRATIONS_2_5_1,
    capabilities: ["semantic-native-read", "request-local-routing"],
  }),
  profile({
    version: "2.6.1",
    source: { tag: "v2.6.1", commit: "a16cfc2336b4e7a1f9ce2f0f9b218eb35c22a222" },
    builds: [{
      sha256: "25c545e46011ddbed9db0bd66c6fd5da406548572e51c74e4b918ed1f02761e6",
      channel: "latest",
      sqliteVersion: "3.53.4",
      origin: "npm @opencode/cli-linux-x64@2.6.1 package/bin/opencode; tarball SHA-256 d757e7082fcd6f5490f9af54ec253cfb733b1e176e9fc565abb5baec1575bbae, matching the registry's published integrity",
      evidence: "8e19790d, b6fc144e (H0), e0b6780b; Q-H1 H1-H6 and gaps G1-G3 of the 2.6.1 profile record are open, so this entry is a candidate, not a released qualification",
    }],
    migrationIDs: MIGRATIONS_2_6_1,
    // Semantic native read and request-local routing stay refused on 2.6.1 (the dashboard is not profile-gated, ADR-018).
    capabilities: [],
  }),
])

/** The profile of exactly this `ctx.app.version`; any other value, including an absent or malformed one, has none. */
export function hostProfile(version: unknown): HostProfile | undefined {
  return typeof version === "string" ? HOST_PROFILES.find(candidate => candidate.version === version) : undefined
}

/** Whether the profile of exactly this version lists the capability. Every version-gated Loom capability asks this and nothing else. */
export function hostCapability(version: unknown, capability: HostCapability): boolean {
  return hostProfile(version)?.capabilities.includes(capability) ?? false
}
