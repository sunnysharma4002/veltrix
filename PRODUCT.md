# Product

<!-- impeccable:product-schema 1 -->

## Platform
adaptive

## Stack
Rust + Tauri v2 + vanilla HTML/CSS/JavaScript; Windows x64 desktop app.

## Users
Windows PC owners who want one local control center for performance, repair, startup, networking, drivers, software, and emulator maintenance.

## Product Purpose
HEXLOOP OPTIMIZER inspects Windows state and runs bounded maintenance actions locally. Success means users can understand system state, apply reversible changes, and see honest operation results without accounts or subscriptions.

## Positioning
A free, local Windows optimizer with fixed allowlisted operations, visible confirmation gates, backups, rollback, and no licence or telemetry layer.

## Operating Context
Users operate a desktop control-center UI, often while diagnosing performance or preparing a gaming PC. Actions can require administrator privileges, Windows tools, winget, or installed emulators.

## Capabilities and Constraints
Eleven pages: Overview, Emulators, Software, Tweaks, Uninstaller, Networking, Startup Apps, Drivers, Registry, Repair, Settings. Offline local inspection must work where Windows APIs exist. Missing tools and access denial must show actionable errors. No arbitrary frontend command execution.

## Brand Commitments
Name: HEXLOOP OPTIMIZER. Keep HEXLOOP identity and lime accent. Match earlier Synergy screenshots in layout, navigation, density, and interaction style while retaining HEXLOOP branding.

## Evidence on Hand
Existing implementation and design specification at `docs/superpowers/specs/2026-12-30-hexloop-optimizer-design.md`. Earlier Synergy screenshots are referenced by user but not present as workspace files.

## Product Principles
- Show real Windows state.
- Keep risky changes explicit and recoverable.
- Keep common maintenance actions close at hand.
- Report failure plainly.
- Work locally without accounts, licence, activation, or telemetry.

## Accessibility & Inclusion
Keyboard focus states, labelled controls, readable contrast, and confirmation text for destructive actions.
