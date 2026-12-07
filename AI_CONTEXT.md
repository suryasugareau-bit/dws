# AI_CONTEXT.md - DeepSeek Writing Studio (DWS)

## Project
- Name: DeepSeek Writing Studio (DWS)
- Base: Fork of a-omukai/Writingway (v2)
- AI Backend: DeepSeek API only - deepseek-flash (default), deepseek-v4-pro
- Frontend: React/TypeScript (migration begins in Phase 1, coexisting with legacy)
- Persistence: Browser IndexedDB (source of truth); Python launcher retained for static serving and optional proxy
- Deployment: Browser-first; PWA installable; Tauri desktop shell dropped from scope
- Target platform: macOS Monterey (12.x) with Chrome 150

## Current Phase
- Phase: 0 - Foundation & Environment Setup
- Status: IN PROGRESS
- Branch: phase-0-foundation

## Completed Phases
- (none yet)

## Phase 0 Deliverables
- [ ] Forked repo with phase-0-foundation branch and v0.0.0-baseline tag
- [ ] README-dev.md
- [ ] scripts/verify-env.sh
- [ ] .env.example + .gitignore
- [ ] .clinerules
- [ ] BASELINE_RUN.md
- [ ] DEEPSEEK_CONNECTIVITY_TEST.md
- [ ] ARCHITECTURE.md
- [ ] AI_CONTEXT.md (this file)

## Do Not Touch (Phase 0)
- Python launcher/server files
- IndexedDB schema files
- Provider configuration file (refactored in Phase 1)

## Legacy Model Aliases - FORBIDDEN
deepseek-chat and deepseek-reasoner retired 2026-07-24. Use deepseek-flash and deepseek-v4-pro exclusively.

## Open TODOs for Phase 1
- Migrate frontend to React/TypeScript (coexisting, not replacing)
- Build the DeepSeek client with streaming + reasoning_content capture
- Add typed errors, retry logic, cost tracking
- Provider settings UI
- /dev/provider-test harness
