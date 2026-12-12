"""Single source for the installed-qualification host and SDK identities.

HOST_VERSION is the one explicitly qualified OpenCode CLI/server version and
must equal QUALIFIED_OPENCODE_HOST in src/host-version.ts. SDK_VERSION is the
separately pinned @opencode/plugin dependency in package.json. They are
distinct identities: the host may advance without an SDK change.
"""
HOST_VERSION = "2.5.1"
SDK_VERSION = "2.4.2"
