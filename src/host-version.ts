/** The single explicitly qualified OpenCode host version. Host-gated native
 * capabilities fail closed on any other reported `ctx.app.version`; adopting a
 * new host requires requalification and changing this value, not a range.
 * The plugin SDK dependency version is a separate identity (package.json). */
export const QUALIFIED_OPENCODE_HOST = "2.5.1"
