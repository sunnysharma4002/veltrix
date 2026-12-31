# HEXLOOP OPTIMIZER

Free Windows x64 optimizer built with Rust, Tauri 2, and vanilla JavaScript.

## Features

- Synergy-inspired control-center workspace with page-specific layouts, grouped navigation, sidebar search, and page filters.
- Live CPU, memory, Windows edition, and administrator status.
- Live usage graph on Overview with CPU and memory sampled every two seconds, plus a real headroom gauge derived from current readings.
- Local appearance switch (System, Porcelain light, Obsidian Glass dark) remembered on this PC.
- Windows tweaks with saved previous value and one-step rollback.
- Network adapter inventory, DNS presets, cache flush, and network reset.
- Startup, software, emulator, uninstaller, driver, registry, repair, and diagnostics pages.
- Supported operations use fixed backend actions. Frontend cannot execute arbitrary commands.

## Run

Requires Windows, Rust stable MSVC, Visual Studio C++ build tools, WebView2, and Node.js.

```powershell
$env:Path="$HOME\.cargo\bin;$env:Path"
$env:CARGO_HOME="$PWD\.cargo-home"
$env:CARGO_TARGET_DIR="$PWD\build-target"
npx tauri dev
```

## Release files

`dist\Hexloop-Optimizer-0.1.0-x64.exe` is standalone executable.

`dist\Hexloop-Optimizer-0.1.0-x64-setup.exe` is NSIS installer.

`dist\Hexloop-Optimizer-0.1.0-x64.zip` bundles the standalone executable, installer, and README.

All files target Windows x64. No account, licence, subscription, or activation required.

## Verification

```powershell
node --check src\app.js
node tools\ui-smoke.mjs
cargo test --manifest-path src-tauri\Cargo.toml --locked
npx tauri build --ci
```

Repair actions can require administrator access. Confirm every system-changing action before running it.
