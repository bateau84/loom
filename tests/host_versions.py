"""Single source for the installed-qualification host and SDK identities.

HOST_VERSION is the OpenCode CLI/server version every installed workflow and
installed-qualification suite pins and runs (`@opencode/cli@2.5.1`). It must be
a version whose profile in src/host-version.ts lists every capability those
suites exercise (dashboard, semantic native read and request-local routing).
Other profiled versions, such as the dashboard-only 2.6.1, are not installed by
any workflow. SDK_VERSION is the separately pinned @opencode/plugin dependency
in package.json. They are distinct identities: the host may advance without an
SDK change.
"""
HOST_VERSION = "2.5.1"
SDK_VERSION = "2.4.2"
