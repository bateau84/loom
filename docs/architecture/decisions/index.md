# Architectural decisions

- [Cross-session question delivery authorization](adr-001-cross-session-delivery-authorization.md)
- [Compose qualified engineering relationships (ADR-002)](adr-002-compose-qualified-engineering-relationships.md) — A01 decision candidate for review.
- [Separate Session discovery from history disclosure (ADR-003)](adr-003-session-catalog-and-content-authority.md) — Inventory versus content authority; neutral discovery first.
- [Serve the neutral Session catalog to the local host without pairing (ADR-004)](adr-004-local-host-session-catalog-without-pairing.md) — Implemented first slice; independent installed review passed for the neutral catalog only.
- [Witness host-bound Session events; release a closed, attributed Session timeline (ADR-005)](adr-005-live-witnessed-session-timeline.md) — Private witness and projection implemented and passed installed review of the default selector; witnessed facts stay eligible where recorded for the serving instance's life (user rule); release contract with configured agent IDs and native Parent/Child Session links accepted, implemented and passed the independent installed review E2E-001 (candidate `4dd1c93`, runtime `f99d6ab`); integrated locally, not activated.
