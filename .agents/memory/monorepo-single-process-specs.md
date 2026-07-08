---
name: Adapting single-process specs to this monorepo
description: How to translate a spec written for one hand-rolled Express/static-file server into this pnpm-monorepo artifact model.
---

User-provided specs (e.g. exported from another tool/course) often assume a single hand-rolled Express process serving static HTML/JS with no build step, and literal root-level routes like `/webhook`.

**Why:** This template's preview proxy routes by path per artifact; only one artifact can own a given path prefix (e.g. `/api`), and there's no "plain custom Express app serving static files" artifact kind that fits such specs literally.

**How to apply:** Map it to two artifacts instead: reuse/extend the shared `api-server` (Express) artifact for all backend REST/webhook logic, and add a `react-vite` artifact for the UI, wired together through the generated OpenAPI hooks (Orval). This still satisfies "one backend process" in spirit. Any spec route path gets a real prefix from the shared backend's mount point (e.g. spec's `/webhook` becomes `/api/webhook`) — document the adapted path explicitly wherever the user needs to register it externally (e.g. in a third-party dashboard).
