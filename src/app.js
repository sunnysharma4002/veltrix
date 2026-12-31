const invoke = window.__TAURI__?.core?.invoke ?? (async () => { throw new Error('Open Veltrix in the Windows desktop app to load system data.'); });

const nav = [
  ['PLAY', 'overview', 'Overview', 'grid'], ['PLAY', 'emulators', 'Emulators', 'game'], ['PLAY', 'software', 'Software', 'box'],
  ['OPTIMIZE', 'tweaks', 'Tweaks', 'sliders'], ['OPTIMIZE', 'uninstaller', 'Uninstaller', 'trash'], ['OPTIMIZE', 'networking', 'Networking', 'network'], ['OPTIMIZE', 'startup', 'Startup Apps', 'rocket'],
  ['SYSTEM', 'drivers', 'Drivers', 'cpu'], ['SYSTEM', 'registry', 'Registry', 'database'], ['SYSTEM', 'repair', 'Repair', 'wrench'], ['SYSTEM', 'settings', 'Settings', 'gear']
];
let page = 'overview';
let rows = [];
let system = {};
let notice = '';
let busy = false;
let noticeKind = 'success';
let noticeTimer;
let activeModuleTab = 0;
let adminSession = null;
let emulatorDetail = null;
const EMULATORS = [
  { id: 'gameloop', name: 'GameLoop', exe: 'AndroidEmulatorEn.exe', desc: 'Tencent\'s official Android emulator for mobile games.', icon: 'game', installUrl: 'https://www.gameloop.com/', config: { cpu: 4, ram: 4096, resolution: '1920x1080', fps: 60, renderer: 'directx', keymap: 'gameloop_1080p' } },
  { id: 'gameloop_connect', name: 'GameLoop Connect', exe: 'AndroidEmulatorEn.exe', desc: 'Lightweight version for streaming and cloud gaming.', icon: 'game', installUrl: 'https://www.gameloop.com/connect', config: { cpu: 2, ram: 2048, resolution: '1280x720', fps: 60, renderer: 'directx', keymap: 'gameloop_1080p' } },
  { id: 'mumu', name: 'MuMu Player', exe: 'NemuPlayer.exe', desc: 'NetEase\'s high-performance Android emulator.', icon: 'game', installUrl: 'https://mumuplayer.com/', config: { cpu: 4, ram: 4096, resolution: '1920x1080', fps: 120, renderer: 'vulkan', keymap: 'gameloop_1080p' } },
  { id: 'ldplayer', name: 'LDPlayer 9', exe: 'dnplayer.exe', desc: 'Lightweight Android 9 emulator for gaming.', icon: 'game', installUrl: 'https://www.ldplayer.net/', config: { cpu: 4, ram: 4096, resolution: '1920x1080', fps: 60, renderer: 'directx', keymap: 'gameloop_1080p' } }
];
const EMULATOR_PRESETS = [
  { id: 'performance', name: 'Performance', detail: '2 cores · 4 GB RAM · 720p · 60 FPS', icon: 'bolt', config: { cpu: 2, ram: 4096, resolution: '1280x720', fps: 60, renderer: 'directx' } },
  { id: 'balanced', name: 'Balanced', detail: '4 cores · 6 GB RAM · 1080p · 90 FPS', icon: 'sliders', config: { cpu: 4, ram: 6144, resolution: '1920x1080', fps: 90, renderer: 'vulkan' } },
  { id: 'quality', name: 'Quality', detail: '8 cores · 8 GB RAM · 1440p · 120 FPS', icon: 'rocket', config: { cpu: 8, ram: 8192, resolution: '2560x1440', fps: 120, renderer: 'vulkan' } }
];
const EMULATOR_CONFIG_KEY = 'veltrix.emulatorConfigs';
const emulatorConfigs = loadEmulatorConfigs();
function loadEmulatorConfigs() {
  try {
    if (typeof localStorage === 'undefined') return {};
    const saved = JSON.parse(localStorage.getItem(EMULATOR_CONFIG_KEY) || '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch { return {}; }
}
function emulatorConfigFor(id) {
  const engine = EMULATORS.find(item => item.id === id) || EMULATORS[0];
  return { ...engine.config, ...(emulatorConfigs[id] || {}) };
}
function storeEmulatorConfig(id, config) {
  emulatorConfigs[id] = { ...emulatorConfigFor(id), ...config };
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(EMULATOR_CONFIG_KEY, JSON.stringify(emulatorConfigs)); } catch {}
  return emulatorConfigs[id];
}
let searchText = '';
let scanId = 0;
let scanError = '';
let actionRunning = false;
let usageTimer = null;
let usagePolling = false;
let usageError = '';
const usageHistory = [];
const USAGE_WINDOW_MS = 60000;
const activity = [];
const snapshots = new Map();
const pendingScans = new Map();
const THEME_KEY = 'veltrix.theme';
const THEMES = ['system', 'light', 'dark'];
let themePref = loadThemePref();

function loadThemePref() {
  try {
    if (typeof localStorage === 'undefined') return 'system';
    const saved = localStorage.getItem(THEME_KEY);
    return THEMES.includes(saved) ? saved : 'system';
  } catch { return 'system'; }
}
function saveThemePref(value) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_KEY, value); } catch {}
}
function applyTheme() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  let resolved = themePref;
  if (resolved === 'system') {
    let dark = false;
    try { dark = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches; } catch {}
    resolved = dark ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.themePref = themePref;
}

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = name => ({
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  game: '<path d="M7 10h10M12 7v6M5 17l-2 2M19 17l2 2M6 14h.01M18 14h.01"/>',
  box: '<path d="m4 7 8-4 8 4-8 4-8-4Z M4 7v10l8 4 8-4V7 M12 11v10"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M10 16v4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
  network: '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="m8.6 10.7 6.8-3.4M8.6 13.3l6.8 3.4"/>',
  rocket: '<path d="M14 4c3-1 6-1 6-1s0 3-1 6l-6 6-4-4 5-7ZM9 15l-4 4M7 17l-1 4M5 15l-4 1"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 9h6v6H9zM9 1v5M15 1v5M9 18v5M15 18v5M1 9h5M1 15h5M18 9h5M18 15h5"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 2 16 2 16 0V5M4 12v7c0 2 16 2 16 0v-7"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4.5 4.5"/>',
  wrench: '<path d="M14 6a5 5 0 0 0-6 6l-5 5a2 2 0 0 0 3 3l5-5a5 5 0 0 0 6-6l-3 3-3-3 3-3Z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2 2-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5v.2h-3v-.2a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-2-2 .1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H4v-3h.2a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2-2 .1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V4h3v.2a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 2 2-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.2v3h-.2a1.7 1.7 0 0 0-1.5 1Z"/>',
  display: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  ram: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 11v2M11 11v2M15 11v2M19 11v2M5 17v2M9 17v2M15 17v2M19 17v2"/>',
  disk: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M16.5 8.5h.01"/>',
  activity: '<path d="M3 12h4l2.5-7 5 14L17 12h4"/>',
  shield: '<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  check: '<path d="m5 12 4.5 4.5L19 7"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  power: '<path d="M12 3v9M7 6a8 8 0 1 0 10 0"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  thermometer: '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0Z"/><path d="M12 9v7"/>'
}[name] || '<circle cx="12" cy="12" r="8"/>');
const svg = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${icon(name)}</svg>`;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const iconChip = (name, tone = '') => `<span class="icon-chip ${tone}">${svg(name)}</span>`;

function scanPage(target) {
  if (!pendingScans.has(target)) {
    const request = (target === 'overview' ? invoke('overview') : invoke('module_data', { module: target }))
      .then(result => {
        if (pendingScans.get(target) === request) snapshots.set(target, result);
        return result;
      })
      .finally(() => { if (pendingScans.get(target) === request) pendingScans.delete(target); });
    pendingScans.set(target, request);
  }
  return pendingScans.get(target);
}
function displaySnapshot(target, result) {
  if (target === 'overview') system = result?.system ?? {};
  else if (target === 'drivers' && result && typeof result === 'object' && 'rows' in result) {
    rows = Array.isArray(result.rows) ? result.rows.filter(item => item != null) : [];
    system.driversSigned = result.signed;
    system.driversUnsigned = result.unsigned;
  } else rows = Array.isArray(result) ? result.filter(item => item != null) : result == null ? [] : [result];
}
function recordUsage(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const cpu = number(snapshot.cpu_percent);
  const memory = number(snapshot.memory_percent);
  if (cpu == null && memory == null) return;
  usageHistory.push({ t: Date.now(), cpu, memory });
  const cutoff = Date.now() - USAGE_WINDOW_MS - 5000;
  while (usageHistory.length > 32 || (usageHistory.length && usageHistory[0].t < cutoff)) usageHistory.shift();
  usageError = '';
}
async function refresh(useCache = false) {
  const currentPage = page;
  const id = ++scanId;
  scanError = '';
  if (useCache === true) {
    displaySnapshot(currentPage, snapshots.get(currentPage));
    if (snapshots.has(currentPage) || !window.__TAURI__?.core?.invoke) { busy = false; render(); return; }
  }
  if (!window.__TAURI__?.core?.invoke) return;
  busy = true; render();
  try {
    const result = await scanPage(currentPage);
    if (id !== scanId) return;
    displaySnapshot(currentPage, result);
    if (currentPage === 'overview') recordUsage(system);
  } catch (error) { if (id === scanId) scanError = error.message || String(error); }
  if (id === scanId) { busy = false; render(); }
}
async function runTask(label, command, args, reload = false) {
  if (actionRunning) return;
  const origin = page;
  const task = { label, status: 'Running', message: '' };
  activity.unshift(task);
  if (activity.length > 8) activity.pop();
  actionRunning = true;
  render();
  let result;
  try {
    result = await invoke(command, args);
    if (command === 'network_diagnostics' && result && typeof result === 'object' && !('ok' in result)) {
      // network_diagnostics returns structured data directly
      const d = result;
      const grade = d.grade || 'F';
      const gradeClass = grade === 'A' ? 'badge-green' : grade === 'B' ? 'badge-amber' : grade === 'C' || grade === 'D' ? 'badge-orange' : 'badge-red';
      const breakdown = document.getElementById('latency-breakdown');
      if (breakdown) {
        breakdown.classList.remove('hidden');
        breakdown.innerHTML = `
          <div class="breakdown-row"><span>Samples sent</span><strong>${d.sent}</strong></div>
          <div class="breakdown-row"><span>Samples received</span><strong>${d.received}</strong></div>
          <div class="breakdown-row"><span>Packet loss</span><strong>${d.loss}%</strong></div>
          <div class="breakdown-row"><span>Avg latency</span><strong>${d.avg} ms</strong></div>
          <div class="breakdown-row"><span>Min latency</span><strong>${d.min} ms</strong></div>
          <div class="breakdown-row"><span>Max latency</span><strong>${d.max} ms</strong></div>
          <div class="breakdown-row"><span>Jitter</span><strong>${d.jitter} ms</strong></div>
          <div class="breakdown-row"><span>Bufferbloat grade</span><strong><span class="badge ${gradeClass}">${grade}</span></strong></div>
        `;
      }
      result = { ok: true, message: `Diagnostics complete: ${d.received}/${d.sent} replies, ${d.loss}% loss, avg ${d.avg}ms, grade ${grade}` };
    }
    if (typeof result?.ok !== 'boolean') throw new Error('Windows returned an invalid action result.');
  } catch (error) { result = { ok: false, message: error.message || String(error) }; }
  task.status = result.ok ? 'Completed' : 'Failed';
  task.message = result.message || 'No details returned.';
  actionRunning = false;
  showNotice(task.message, result.ok);
  if (reload) {
    snapshots.clear();
    pendingScans.clear();
    if (page === origin || busy) await refresh();
  }
}
function showNotice(message, ok = true) {
  clearTimeout(noticeTimer);
  notice = message;
  noticeKind = ok ? 'success' : 'error';
  render();
  noticeTimer = setTimeout(() => { notice = ''; render(); }, 7000);
}
function confirmAction(message) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'confirmation-title');
  dialog.innerHTML = '<h2 id="confirmation-title">Confirm action</h2><p></p><form method="dialog"><button class="button" value="cancel" autofocus>Cancel</button><button class="button primary" value="continue">Continue</button></form>';
  dialog.querySelector('p').textContent = message;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const accepted = dialog.returnValue === 'continue';
      dialog.remove();
      resolve(accepted);
    }, { once: true });
    dialog.showModal();
  });
}
const actionPrompts = {
  quick_optimize: 'Permanently remove eligible files older than seven days from your user temp folder and clear the DNS cache?',
  network_reset: 'Reset Winsock and TCP/IP settings? This may interrupt your connection and require a Windows restart.',
  repair_sfc: 'Run System File Checker? It may repair protected Windows files and requires administrator access.',
  repair_dism: 'Repair the Windows component store? This can take several minutes and requires administrator access.',
  repair_store: 'Reset the Microsoft Store cache?',
  software_upgrade: 'Run winget upgrades for all eligible packages? Some applications may need to close or restart.',
  undo_tweak: 'Restore the last saved Windows tweak value?',
  apply_gaming_tweaks: 'Apply gaming registry tweaks (disable GameDVR, lift network throttling)? Previous values will be saved for undo.',
  undo_gaming_tweaks: 'Restore the previous gaming tweaks values?',
  toggle_mouse_acceleration: 'Turn off Windows Enhance pointer precision? Previous values will be saved for undo.',
  undo_mouse_acceleration: 'Restore the previous mouse acceleration settings?',
  activate_performance_plan: 'Create and activate Veltrix Maximum Performance power plan? Your current plan will be saved for restore.',
  restore_power_plan: 'Restore your previous power plan?',
  disable_hyperv: 'Disable Hyper-V hypervisor launch at boot? This requires a Windows restart to take effect.',
  enable_hyperv: 'Re-enable Hyper-V hypervisor launch at boot? This requires a Windows restart to take effect.',
  network_diagnostics: 'Run burst ping diagnostics (10 samples to 1.1.1.1) to measure latency, jitter, and bufferbloat?',
  drivers_check_updates: 'Open Windows Update to check for driver updates?',
  drivers_install_inf: 'Install a driver package from an .inf file? You will need to select the file.',
  drivers_rescan: 'Rescan the hardware bus for new devices?',
  repair_gaming_services: 'Repair Xbox Gaming Services? This re-registers the Gaming Services packages.',
  create_restore_point: 'Create a system restore point? This provides a rollback point before system changes.',
  repair_vcredist: 'Install or repair Visual C++ Redistributables via winget?',
  repair_gameinput: 'Restart the GameInput service to fix controller input latency?',
  task_manager: 'Open Task Manager to manage startup apps?',
  apply_registry_profile: 'Apply this registry profile? Previous values will be saved for undo.',
  toggle_mouse_macro: 'Toggle global mouse macro? This is a stub implementation.',
  open_config_folder: 'Open the Veltrix configuration folder in File Explorer?',
  generate_wallpaper: 'Generate a Veltrix-branded wallpaper?',
  set_wallpaper: 'Set the generated wallpaper as desktop background?',
  toggle_sounds: 'Toggle interaction sounds?',
  toggle_reduce_motion: 'Toggle reduce motion?',
  replay_tour: 'Replay the quick tour?',
  show_welcome: 'Show welcome screen on next launch?',
};
function button(action, label, secondary = false) {
  return `<button class="button ${secondary ? '' : 'primary'}" data-action="${esc(action)}">${esc(label)}</button>`;
}
function header(title, subtitle, actions = '', eyebrow = '') {
  const group = nav.find(item => item[1] === page)?.[0] || '';
  const label = eyebrow || (page === 'overview' ? 'SYSTEM INTELLIGENCE' : group);
  return `<header class="topbar"><div class="topbar-copy"><div class="crumb"><i></i>${esc(label)}</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="top-actions"><span class="sync ${busy ? 'working' : ''}">${busy ? 'Scanning...' : scanError ? 'Scan unavailable' : 'Local workspace'}</span><button class="icon-button" id="refresh" aria-label="Refresh">&#8635;</button>${actions}</div></header>`;
}
function noticeHtml() {
  return scanError ? `<div class="notice error" role="alert">${esc(scanError)} <button class="button" data-retry>Retry scan</button></div>` : '';
}
function statCard(iconName, label, value, detail) {
  return `<div class="stat-card">${iconChip(iconName)}<div class="stat-copy"><small>${esc(label)}</small><strong>${esc(value)}</strong><span>${esc(detail)}</span></div></div>`;
}
function statValue(value) { return scanError || busy ? 'Unavailable' : value; }

function metricCard({ label, iconName, value, detail, progress, tone = '', text = false, aria = label }) {
  const known = finite(progress);
  return `<div class="metric ${tone}"><div class="metric-top">${iconChip(iconName)}<small>${esc(label)}</small></div><strong class="metric-value ${text ? 'is-text' : ''}">${esc(value)}</strong><span class="metric-detail">${esc(detail)}</span>${known ? `<progress aria-label="${esc(aria)}" max="100" value="${progress}"></progress>` : ''}</div>`;
}
function metricCards() {
  const { cpu_percent: cpu, cpu_temp_c: temp, cpu_temp_source: tempSource, memory_percent: memory, memory_total_gb: total, disk_free_percent: disk, gpu } = system;
  const memoryUsed = finite(total) && finite(memory) ? Math.round(total * memory / 10) / 10 : null;
  return [
    metricCard({ label: 'PROCESSOR', iconName: 'cpu', value: finite(cpu) ? `${cpu}%` : '—', detail: finite(cpu) ? (system.cpu_model || 'Processor load') : 'No reading', progress: finite(cpu) ? cpu : null, tone: finite(cpu) && cpu > 80 ? 'warn' : '' }),
    metricCard({ label: 'CPU TEMPERATURE', iconName: 'thermometer', value: finite(temp) ? `${temp}°C` : '—', detail: finite(temp) ? (tempSource === 'sensor' ? 'Live CPU sensor' : 'Thermal zone reading') : 'No reading', tone: finite(temp) && temp > 85 ? 'warn' : '' }),
    metricCard({ label: 'GRAPHICS', iconName: 'display', value: gpu || '—', detail: gpu ? 'Graphics adapter' : 'No reading', text: true }),
    metricCard({ label: 'MEMORY', iconName: 'ram', value: memoryUsed != null ? `${memoryUsed} GB` : finite(memory) ? `${memory}%` : '—', detail: memoryUsed != null ? `of ${total} GB in use · ${memory}%` : finite(memory) ? 'Memory in use' : 'No reading', progress: finite(memory) ? memory : null, tone: finite(memory) && memory > 80 ? 'warn' : '' }),
    metricCard({ label: 'SYSTEM DISK', iconName: 'disk', value: finite(disk) ? `${disk}% free` : '—', detail: finite(disk) ? 'Free space available' : 'No reading', progress: finite(disk) ? Math.round((100 - disk) * 10) / 10 : null, tone: finite(disk) && disk < 15 ? 'warn' : '', aria: 'System drive usage' })
  ].join('');
}
function headroomPanelContent() {
  const { cpu_percent: cpu, memory_percent: memory, disk_free_percent: disk } = system;
  const bars = [
    ['Processor headroom', finite(cpu) ? Math.round((100 - cpu) * 10) / 10 : null],
    ['Memory headroom', finite(memory) ? Math.round((100 - memory) * 10) / 10 : null],
    ['Disk free space', finite(disk) ? disk : null]
  ].map(([label, value]) => `<div class="bar-row"><div class="bar-head"><span>${esc(label)}</span><b>${value == null ? 'No reading' : `${value}%`}</b></div><div class="bar-track"><progress class="bar-progress" aria-label="${esc(label)}" max="100" value="${value == null ? 0 : Math.max(0, Math.min(100, value))}"></progress></div></div>`).join('');
  const gauge = finite(cpu) ? Math.max(0, Math.min(100, cpu)) : 0;
  const note = scanError ? 'Readings unavailable.' : busy ? 'Refreshing readings...' : 'Live readings refresh every 2 seconds.';
  return `<div class="panel-head"><div class="panel-title-row">${iconChip('activity')}<div><h3>System headroom</h3><small>Derived directly from current CPU, memory, and disk readings</small></div></div><span class="status-chip ${busy ? 'is-muted' : ''}">${busy ? 'Scanning' : 'Live'}</span></div>
    <div class="headroom-content">
      <div class="gauge-wrap"><div class="usage-gauge" role="img" aria-label="CPU load ${finite(cpu) ? `${gauge}%` : 'unavailable'}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="gauge-track" cx="60" cy="60" r="52"/><circle class="gauge-value" cx="60" cy="60" r="52" stroke-dasharray="326.7" stroke-dashoffset="${(326.7 * (1 - gauge / 100)).toFixed(1)}" transform="rotate(-90 60 60)"/></svg><div><strong>${finite(cpu) ? `${cpu}%` : '—'}</strong><small>CPU LOAD</small></div></div><span>${finite(cpu) ? 'Current processor load' : 'No reading'}</span></div>
      <div class="bar-list">${bars}</div>
    </div>
    <div class="card-foot"><span class="dot good"></span>${esc(note)}</div>`;
}
function headroomPanel() {
  return `<section class="panel headroom-card" id="headroom-live" aria-label="System headroom">${headroomPanelContent()}</section>`;
}
function usageChartSvg() {
  const latestT = usageHistory[usageHistory.length - 1]?.t ?? Date.now();
  const startT = latestT - USAGE_WINDOW_MS;
  const history = usageHistory.filter(sample => sample.t >= startT);
  const width = 620, height = 170, padX = 24, padY = 18;
  const xFor = t => padX + Math.max(0, Math.min(1, (t - startT) / USAGE_WINDOW_MS)) * (width - padX * 2);
  const yFor = value => padY + (1 - Math.max(0, Math.min(100, value)) / 100) * (height - padY * 2);
  const series = key => history.filter(sample => finite(sample[key])).map(sample => `${Math.round(xFor(sample.t) * 10) / 10},${Math.round(yFor(sample[key]) * 10) / 10}`);
  const cpu = series('cpu');
  const memory = series('memory');
  const grid = [0, 50, 100].map(value => {
    const y = Math.round(yFor(value) * 10) / 10;
    return `<line class="grid" x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}"/><text class="axis-label" x="${padX}" y="${y - 5}">${value}%</text>`;
  }).join('');
  const line = (points, cls, label) => points.length > 1
    ? `<polyline class="line ${cls}" points="${points.join(' ')}"/>`
    : points.length === 1 ? `<circle class="dot ${cls}" cx="${points[0].split(',')[0]}" cy="${points[0].split(',')[1]}" r="4"/>` : '';
  return `<svg class="usage-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Live CPU and memory usage over the last 60 seconds">${grid}${line(cpu, 'line-cpu')}${line(memory, 'line-memory')}</svg>`;
}
function usagePanelContent() {
  const latest = [...usageHistory].reverse().find(sample => finite(sample.cpu) || finite(sample.memory));
  const cpu = finite(system.cpu_percent) ? system.cpu_percent : latest?.cpu;
  const memory = finite(system.memory_percent) ? system.memory_percent : latest?.memory;
  const hasData = usageHistory.some(sample => finite(sample.cpu) || finite(sample.memory));
  const value = reading => finite(reading) ? `${reading}%` : '—';
  const body = !window.__TAURI__?.core?.invoke
    ? '<div class="usage-empty">Live usage graph is available in the Windows desktop app.</div>'
    : !hasData ? '<div class="usage-empty">Collecting live readings...</div>'
      : `<div class="usage-chart-wrap">${usageChartSvg()}</div>`;
  return `<div class="panel-head"><div class="panel-title-row">${iconChip('activity')}<div><h3>Live usage</h3><small>CPU and memory over the last 60 seconds</small></div></div><div class="usage-legend"><span><i></i>CPU <b>${value(cpu)}</b></span><span><i class="memory"></i>Memory <b>${value(memory)}</b></span></div></div>
    ${body}
    <div class="usage-axis"><span>60s ago</span><span class="${usageError ? 'usage-error' : ''}">${usageError ? esc(usageError) : 'Live · updates every 2s'}</span><span>Now</span></div>`;
}
function usagePanel() {
  return `<section class="panel usage-panel" id="usage-live" aria-label="Live usage">${usagePanelContent()}</section>`;
}
async function pollUsage() {
  if (page !== 'overview' || busy || actionRunning || usagePolling || scanError || !window.__TAURI__?.core?.invoke) return;
  usagePolling = true;
  try {
    const result = await invoke('overview');
    if (page !== 'overview') return;
    system = result?.system ?? system;
    recordUsage(system);
    usageError = '';
    const metrics = document.querySelector('#metrics');
    if (metrics) metrics.innerHTML = metricCards();
    const headroom = document.querySelector('#headroom-live');
    if (headroom) headroom.innerHTML = headroomPanelContent();
  } catch (error) {
    usageError = 'Live update unavailable';
  } finally {
    usagePolling = false;
    const usage = document.querySelector('#usage-live');
    if (usage && page === 'overview') usage.innerHTML = usagePanelContent();
  }
}
function syncUsagePolling() {
  if (typeof setInterval !== 'function') return;
  if (page === 'overview' && window.__TAURI__?.core?.invoke) {
    if (!usageTimer) usageTimer = setInterval(pollUsage, 2000);
  } else if (usageTimer) {
    clearInterval(usageTimer);
    usageTimer = null;
  }
}
function activityItemsHtml(emptyText) {
  if (!activity.length) return `<div class="activity-footer">${esc(emptyText)}</div>`;
  return activity.map(task => {
    const cls = task.status === 'Failed' ? 'bad' : task.status === 'Completed' ? 'good' : '';
    const sym = task.status === 'Failed' ? 'info' : task.status === 'Running' ? 'refresh' : 'check';
    return `<div class="activity-item"><span class="activity-icon ${cls}">${svg(sym)}</span><div><b>${esc(task.label)}</b><small>${esc(task.status)}${task.message ? ` · ${esc(task.message)}` : ''}</small></div></div>`;
  }).join('');
}
function activityPanel(title = 'Maintenance queue', emptyText = 'No maintenance tasks run this session.', clearable = false, aria = 'System activity') {
  return `<section class="panel activity-panel" aria-label="${esc(aria)}"><div class="panel-head simple-head"><div class="panel-title-row">${iconChip('activity')}<h3>${esc(title)}</h3></div>${clearable && activity.length ? '<button class="button link-button" data-clear-activity>Clear log</button>' : ''}</div><div class="log-box">${activityItemsHtml(emptyText)}</div></section>`;
}
function maintenancePanel() {
  return `<section class="panel maintenance-panel" aria-label="Maintenance controls">
    <div class="panel-head simple-head"><div class="panel-title-row">${iconChip('wrench')}<div><h3>Maintenance controls</h3><small>One-click Windows maintenance actions</small></div></div></div>
    <div class="maintenance-row"><div><b>Quick Optimize</b><small>Clear DNS cache and remove eligible user temp files older than seven days.</small></div>${button('quick_optimize', 'Run cleanup')}</div>
    <div class="maintenance-row"><div><b>Startup review</b><small>Check which apps start when you sign in.</small></div><button class="button" data-page="startup">Review apps</button></div>
    <div class="maintenance-row"><div><b>Windows repair</b><small>Run system file, component store, or Store repair tools.</small></div><button class="button" data-page="repair">Open tools</button></div>
  </section>`;
}
function overview() {
  const access = system.admin == null ? 'Access unavailable' : system.admin ? 'Administrator' : 'Standard user';
  const actions = `<span class="admin-pill">${esc(access)}</span>${button('quick_optimize', 'Quick Optimize')}`;
  const strip = [
    ['WINDOWS', system.os || 'Unavailable'],
    ['GRAPHICS', system.gpu || 'Unavailable'],
    ['UPTIME', system.uptime_hours == null ? 'Unavailable' : `${system.uptime_hours} hours`],
    ['WINDOWS BUILD', system.build || 'Unavailable']
  ].map(([label, value]) => `<span><small>${esc(label)}</small><b title="${esc(value)}"><i class="dot"></i><span>${esc(value)}</span></b></span>`).join('');
  return header('Overview', 'Your Windows system at a glance.', actions, 'SYSTEM INTELLIGENCE') + noticeHtml() + `
    <section class="dashboard-grid"><div class="dashboard-main">
      <section class="metrics" id="metrics">${metricCards()}</section>
      <div class="snapshot-grid">${headroomPanel()}${usagePanel()}</div>
      <div class="hardware-strip">${strip}</div>
      ${maintenancePanel()}
      <div class="dashboard-log">${activityPanel()}</div>
    </div></section>`;
}

function rowsForTab(index) {
  return rows.filter(item => {
    if (index === 0 || !item || typeof item !== 'object') return true;
    if (page === 'startup') {
      const sources = ['Registry', 'Folder', 'Task', 'Store', 'Service'];
      if (index >= 1 && index <= 5) return item.source === sources[index - 1];
      if (index === 6) return Boolean(item.enabled);
      if (index === 7) return !item.enabled;
      return true;
    }
    if (page === 'drivers') return index === 2 ? Boolean(item.Status && item.Status !== 'OK') : true;
    if (page === 'tweaks') return index === 1 ? item.state === true : item.state === false;
    if (page === 'uninstaller') {
      if (index === 1) return item.size && item.size > 100 * 1024 * 1024;
      if (index === 2) return item.installDate && (Date.now() - new Date(item.installDate).getTime()) < 30 * 24 * 60 * 60 * 1000;
      return true;
    }
    if (page === 'registry') return true; // Profile tabs use static data
    return true;
  });
}
function tabCounts() {
  if (page === 'startup') {
    const sources = ['Registry', 'Folder', 'Task', 'Store', 'Service'];
    const sourceCounts = sources.map(src => rows.filter(i => i && i.source === src).length);
    const enabled = rows.filter(i => i && i.enabled).length;
    const disabled = rows.filter(i => i && !i.enabled).length;
    return [rows.length, ...sourceCounts, enabled, disabled];
  }
  if (page === 'drivers') return [rows.length, rows.length, rows.filter(i => i && i.Status && i.Status !== 'OK').length];
  if (page === 'networking') return [rows.length, rows.length, rows.length];
  if (page === 'tweaks') return [rows.length, rows.filter(i => i && i.state === true).length, rows.filter(i => i && i.state === false).length];
  if (page === 'repair') return [rows.filter(i => i && i.category === 'System').length, rows.filter(i => i && i.category === 'Network').length, rows.filter(i => i && i.category === 'Storage').length];
  if (page === 'software') return [rows.length, 1, 1];
  if (page === 'uninstaller') {
    const largeCount = rows.filter(item => item && item.size && item.size > 100 * 1024 * 1024).length;
    const recentCount = rows.filter(item => item && item.installDate && (Date.now() - new Date(item.installDate).getTime()) < 30 * 24 * 60 * 60 * 1000).length;
    return [rows.length, largeCount, recentCount];
  }
  if (page === 'registry') return [4, 3, 4]; // Gaming, Input, Power profile counts
  return [rows.length];
}
function moduleTabs(labels) {
  const counts = tabCounts();
  return `<div class="module-tabs">${labels.map((label, index) => `<button class="module-tab ${activeModuleTab === index ? 'active' : ''}" aria-pressed="${activeModuleTab === index}" data-tab="${index}">${esc(label)}<b>${counts[index] ?? 0}</b></button>`).join('')}</div>`;
}
function emptyLabel(defaultText) {
  return busy ? 'Loading Windows data...' : scanError ? 'Data unavailable.' : defaultText;
}
function emptyBox(defaultText, filtered = false) {
  const text = filtered ? 'No entries match this filter.' : emptyLabel(defaultText);
  return `<div class="empty" role="status">${esc(text)}</div>`;
}
function settingsRow(iconName, title, detail, titleAttr = '') {
  return `<div class="setting-row"><span class="setting-icon">${svg(iconName)}</span><span class="setting-copy"><b>${esc(title)}</b><small${titleAttr ? ` title="${esc(titleAttr)}"` : ''}>${esc(detail)}</small></span></div>`;
}
function settingsRows(item) {
  return [
    settingsRow('gear', 'Veltrix Optimizer', `Version ${item.version || 'Unavailable'} · Windows x64`),
    settingsRow('shield', 'Windows access', item.admin ? 'Administrator' : 'Standard user'),
    settingsRow('folder', 'Local data folder', item.dataPath || 'Unavailable', item.dataPath || '')
  ];
}
const APP_ICON_RULES = [
  [/python/i, 'external-app-python313.png'],
  [/cmake/i, 'uninst-cmake.png'],
  [/openjdk|java|jdk|jre/i, 'uninst-java.png'],
  [/cloudflare/i, 'uninst-cloudflare.png'],
  [/github/i, 'uninst-github.png'],
  [/\bgit\b/i, 'uninst-git.png'],
  [/visual studio|vs_community|visual c\+\+|vc_redist|application verifier|windows app certification|windows sdk|universal crt/i, 'uninst-visualstudio.png'],
  [/node\.?js/i, 'uninst-nodejs.png'],
  [/nvidia/i, 'uninst-nvidia.png'],
  [/\bamd\b|radeon|ryzen/i, 'uninst-amd.png'],
  [/intel/i, 'uninst-intel.png'],
  [/realtek/i, 'uninst-realtek.png'],
  [/steam/i, 'uninst-steam.png'],
  [/rust(up)?\b|cargo/i, 'uninst-rust.png'],
  [/docker/i, 'uninst-docker.png'],
  [/brave/i, 'uninst-brave.png'],
  [/chrome/i, 'external-app-chrome.png'],
  [/firefox/i, 'external-app-firefox.png'],
  [/edge|webview2/i, 'windows-app-edge.png'],
  [/discord/i, 'external-app-discord.png'],
  [/telegram/i, 'external-app-telegram.png'],
  [/whatsapp/i, 'external-app-whatsapp.png'],
  [/zoom/i, 'external-app-zoom.png'],
  [/7-?zip/i, 'external-app-7zip.png'],
  [/winrar/i, 'external-app-winrar.png'],
  [/vlc/i, 'external-app-vlc.png'],
  [/powershell/i, 'external-app-powershell.png'],
  [/\.net|dotnet/i, 'external-app-dotnet-runtime-8.png'],
  [/directx/i, 'external-app-directx.png'],
  [/bluestacks/i, 'uninst-bluestacks.png'],
  [/mumu/i, 'uninst-mumu.png'],
  [/ldplayer/i, 'uninst-ldplayer.png'],
  [/microsoft|windows update|update for x64|onedrive|office/i, 'uninst-microsoft.png']
];
function appIconFor(name, publisher) {
  const haystack = `${name || ''} ${publisher || ''}`;
  for (const [re, file] of APP_ICON_RULES) if (re.test(haystack)) return `app-icons/${file}`;
  return '';
}
function softwareIconHtml(item, fallbackIcon) {
  const src = appIconFor(item.name, item.publisher);
  return src
    ? `<span class="row-icon has-img"><img class="app-real-icon" src="${esc(src)}" alt="" loading="lazy" draggable="false"><span class="icon-fallback">${svg(fallbackIcon)}</span></span>`
    : `<span class="row-icon">${svg(fallbackIcon)}</span>`;
}
function tileIconHtml(name, iconFile) {
  const fallback = esc(String(name || '?').charAt(0).toUpperCase());
  return iconFile
    ? `<div class="app-icon-tile has-img"><img class="app-real-icon" src="app-icons/${esc(iconFile)}" alt="" loading="lazy" draggable="false"><span class="icon-fallback">${fallback}</span></div>`
    : `<div class="app-icon-tile">${fallback}</div>`;
}
function rowFor(item) {
  if (typeof item !== 'object') return `<div class="data-row"><span class="mono">${esc(item)}</span></div>`;
  if (page === 'software') return `<div class="data-row">${softwareIconHtml(item, 'box')}<div class="row-main"><b title="${esc(item.name)}">${esc(item.name ?? '-')}</b><small title="${esc(item.publisher)}">${esc(item.publisher || 'Unknown publisher')}</small></div><div class="row-col"><small>Version</small><b>${esc(item.version || '-')}</b></div></div>`;
  if (page === 'uninstaller') return `<div class="data-row">${softwareIconHtml(item, 'trash')}<div class="row-main"><b title="${esc(item.name)}">${esc(item.name ?? '-')}</b><small>${esc(item.publisher || 'Unknown publisher')} · ${esc(item.version || '-')}</small></div><button class="button danger-button" data-uninstall="${esc(item.name)}">Uninstall</button></div>`;
  if (page === 'emulators') return `<article class="emulator-card">${iconChip('game')}<div class="emulator-copy"><h3>${esc(item.name || 'Android emulator')}</h3><span class="status-chip">Installed</span></div><p>Supported Android emulator detected on this PC.</p><div class="info-boxes"><div class="info-box"><small>Version</small><b>${esc(item.version || 'Not reported')}</b></div><div class="info-box"><small>Install location</small><b title="${esc(item.location || '')}">${esc(item.location || 'Not reported')}</b></div><div class="info-box"><small>Control</small><b>Stop processes</b></div></div><div class="emulator-actions"><button class="button primary" data-stop-emulator="${esc(item.name)}">Stop processes</button></div></article>`;
  if (page === 'networking') return `<div class="data-row adapter-row"><span class="row-icon">${svg('network')}</span><div class="row-main"><b>${esc(item.Name || 'Unknown adapter')}</b><small>${esc(item.MacAddress || 'Network adapter')}</small></div><span class="status-chip ${item.Status === 'Up' ? '' : 'is-muted'}">${esc(item.Status || 'Unknown')}</span><div class="row-col"><small>Link speed</small><b>${esc(item.LinkSpeed || '-')}</b></div><div class="row-col"><small>IPv4</small><b title="${esc(item.IPv4)}">${esc(item.IPv4 || '-')}</b></div><div class="row-col"><small>Gateway</small><b>${esc(item.Gateway || '-')}</b></div><div class="row-col"><small>DNS servers</small><b title="${esc(item.DNS)}">${esc(item.DNS || '-')}</b></div></div>`;
  if (page === 'startup') return `<div class="data-row startup-row"><span class="row-icon">${svg('rocket')}</span><div class="row-main"><b>${esc(item.name)}</b><small title="${esc(item.command)}">${esc(item.command)}</small></div><span class="source-badge">${esc(item.source || 'Registry')}</span><span class="status-chip ${item.enabled ? '' : 'is-muted'}">${item.enabled ? 'Enabled' : 'Disabled'}</span>${item.scope === 'All Users' && adminSession === false ? `<span class="status-chip is-warn" title="Restart Veltrix as administrator to change machine startup entries">Admin required</span>` : `<button aria-pressed="${Boolean(item.enabled)}" class="toggle ${item.enabled ? 'on' : ''}" data-startup="${esc(item.id)}" data-enabled="${item.enabled ? '0' : '1'}" aria-label="Toggle ${esc(item.name)}"></button>`}</div>`;
  if (page === 'drivers') {
    const ok = item.Status === 'OK';
    const errorCode = item.ErrorCode != null && item.ErrorCode !== 0 ? `Issue ${item.ErrorCode}` : '';
    return `<div class="data-row driver-row"><span class="row-icon">${svg('cpu')}</span><div class="row-main"><b>${esc(item.Name || 'Unknown device')}</b><small>${esc(item.Manufacturer || 'Unknown manufacturer')}</small></div><div class="row-col"><small>Class</small><b>${esc(item.Class || '-')}</b></div><span class="status-chip ${ok ? '' : 'is-warn'}">${ok ? 'Working Normally' : esc(item.Status || 'Review')}</span>${errorCode ? `<span class="error-code-badge">${esc(errorCode)}</span>` : ''}<button class="button" data-action="open_device_manager">Inspect</button></div>`;
  }
  if (page === 'registry') return `<article class="data-row registry-card"><div class="registry-top">${iconChip('database')}<span class="status-chip">${esc(item.kind || 'Run entry')}</span></div><b title="${esc(item.name)}">${esc(item.name ?? '-')}</b><code title="${esc(item.value)}">${esc(item.value ?? '-')}</code><div class="registry-foot"><span><i class="dot"></i>HKCU RUN</span><span>Startup value</span></div></article>`;
  if (page === 'tweaks') return `<div class="setting-row"><span class="setting-icon">${svg('sliders')}</span><span class="setting-copy"><b>${esc(item.name)}</b><small>${esc(item.description)}</small></span><span class="setting-state ${item.state ? 'is-on' : ''}">${item.state == null ? 'Windows default' : item.state ? 'Enabled' : 'Disabled'}</span><button aria-pressed="${Boolean(item.state)}" class="toggle ${item.state ? 'on' : ''}" data-tweak="${esc(item.id)}" data-enabled="${item.state ? '0' : '1'}" aria-label="Toggle ${esc(item.name)}"></button></div>`;
  return `<div class="data-row"><div class="row-main"><b>${esc(item.name || '-')}</b></div></div>`;
}
function emulatorsPage() {
  if (busy) {
    return header('Emulators', 'Manage supported Android emulators, performance settings, and keymaps.', `${button('repair_adb_status', 'Check ADB bridge', true)}${button('emulator_settings', 'Installed apps', true)}`, 'PLAY') + noticeHtml() + `
      <section class="panel empty-panel"><div class="empty" role="status">${esc('Loading Windows data...')}</div></section>
      <div class="status-strip"><span><i class="dot"></i><b>Scanning Windows</b></span><span class="strip-note"><strong>Unavailable</strong></span></div>`;
  }
  if (scanError) {
    return header('Emulators', 'Manage supported Android emulators, performance settings, and keymaps.', `${button('repair_adb_status', 'Check ADB bridge', true)}${button('emulator_settings', 'Installed apps', true)}`, 'PLAY') + noticeHtml() + `
      <section class="panel empty-panel"><div class="empty" role="status">${esc('Data unavailable.')}</div></section>`;
  }
  const engineCards = EMULATORS.map(engine => {
    const detected = emulatorDetected(engine);
    const isInstalled = !!detected;
    const config = emulatorConfigFor(engine.id);
    return `
      <article class="emulator-card">
        ${iconChip(engine.icon)}
        <div class="emulator-copy">
          <h3>${esc(engine.name)}</h3>
          <span class="status-chip ${isInstalled ? '' : 'is-muted'}">${isInstalled ? 'Installed' : 'Not installed'}</span>
        </div>
        <p>${esc(engine.desc)}</p>
        <div class="info-boxes">
          <div class="info-box"><small>Version</small><b>${esc(detected?.version || 'Not installed')}</b></div>
          <div class="info-box"><small>Install location</small><b title="${esc(detected?.location || '')}">${esc(detected?.location || 'Not installed')}</b></div>
          <div class="info-box"><small>Status</small><b>${isInstalled ? 'Ready' : 'Download available'}</b></div>
        </div>
        <div class="emulator-config">
          <details class="config-section">
            <summary>Performance settings</summary>
            <div class="config-grid">
              <label>CPU cores <input type="number" min="1" max="16" value="${config.cpu}" data-engine="${engine.id}" data-config="cpu"></label>
              <label>RAM (MB) <input type="number" min="512" max="16384" step="512" value="${config.ram}" data-engine="${engine.id}" data-config="ram"></label>
              <label>Resolution <select data-engine="${engine.id}" data-config="resolution">${['1280x720', '1920x1080', '2560x1440'].map(value => `<option value="${value}" ${config.resolution === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
              <label>FPS cap <select data-engine="${engine.id}" data-config="fps">${[60, 90, 120].map(value => `<option value="${value}" ${config.fps === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
            </div>
          </details>
          <details class="config-section">
            <summary>Keymap</summary>
            <div class="config-grid">
              <label>Preset <select data-engine="${engine.id}" data-config="keymap">${[['gameloop_1080p', 'GameLoop 1080p'], ['gameloop_1080p_ipad', 'GameLoop 1080p iPad'], ['custom', 'Custom']].map(([value, label]) => `<option value="${value}" ${config.keymap === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
            </div>
          </details>
        </div>
        <div class="emulator-actions">
          <button class="button ${isInstalled ? 'primary' : ''}" data-emulator-open="${engine.id}">Configure engine</button>
          ${isInstalled ? `
            <button class="button" data-stop-emulator="${esc(engine.name)}">Stop processes</button>
            <button class="button" data-action="emulator_folder" data-action-args='{"name":"${engine.id}"}'>Open folder</button>
          ` : `
            <a href="${engine.installUrl}" target="_blank" class="button">Download &amp; Install</a>
          `}
        </div>
      </article>
    `;
  }).join('');
  
  return header('Emulators', 'Manage supported Android emulators, performance settings, and keymaps.', `${button('repair_adb_status', 'Check ADB bridge', true)}${button('emulator_settings', 'Installed apps', true)}`, 'PLAY') + noticeHtml() + `
    <section class="stat-grid">
      ${statCard('game', 'Engines', statValue(EMULATORS.length), 'Supported emulators')}
      ${statCard('power', 'Installed', statValue(rows.length), 'Detected on this PC')}
      ${statCard('shield', 'ADB', 'Bridge', 'Android Debug Bridge')}
    </section>
    <div class="list-heading"><div class="panel-title-row">${iconChip('game')}<div><h3>Emulator engines</h3><small>All supported engines with install status and configuration</small></div></div><span class="panel-meta">${busy ? 'Scanning Windows' : `${rows.length} of ${EMULATORS.length} installed`}</span></div>
    <div class="emulator-grid">${engineCards}</div>
    <section class="panel panel-margin-top">
      <div class="panel-head">
        ${iconChip('mouse')}
        <div class="panel-title"><h3>Global mouse macro</h3><small>Optional Win32 macro for all emulators (requires admin)</small></div>
      </div>
      <div class="audit-actions">
        <button class="button" data-action="toggle_mouse_macro" data-action-args='{"enabled":true}'>Enable macro</button>
        <button class="button" data-action="toggle_mouse_macro" data-action-args='{"enabled":false}'>Disable macro</button>
      </div>
    </section>`;
}
function emulatorDetected(engine) {
  const key = engine.id.replace('_', '');
  const alias = { gameloop: ['gameloop', 'txgameassistant'], gameloop_connect: ['gameloop connect'], mumu: ['mumu'], ldplayer: ['ldplayer'] }[engine.id] || [key];
  return rows.find(r => r.name && alias.some(value => r.name.toLowerCase().includes(value)));
}
function emulatorDetailPage() {
  const engine = EMULATORS.find(item => item.id === emulatorDetail);
  if (!engine) { emulatorDetail = null; return emulatorsPage(); }
  const detected = emulatorDetected(engine);
  const isInstalled = !!detected;
  const config = emulatorConfigFor(engine.id);
  const presets = EMULATOR_PRESETS.map(preset => {
    const active = preset.config.cpu === Number(config.cpu) && preset.config.ram === Number(config.ram) && preset.config.resolution === config.resolution && preset.config.fps === Number(config.fps);
    return `<button class="preset-card ${active ? 'active' : ''}" data-emulator-preset="${preset.id}" data-emulator="${engine.id}" aria-pressed="${active}">
      ${iconChip(preset.icon)}
      <b>${esc(preset.name)}</b>
      <small>${esc(preset.detail)}</small>
    </button>`;
  }).join('');
  const options = (values, current, labelFor = value => value) => values.map(value => `<option value="${esc(value)}" ${String(current) === String(value) ? 'selected' : ''}>${esc(labelFor(value))}</option>`).join('');
  return `<div class="detail-top"><button class="back-link" data-emulator-back>${svg('grid')}All emulators</button><span class="panel-meta">${isInstalled ? `Detected · ${esc(detected?.version || 'Installed')}` : 'Not installed on this PC'}</span></div>` + header(
    engine.name,
    `Configure ${engine.name} performance settings, keymap and maintenance tools.`,
    `${isInstalled ? `<button class="button primary" data-stop-emulator="${esc(engine.name)}">Stop processes</button>` : `<a href="${engine.installUrl}" target="_blank" class="button primary">Download &amp; Install</a>`}`,
    'PLAY'
  ) + noticeHtml() + `
    <section class="status-strip">
      <span><i class="dot ${isInstalled ? 'good' : ''}"></i><b>${isInstalled ? 'Installed' : 'Not installed'}</b></span>
      <span>Location <strong title="${esc(detected?.location || '')}">${esc(detected?.location || '—')}</strong></span>
      <span>Executable <strong>${esc(engine.exe)}</strong></span>
      <span>Profile <strong>${esc(config.cpu)} cores · ${esc(config.ram)} MB · ${esc(config.resolution)} · ${esc(config.fps)} FPS</strong></span>
    </section>
    <section class="panel">
      <div class="panel-head">${iconChip('bolt')}<div class="panel-title"><h3>Performance profile</h3><small>Pick a preset, then fine-tune instance settings.</small></div></div>
      <div class="preset-grid">${presets}</div>
    </section>
    <section class="panel panel-margin-top">
      <div class="panel-head">${iconChip('sliders')}<div class="panel-title"><h3>Instance configuration</h3><small>Saved locally to your Veltrix configuration folder.</small></div><button class="button primary" data-save-emulator="${engine.id}">Save configuration</button></div>
      <div class="config-grid config-grid-detail">
        <label>CPU threads <select data-engine="${engine.id}" data-config="cpu">${options([2, 4, 6, 8], config.cpu)}</select></label>
        <label>Memory (MB) <select data-engine="${engine.id}" data-config="ram">${options([2048, 4096, 6144, 8192, 12288], config.ram)}</select></label>
        <label>Resolution <select data-engine="${engine.id}" data-config="resolution">${options(['1280x720', '900x1600', '1920x1080', '2560x1440'], config.resolution)}</select></label>
        <label>Frame cap <select data-engine="${engine.id}" data-config="fps">${options([30, 60, 90, 120, 144], config.fps)}</select></label>
        <label>Renderer <select data-engine="${engine.id}" data-config="renderer">${options(['directx', 'vulkan', 'opengl'], config.renderer)}</select></label>
        <label>Keymap preset <select data-engine="${engine.id}" data-config="keymap">${options(['gameloop_1080p', 'gameloop_1080p_ipad', 'custom'], config.keymap, value => value.replace(/_/g, ' '))}</select></label>
      </div>
    </section>
    <section class="panel panel-margin-top">
      <div class="panel-head">${iconChip('wrench')}<div class="panel-title"><h3>Engine tools</h3><small>Local maintenance actions for ${esc(engine.name)}.</small></div></div>
      <div class="tool-grid">
        <button class="tool-card" data-action="emulator_clear_cache" data-action-args='{"name":"${engine.id}"}'>${iconChip('trash')}<b>Clear cache</b><small>Remove cached and temp files</small></button>
        <button class="tool-card" data-action="emulator_optimize_priority" data-action-args='{"name":"${engine.id}"}'>${iconChip('power')}<b>High CPU priority</b><small>Start processes at high priority</small></button>
        <button class="tool-card" data-action="emulator_backup_registry" data-action-args='{"name":"${engine.id}"}'>${iconChip('database')}<b>Back up registry entry</b><small>Export uninstall key</small></button>
        <button class="tool-card" data-action="emulator_folder" data-action-args='{"name":"${engine.id}"}'>${iconChip('folder')}<b>Open folder</b><small>Browse install directory</small></button>
        <button class="tool-card" data-action="repair_adb_status" data-action-args='{"name":"${engine.id}"}'>${iconChip('network')}<b>Check ADB bridge</b><small>Start ADB server</small></button>
        <button class="tool-card" data-action="emulator_settings" data-action-args='{"name":"${engine.id}"}'>${iconChip('gear')}<b>Installed apps</b><small>Manage Windows app entries</small></button>
      </div>
    </section>
    ${activityPanel('Activity log', 'No tasks run for this engine yet.', true, 'Emulator activity')}`;
}
function softwarePage() {
  const tabs = ['Installed', 'External', 'Runtimes'];
  const tabRows = rowsForTab(activeModuleTab);
  const publishers = new Set(rows.map(item => item.publisher).filter(Boolean)).size;
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${tabRows.length ? tabRows.map(rowFor).join('') : emptyBox('No entries found.')}`;
  
  const installedContent = activeModuleTab === 0 ? `
    <section class="stat-grid">
      ${statCard('box', 'Installed apps', statValue(rows.length), 'Installed records')}
      ${statCard('folder', 'Publishers', statValue(publishers), 'Unique publishers')}
      ${statCard('shield', 'Scan mode', 'Local', 'Registry inventory')}
    </section>
    <section class="list-panel">
      <div class="panel-head">
        ${iconChip('box')}
        <div class="panel-title"><h3>Installed applications</h3><small>Review installed packages and update through winget.</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search installed applications"></label>
        <select id="package" aria-label="Install approved package" class="select"><option value="">Install approved package</option><option value="7zip">7-Zip</option><option value="vlc">VLC</option><option value="discord">Discord</option><option value="steam">Steam</option><option value="firefox">Firefox</option></select>
      </div>
      <div class="panel-filters">${moduleTabs(['Installed'])}<span class="result-count" aria-live="polite">${tabRows.length} results</span><span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>` : '';
  
  const externalCategories = [
    { name: 'Communication', icon: 'folder', apps: [
      { name: 'Discord', icons: 'external-app-discord.png', desc: 'Voice, video, and text chat for communities.', winget: 'Discord.Discord' },
      { name: 'Telegram', icons: 'external-app-telegram.png', desc: 'Fast, secure messaging across devices.', winget: 'Telegram.TelegramDesktop' },
      { name: 'Slack', desc: 'Team communication and collaboration.', winget: 'SlackTechnologies.Slack' }
    ]},
    { name: 'Browsers', icon: 'box', apps: [
      { name: 'Firefox', icons: 'external-app-firefox.png', desc: 'Privacy-focused open source browser.', winget: 'Mozilla.Firefox' },
      { name: 'Chrome', icons: 'external-app-chrome.png', desc: 'Google\'s fast, secure browser.', winget: 'Google.Chrome' },
      { name: 'Edge', icons: 'windows-app-edge.png', desc: 'Microsoft\'s Chromium-based browser.', winget: 'Microsoft.Edge' }
    ]},
    { name: 'Dependencies & Drivers', icon: 'cpu', apps: [
      { name: '7-Zip', icons: 'external-app-7zip.png', desc: 'High compression file archiver.', winget: '7zip.7zip' },
      { name: 'VC++ Runtimes', icons: 'external-app-vcredist-2015-2022-x64.png', desc: 'Microsoft Visual C++ Redistributables.', winget: 'Microsoft.VCRedist.2015+.x64' },
      { name: '.NET Runtime', icons: 'external-app-dotnet-runtime-8.png', desc: 'Microsoft .NET Desktop Runtime.', winget: 'Microsoft.DotNet.DesktopRuntime.8' }
    ]},
    { name: 'Gaming', icon: 'game', apps: [
      { name: 'Steam', icons: 'external-app-steam.png', desc: 'Valve\'s digital distribution platform.', winget: 'Valve.Steam' },
      { name: 'Epic Games', icons: 'external-app-epic-games.png', desc: 'Epic Games launcher and store.', winget: 'EpicGames.EpicGamesLauncher' },
      { name: 'Battle.net', icons: 'external-app-battle-net.png', desc: 'Blizzard\'s gaming platform.', winget: 'BlizzardEntertainment.BattleNet' }
    ]},
    { name: 'Development', icon: 'gear', apps: [
      { name: 'VS Code', icons: 'external-app-vscode.png', desc: 'Lightweight code editor.', winget: 'Microsoft.VisualStudioCode' },
      { name: 'Git', icons: 'external-app-git.png', desc: 'Distributed version control system.', winget: 'Git.Git' },
      { name: 'Docker', icons: 'uninst-docker.png', desc: 'Container platform for developers.', winget: 'Docker.DockerDesktop' }
    ]},
    { name: 'Media & Creative', icon: 'display', apps: [
      { name: 'VLC', icons: 'external-app-vlc.png', desc: 'Versatile media player.', winget: 'VideoLAN.VLC' },
      { name: 'OBS Studio', icons: 'external-app-obs-studio.png', desc: 'Free streaming and recording software.', winget: 'OBSProject.OBSStudio' },
      { name: 'GIMP', icons: 'external-app-gimp.png', desc: 'Free image editor.', winget: 'GIMP.GIMP' }
    ]}
  ];
  
  let externalContent = '';
  if (activeModuleTab === 1) {
    const catHtml = externalCategories.map(cat => {
      const appHtml = cat.apps.map(app => {
        const wingetName = app.winget.split('.')[0].toLowerCase();
        return `<article class="software-card">${tileIconHtml(app.name, app.icons)}<div class="app-copy"><h4>${esc(app.name)}</h4><small>${esc(app.desc)}</small></div><button class="button primary" data-action="install_package" data-action-args='{"name":"${wingetName}"}'>Install</button></article>`;
      }).join('');
      return `<section class="category-panel"><div class="category-heading">${iconChip(cat.icon)}<div class="category-title"><b>${esc(cat.name)}</b></div></div><div class="software-grid">${appHtml}</div></section>`;
    }).join('');
    externalContent = `<div class="software-categories">${catHtml}</div>`;
  }
  
  const runtimeApps = [
    { name: 'Visual C++ Redistributable 2015-2022', icons: 'external-app-vcredist-2015-2022-x64.png', desc: 'Required by most Windows games and apps.', winget: 'Microsoft.VCRedist.2015+.x64', icon: 'cpu' },
    { name: '.NET Desktop Runtime 8.0', icons: 'external-app-dotnet-runtime-8.png', desc: 'Run .NET desktop applications.', winget: 'Microsoft.DotNet.DesktopRuntime.8', icon: 'code' },
    { name: 'DirectX End-User Runtime', icons: 'external-app-directx.png', desc: 'Legacy DirectX libraries for older games.', winget: 'Microsoft.DirectX', icon: 'game' },
    { name: 'WebView2 Runtime', icons: 'windows-app-edge-webview.png', desc: 'Microsoft Edge WebView2 runtime.', winget: 'Microsoft.WebView2Runtime', icon: 'globe' }
  ];
  
  const runtimeContent = activeModuleTab === 2 ? `
    <section class="stat-grid">
      ${statCard('cpu', 'Essential runtimes', statValue(runtimeApps.length), 'Curated packages')}
    </section>
    <div class="software-categories">
      <section class="category-panel">
        <div class="category-heading">${iconChip('cpu')}<div class="category-title"><b>Windows Runtimes</b></div></div>
        <div class="software-grid">
          ${runtimeApps.map(app => `
            <article class="software-card">
              ${tileIconHtml(app.name, app.icons)}
              <div class="app-copy"><h4>${esc(app.name)}</h4><small>${esc(app.desc)}</small></div>
              <button class="button primary" data-action="install_package" data-action-args='{"name":"${app.winget.split('.')[0].toLowerCase()}"}'>Install</button>
            </article>
          `).join('')}
        </div>
      </section>
    </div>` : '';
  
  return header('Software & apps', 'Install essential gaming runtimes, utilities, and Windows components.', `${button('software_upgrade', 'Upgrade all')}${button('software_refresh', 'Refresh sources', true)}`, 'PLAY') + noticeHtml() + `
    <div class="filter-bar">
      ${moduleTabs(tabs)}
      <span class="result-count" aria-live="polite">${tabRows.length} results</span>
      <span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span>
    </div>
    ${installedContent}
    ${externalContent}
    ${runtimeContent}`;
}
function uninstallerPage() {
  const tabs = ['All Apps', 'Large', 'Recent'];
  const tabRows = rowsForTab(activeModuleTab);
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${tabRows.length ? tabRows.map(rowFor).join('') : emptyBox('No entries found.')}`;
  
  const largeCount = rows.filter(item => item && item.size && item.size > 100 * 1024 * 1024).length;
  const recentCount = rows.filter(item => item && item.installDate && (Date.now() - new Date(item.installDate).getTime()) < 30 * 24 * 60 * 60 * 1000).length;
  
  return header('Uninstaller', 'Remove applications cleanly along with leftover registry keys and files.', `${button('installed_apps', 'Windows Installed apps', true)}`, 'OPTIMIZE') + noticeHtml() + `
    <section class="list-panel uninstaller-panel">
      <div class="panel-head">
        ${iconChip('trash')}
        <div class="panel-title"><h3>Installed desktop apps</h3><small>Open Windows Installed apps to remove an application.</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search by name or publisher"></label>
        <button class="button" data-refresh>Refresh</button>
        ${button('installed_apps', 'Windows Installed apps', true)}
      </div>
      <div class="panel-filters">${moduleTabs(tabs)}<span class="result-count" aria-live="polite">${tabRows.length} results</span><span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>
    <section class="panel leftover-panel panel-margin-top">
      <div class="panel-head">
        ${iconChip('search')}
        <div class="panel-title"><h3>Leftover removal</h3><small>Scan for registry and file leftovers after uninstall</small></div>
      </div>
      <div class="audit-note"><i class="dot"></i>Select an app from the list above, then use the leftover scanner to find and remove residual files and registry entries.</div>
      <div class="audit-actions">
        <button class="button" data-action="scan_leftovers" disabled>Scan for leftovers</button>
        <button class="button primary" data-action="remove_leftovers" disabled>Remove selected</button>
      </div>
    </section>`;
}

function networkingPage() {
  const tabRows = rowsForTab(activeModuleTab);
  const connected = rows.filter(item => item && item.Status === 'Up');
  const dnsValues = [...new Set(connected.flatMap(item => String(item.DNS || '').split(',').map(v => v.trim()).filter(Boolean)))];
  const unavailable = busy || scanError;
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${tabRows.length ? tabRows.map(rowFor).join('') : emptyBox('No entries found.')}`;
  const listPanel = `
    <section class="list-panel">
      <div class="panel-head">
        ${iconChip('network')}
        <div class="panel-title"><h3>Network adapters</h3><small>Current Windows adapter configuration</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search adapters"></label>
      </div>
      <div class="panel-filters"><span class="result-count" aria-live="polite">${tabRows.length} results</span><span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>`;
  
  const diagnosticsTab = activeModuleTab === 0;
  const dnsTab = activeModuleTab === 1;
  const optimizationTab = activeModuleTab === 2;
  
  let diagnosticsContent = '';
  if (diagnosticsTab) {
    diagnosticsContent = `
      <section class="panel audit-card" aria-label="Connection diagnostics">
        <div class="panel-head">
          <div class="panel-title-row">${iconChip('activity')}<div><h3>Connection quality audit</h3><small>Live adapter telemetry for latency, drops, and routing.</small></div></div>
          <div class="head-actions">${button('network_diagnostics', 'Run diagnostics')}${button('network_ping', 'Test latency', true)}</div>
        </div>
        <div class="mini-metrics">
          <div class="mini-metric"><small>Adapters</small><strong>${unavailable ? 'Unavailable' : rows.length}</strong></div>
          <div class="mini-metric"><small>Connected</small><strong>${unavailable ? 'Unavailable' : connected.length}</strong></div>
          <div class="mini-metric"><small>Connection status</small><strong class="${unavailable ? '' : connected.length ? 'good' : ''}">${unavailable ? 'Unavailable' : connected.length ? 'Online' : 'Offline'}</strong></div>
          <div class="mini-metric"><small>DNS servers</small><strong class="is-compact" title="${esc(dnsValues.join(', '))}">${unavailable ? 'Unavailable' : dnsValues.length ? dnsValues.join(', ') : 'Not set'}</strong></div>
        </div>
        <div class="audit-note"><i class="dot ${connected.length ? 'good' : ''}"></i>${busy ? 'Scanning adapters...' : scanError ? 'Adapter data unavailable.' : connected.length ? `${connected.length} active connection${connected.length === 1 ? '' : 's'} detected.` : 'No active connections detected.'} Run diagnostics for burst ping, jitter, and bufferbloat analysis.</div>
        <div class="latency-breakdown hidden" id="latency-breakdown"></div>
      </section>
      ${listPanel}
    `;
  }
  
  let dnsContent = '';
  if (dnsTab) {
    dnsContent = `
      <section class="panel audit-card" aria-label="DNS configuration">
        <div class="panel-head">
          <div class="panel-title-row">${iconChip('network')}<div><h3>DNS configuration</h3><small>Choose a DNS preset for all active adapters.</small></div></div>
        </div>
        <div class="mini-metrics">
          <div class="mini-metric"><small>Current DNS</small><strong class="is-compact" title="${esc(dnsValues.join(', '))}">${unavailable ? 'Unavailable' : dnsValues.length ? dnsValues.join(', ') : 'Automatic'}</strong></div>
          <div class="mini-metric"><small>Adapters</small><strong>${unavailable ? 'Unavailable' : connected.length}</strong></div>
        </div>
        <div class="audit-actions">
          <select id="dns" aria-label="DNS preset" class="select"><option value="">Change DNS preset</option><option>Automatic</option><option>Cloudflare</option><option>Google</option><option>Quad9</option></select>
          ${button('flush_dns', 'Flush DNS', true)}
        </div>
        <div class="audit-note"><i class="dot good"></i>Changes apply to all active network adapters immediately.</div>
      </section>
      ${listPanel}
    `;
  }
  
  let optimizationContent = '';
  if (optimizationTab) {
    optimizationContent = `
      <section class="panel audit-card" aria-label="Network optimization">
        <div class="panel-head">
          <div class="panel-title-row">${iconChip('wrench')}<div><h3>Network optimization</h3><small>Reset Winsock, TCP/IP stack, and flush caches.</small></div></div>
        </div>
        <div class="mini-metrics">
          <div class="mini-metric"><small>Actions available</small><strong>3</strong></div>
        </div>
        <div class="audit-actions">
          ${button('network_reset', 'Reset network stack')}
          ${button('flush_dns', 'Flush DNS cache', true)}
          ${button('network_ping', 'Test latency', true)}
        </div>
        <div class="audit-note"><i class="dot"></i>Network stack reset may interrupt your connection and requires a Windows restart to complete.</div>
      </section>
      ${listPanel}
    `;
  }
  
  return header('Networking', 'Diagnostics, DNS switching, latency profiling, and TCP tuning.', '', 'OPTIMIZE') + noticeHtml() + `
    <div class="filter-bar">
      ${moduleTabs(['Diagnostics', 'DNS', 'Optimization'])}
      <span class="result-count" aria-live="polite">${tabRows.length} results</span>
      <span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span>
    </div>
    ${diagnosticsContent}
    ${dnsContent}
    ${optimizationContent}`;
}
function startupPage() {
  const tabs = ['All', 'Registry', 'Folder', 'Task', 'Store', 'Service', 'Enabled', 'Disabled'];
  const tabRows = rowsForTab(activeModuleTab);
  const enabled = rows.filter(item => item && item.enabled).length;
  const disabled = rows.filter(item => item && !item.enabled).length;
  const sources = [...new Set(rows.map(item => item.source).filter(Boolean))];
  const sourceCounts = {};
  sources.forEach(src => {
    sourceCounts[src] = rows.filter(item => item.source === src).length;
  });
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${tabRows.length ? tabRows.map(rowFor).join('') : emptyBox('No entries found.')}`;
  
  const statusItems = [
    `<span><i class="dot"></i><b>${rows.length} total</b></span>`,
    `<span><i class="dot good"></i><b>${enabled} enabled</b></span>`,
    `<span><i class="dot"></i><b>${disabled} disabled</b></span>`
  ];
  sources.forEach(src => {
    const count = sourceCounts[src] || 0;
    if (count > 0) {
      statusItems.push(`<span><i class="dot"></i><b>${count} ${src}</b></span>`);
    }
  });
  
  return header('Startup Apps', 'Inspect and manage apps that launch automatically with Windows.', `${button('startup_folder', 'Startup folder', true)}${button('startup_settings', 'Startup settings', true)}${button('task_manager', 'Task Manager', true)}`, 'OPTIMIZE') + noticeHtml() + `
    <div class="status-strip">
      ${statusItems.join('')}
      <span class="strip-note">Changes are reversible and match Windows startup controls.</span>
    </div>
    <section class="list-panel">
      <div class="panel-head">
        ${iconChip('rocket')}
        <div class="panel-title"><h3>Startup entries</h3><small>All sources: Registry, Startup folders, Scheduled tasks, Store apps, Services</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search by name, command, or source"></label>
        <button class="button" data-refresh>Refresh</button>
      </div>
      <div class="panel-filters">${moduleTabs(tabs)}<span class="result-count" aria-live="polite">${tabRows.length} results</span><span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>`;
}
function driversPage() {
  const tabRows = rowsForTab(activeModuleTab);
  const issues = rows.filter(item => item && item.Status && item.Status !== 'OK').length;
  const classes = new Set(rows.map(item => item && item.Class).filter(Boolean)).size;
  const display = rows.find(item => /display|video|gpu/i.test(item?.Class || ''))?.Name || '—';
  const signed = typeof system.driversSigned === 'number' ? system.driversSigned : 0;
  const unsigned = typeof system.driversUnsigned === 'number' ? system.driversUnsigned : 0;
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${tabRows.length ? tabRows.map(rowFor).join('') : emptyBox('No entries found.')}`;
  return header('Hardware drivers', 'Verify driver signatures, inspect health, and install updates.', `${button('scan_drivers', 'Scan hardware')}${button('drivers_check_updates', 'Check updates', true)}${button('drivers_install_inf', 'Install .INF', true)}${button('open_device_manager', 'Device Manager', true)}`, 'SYSTEM') + noticeHtml() + `
    <div class="audit-line"><i class="dot ${issues ? 'warn' : 'good'}"></i>${busy ? 'Hardware audit running...' : scanError ? 'Audit unavailable' : `Audit complete · ${rows.length} controllers / ${issues} alert${issues === 1 ? '' : 's'}`}</div>
    <section class="stat-grid four">
      ${statCard('grid', 'Monitored devices', statValue(`${rows.length} Devices`), 'PnP controllers enumerated')}
      ${statCard('shield', 'System bus health', statValue(issues ? `${issues} Need attention` : '0 Issues'), issues ? 'Inspect flagged controllers' : 'No reported issues')}
      ${statCard('display', 'Primary display GPU', statValue(display), display !== '—' ? 'PnP display device' : 'No display device reported')}
      ${statCard('cpu', 'Device classes', statValue(classes), 'Hardware categories')}
    </section>
    <section class="stat-grid four stat-grid-secondary">
      ${statCard('shield', 'Signed drivers', statValue(signed), 'Verified driver signatures')}
      ${statCard('shield', 'Unsigned drivers', statValue(unsigned), unsigned ? 'Review required' : 'None detected')}
    </section>
    <section class="list-panel">
      <div class="panel-head">
        ${iconChip('cpu')}
        <div class="panel-title"><h3>Hardware devices</h3><small>Plug-and-play device inventory</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search hardware or vendor"></label>
      </div>
      <div class="panel-filters">${moduleTabs(['All devices', 'Updates', 'Alerts'])}<span class="result-count" aria-live="polite">${tabRows.length} results</span><span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>`;
}

function tweaksPage() {
  const tabRows = rowsForTab(activeModuleTab);
  const enabled = rows.filter(item => item && item.state === true).length;
  const percent = rows.length ? Math.round(enabled / rows.length * 100) : 0;
  const synergyCategories = ['Gaming', 'CPU', 'Memory', 'Services', 'Privacy', 'Explorer', 'Taskbar', 'Appearance'];
  const groups = synergyCategories.map(cat => {
    const items = tabRows.filter(item => (item.group || 'Other') === cat);
    if (!items.length) return '';
    return `<section class="category-panel"><div class="category-heading">${iconChip('sliders')}<div class="category-title"><b>${esc(cat)}</b><small>Windows preference group</small></div><span class="category-count">${items.length}</span></div><div class="category-list">${items.map(rowFor).join('')}</div></section>`;
  }).join('');
  const otherItems = tabRows.filter(item => !synergyCategories.includes(item.group || 'Other'));
  const otherGroup = otherItems.length ? `<section class="category-panel"><div class="category-heading">${iconChip('sliders')}<div class="category-title"><b>Other</b><small>Windows preference group</small></div><span class="category-count">${otherItems.length}</span></div><div class="category-list">${otherItems.map(rowFor).join('')}</div></section>` : '';
  
  const quickToggles = `
    <section class="quick-toggles" aria-label="Recommended quick toggles">
      <div class="quick-toggles-head">
        ${iconChip('bolt')}
        <div class="quick-toggles-title"><b>Recommended</b><small>One-click optimizations with saved rollback</small></div>
      </div>
      <div class="toggle-grid">
        <article class="toggle-card">
          <div class="toggle-icon">${iconChip('sliders')}</div>
          <div class="toggle-copy"><b>General Tweaks</b><span class="badge badge-green">RECOMMENDED</span><small>Disables GameDVR capture and lifts network throttling for smoother frame pacing.</small></div>
          <div class="toggle-action">
            <button class="button primary" data-action="apply_gaming_tweaks" ${actionRunning || busy || scanError ? 'disabled' : ''}>Apply</button>
            <button class="button" data-action="undo_gaming_tweaks" ${actionRunning || busy || scanError ? 'disabled' : ''}>Undo</button>
          </div>
        </article>
        <article class="toggle-card">
          <div class="toggle-icon">${iconChip('activity')}</div>
          <div class="toggle-copy"><b>Mouse Acceleration</b><span class="badge badge-green">RECOMMENDED</span><small>Turns off Windows Enhance pointer precision. Undo restores acceleration.</small></div>
          <div class="toggle-action">
            <button class="button primary" data-action="toggle_mouse_acceleration" data-action-args='{"enabled":true}' ${actionRunning || busy || scanError ? 'disabled' : ''}>Disable</button>
            <button class="button" data-action="undo_mouse_acceleration" ${actionRunning || busy || scanError ? 'disabled' : ''}>Undo</button>
          </div>
        </article>
        <article class="toggle-card">
          <div class="toggle-icon">${iconChip('bolt')}</div>
          <div class="toggle-copy"><b>Windows Power Plan</b><span class="badge badge-orange">POWER POLICY</span><small>Creates and activates Veltrix Maximum Performance — High Performance base on laptops, Ultimate Performance base on desktops. Restore returns to your previous plan.</small></div>
          <div class="toggle-action">
            <button class="button primary" data-action="activate_performance_plan" ${actionRunning || busy || scanError ? 'disabled' : ''}>Set Active</button>
            <button class="button" data-action="restore_power_plan" ${actionRunning || busy || scanError ? 'disabled' : ''}>Restore</button>
          </div>
        </article>
        <article class="toggle-card">
          <div class="toggle-icon">${iconChip('shield')}</div>
          <div class="toggle-copy"><b>Hyper-V Disable</b><span class="badge badge-amber">REBOOT REQUIRED</span><small>Stops the Windows hypervisor from launching at the next boot. Requires restart.</small></div>
          <div class="toggle-action">
            <button class="button primary" data-action="disable_hyperv" ${actionRunning || busy || scanError ? 'disabled' : ''}>Disable</button>
            <button class="button" data-action="enable_hyperv" ${actionRunning || busy || scanError ? 'disabled' : ''}>Enable</button>
          </div>
        </article>
      </div>
    </section>
  `;

  const body = tabRows.length
    ? `<div class="workbench-stack"><div class="empty filter-empty" id="no-matches" hidden>No preferences match your search.</div>${groups}${otherGroup}</div>`
    : `<div class="workbench-stack"><div class="empty" role="status">${esc(emptyLabel('No preference entries found.'))}</div></div>`;
  return header('System & Kernel Tweaks', 'Tune Windows gaming flags, CPU scheduling priorities, and background service overhead.', `${button('undo_tweak', 'Undo last change', true)}<span class="status-chip count-chip">${busy ? 'Scanning' : scanError ? 'Unavailable' : `${enabled} / ${rows.length} OPTIMIZED (${percent}%)`}</span>`, 'OPTIMIZE') + noticeHtml() + `
    <div class="filter-bar">
      ${moduleTabs(['All tweaks', 'Enabled', 'Disabled'])}
      <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search tweaks and options..."></label>
      <span class="result-count" aria-live="polite">${tabRows.length} results</span>
      <span class="panel-meta">${busy ? 'Scanning Windows' : `${tabRows.length} listed`}</span>
    </div>
    ${quickToggles}
    ${body}`;
}
function registryPage() {
  const tabs = ['Gaming', 'Input', 'Power'];
  const tabRows = rowsForTab(activeModuleTab);
  
  const gamingProfiles = [
    { id: 'gameMode', name: 'Game Mode', desc: 'Prioritizes foreground games for consistent frame pacing.', key: 'HKCU\\Software\\Microsoft\\GameBar', value: 'AutoGameModeEnabled', enabled: true },
    { id: 'gameDVR', name: 'Game DVR', desc: 'Disables background game recording to reduce overhead.', key: 'HKCU\\Software\\Microsoft\\GameBar', value: 'AutoGameModeEnabled', enabled: false },
    { id: 'networkThrottling', name: 'Network Throttling', desc: 'Lifts network throttling for low-latency gaming.', key: 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile', value: 'NetworkThrottlingIndex', enabled: true },
    { id: 'gpuScheduling', name: 'GPU Scheduling', desc: 'Enables hardware-accelerated GPU scheduling.', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', value: 'HAGS', enabled: true }
  ];
  
  const inputProfiles = [
    { id: 'mouseAccel', name: 'Mouse Acceleration', desc: 'Disables Enhance Pointer Precision for raw input.', key: 'HKCU\\Control Panel\\Mouse', value: 'MouseEnhance', enabled: false },
    { id: 'touchKeyboard', name: 'Touch Keyboard', desc: 'Prevents touch keyboard from auto-showing.', key: 'HKCU\\Software\\Microsoft\\TabletTip\\1.7', value: 'EnableDesktopModeAutoInvoke', enabled: false },
    { id: 'tabletMode', name: 'Tablet Mode', desc: 'Disables automatic tablet mode switching.', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\ImmersiveShell', value: 'TabletMode', enabled: false }
  ];
  
  const powerProfiles = [
    { id: 'ultimatePerformance', name: 'Ultimate Performance', desc: 'Activates Ultimate Performance power plan (desktop only).', key: 'powercfg', value: 'ultimate', enabled: true },
    { id: 'hibernate', name: 'Hibernate', desc: 'Disables hibernation to free disk space.', key: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Power', value: 'HibernateEnabled', enabled: false },
    { id: 'fastStartup', name: 'Fast Startup', desc: 'Disables fast startup for cleaner boots.', key: 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power', value: 'HiberbootEnabled', enabled: false },
    { id: 'usbSelectiveSuspend', name: 'USB Selective Suspend', desc: 'Disables USB selective suspend for device stability.', key: 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\USB', value: 'SelectiveSuspend', enabled: false }
  ];
  
  const profiles = {
    Gaming: gamingProfiles,
    Input: inputProfiles,
    Power: powerProfiles
  };
  
  const currentProfiles = profiles[tabs[activeModuleTab]] || [];
  
  const profileCards = currentProfiles.map(p => `
    <article class="registry-card">
      <div class="registry-top">${iconChip('shield')}<span class="status-chip">${esc(p.name)}</span></div>
      <b>${esc(p.name)}</b>
      <small>${esc(p.desc)}</small>
      <div class="registry-foot">
        <span><i class="dot good"></i>${p.enabled ? 'Active' : 'Inactive'}</span>
        <button class="button primary" data-action="apply_registry_profile" data-action-args='{"id":"${p.id}"}'>Apply</button>
      </div>
    </article>
  `).join('');
  
  const body = `<div class="empty" id="no-matches" hidden>No entries match your search.</div>${rows.length ? `<div class="registry-grid">${rows.map(rowFor).join('')}</div>` : emptyBox('No entries found.')}`;
  
  return header('Registry fixes', 'Apply verified registry tuning profiles with safe rollback.', `<button class="button primary" data-registry="backup">Backup startup key</button><button class="button" data-registry="restore">Restore backup</button>`, 'SYSTEM') + noticeHtml() + `
    <div class="filter-bar">
      ${moduleTabs(tabs)}
      <span class="result-count" aria-live="polite">${currentProfiles.length} profiles</span>
      <span class="panel-meta">${busy ? 'Scanning Windows' : `${currentProfiles.filter(p => p.enabled).length} active`}</span>
    </div>
    <div class="registry-grid">${profileCards}</div>
    <section class="list-panel registry-panel panel-margin-top">
      <div class="panel-head">
        ${iconChip('database')}
        <div class="panel-title"><h3>Startup registry entries</h3><small>Current-user Run key values on this PC</small></div>
        <label class="search">${svg('search')}<input id="filter" type="search" aria-label="Filter results" placeholder="Search startup entries"></label>
        <span class="status-chip">HKCU · Current user</span>
      </div>
      <div class="panel-filters"><span class="result-count" aria-live="polite">${rows.length} entries</span><span class="panel-meta">${busy ? 'Scanning Windows' : 'Current user scope'}</span></div>
      <div class="list-body" id="rows">${body}</div>
    </section>
    ${activityPanel('Execution log', 'Ready. Registry profile changes are tracked here.', true, 'Registry log')}`;
}

function repairPage() {
  const tabs = [
    { label: 'System', category: 'System' },
    { label: 'Network', category: 'Network' },
    { label: 'Storage', category: 'Storage' }
  ];
  
  const currentCategory = tabs[activeModuleTab]?.category || 'System';
  const filteredTools = rows.filter(t => t.category === currentCategory);
  
  const grid = (busy || scanError) && activeModuleTab === 0
    ? `<section class="panel empty-panel"><div class="empty" role="status">${esc(busy ? 'Loading Windows data...' : 'Data unavailable.')}</div></section>`
    : `<div class="repair-grid">${filteredTools.map(tool => {
      const available = tool.status === 'Available';
      return `<article class="repair-card">${iconChip('wrench')}<h3>${esc(tool.name)}</h3><small class="command-label">${esc(tool.command)}</small><p>${esc(tool.description)}</p><span class="repair-access">${tool.admin ? 'Requires administrator' : 'No elevation required'}</span><div class="repair-foot"><span class="status-line"><i class="dot ${available ? 'good' : ''}"></i>${esc(tool.status || 'Unavailable')}</span>${available ? button(tool.command, 'Run') : `<span class="status-chip is-muted">${esc(tool.status || 'Unavailable')}</span>`}</div></article>`;
    }).join('')}</div>`;
  
  const ready = actionRunning ? 'Running' : busy ? 'Scanning' : scanError ? 'Unavailable' : 'Ready';
  const statusText = actionRunning ? 'Executing the selected repair tool...' : busy ? 'Scanning available repair tools...' : scanError ? 'Repair tool scan failed. Retry from the header.' : 'Select a repair tool to begin.';
  
  return header('Windows Repair Center', 'Diagnose and restore damaged Windows system components.', '', 'SYSTEM') + noticeHtml() + `
    <div class="filter-bar">
      ${moduleTabs(tabs.map(t => t.label))}
      <span class="result-count" aria-live="polite">${filteredTools.length} tools</span>
      <span class="panel-meta">${busy ? 'Scanning Windows' : `${filteredTools.length} listed`}</span>
    </div>
    ${grid}
    <div class="status-banner">
      <span class="banner-icon">${svg('info')}</span>
      <div><b>SYSTEM ${busy ? 'SCANNING' : scanError ? 'UNAVAILABLE' : actionRunning ? 'BUSY' : 'READY'}</b><small>${statusText}</small></div>
      <span class="status-chip ${ready === 'Ready' ? '' : 'is-muted'}">${ready}</span>
    </div>
    ${activityPanel('Repair log', 'Ready. Select any diagnostic repair tool above to execute safe automated system repairs.', true, 'Repair log')}`;
}
function settingsPage() {
  const info = rows[0] || {};
  const themes = [
    ['system', 'System', 'Follow Windows', 'system'],
    ['light', 'Porcelain', 'Light environment', 'light'],
    ['dark', 'Obsidian Glass', 'Dark environment', 'dark']
  ];
  const tiles = themes.map(([value, label, detail]) => `<button type="button" class="theme-tile ${themePref === value ? 'active' : ''}" data-theme-choice="${value}" aria-pressed="${themePref === value}"><span class="theme-swatch swatch-${value}"><i></i><i></i><i></i></span><span class="theme-copy"><b>${esc(label)}</b><small>${esc(detail)}</small></span><i class="tile-check"></i></button>`).join('');
  const logHtml = activity.length
    ? `<div class="log-box">${activityItemsHtml('No diagnostics exported this session.')}</div>`
    : `<div class="log-box"><div class="activity-footer">No diagnostics exported this session.</div></div>`;
  return header('Settings', 'Shape the workspace around the way you use Veltrix.', `${button('open_config_folder', 'Open config folder', true)}`, 'SYSTEM') + noticeHtml() + `
    <section class="panel appearance-card">
      <div class="card-heading"><div><h2>Appearance</h2><p>Choose a light or dark environment, or follow Windows automatically.</p></div></div>
      <div class="theme-grid">${tiles}</div>
      <p class="card-note">Theme changes apply immediately and are remembered on this PC.</p>
    </section>
    <section class="panel appearance-card panel-margin-top">
      <div class="card-heading"><div><h2>Wallpaper</h2><p>Generate and set Veltrix-branded wallpapers for your desktop.</p></div></div>
      <div class="audit-actions">
        <button class="button primary" data-action="generate_wallpaper" data-action-args='{"theme":"light"}'>Generate Light</button>
        <button class="button primary" data-action="generate_wallpaper" data-action-args='{"theme":"dark"}'>Generate Dark</button>
        <button class="button" data-action="set_wallpaper" data-action-args='{"theme":"light"}'>Set Light</button>
        <button class="button" data-action="set_wallpaper" data-action-args='{"theme":"dark"}'>Set Dark</button>
      </div>
    </section>
    <section class="panel appearance-card panel-margin-top">
      <div class="card-heading"><div><h2>Experience</h2><p>Fine-tune interaction behavior and animations.</p></div></div>
      <div class="settings-list">
        <div class="setting-row">
          ${iconChip('volume')}
          <div class="setting-copy"><b>Interaction sounds</b><small>Play subtle sounds for actions and notifications</small></div>
          <span class="setting-state">Off</span>
          <button class="toggle" data-action="toggle_sounds" aria-pressed="false" aria-label="Toggle interaction sounds"></button>
        </div>
        <div class="setting-row">
          ${iconChip('eye')}
          <div class="setting-copy"><b>Reduce motion</b><small>Minimize animations and transitions</small></div>
          <span class="setting-state">Off</span>
          <button class="toggle" data-action="toggle_reduce_motion" aria-pressed="false" aria-label="Toggle reduce motion"></button>
        </div>
        <div class="setting-row">
          ${iconChip('refresh')}
          <div class="setting-copy"><b>Replay quick tour</b><small>Show the guided tour again</small></div>
          <span class="setting-state"></span>
          <button class="button secondary" data-action="replay_tour">Replay</button>
        </div>
        <div class="setting-row">
          ${iconChip('info')}
          <div class="setting-copy"><b>Show welcome screen</b><small>Display welcome on next launch</small></div>
          <span class="setting-state"></span>
          <button class="button secondary" data-action="show_welcome">Show</button>
        </div>
      </div>
    </section>
    <div class="settings-grid">
      <section class="panel info-card">
        <div class="card-heading"><div><h2>Local workspace</h2><p>Version and session details reported by the desktop app.</p></div></div>
        <div class="settings-list">${settingsRows(info).join('')}</div>
      </section>
      <section class="panel info-card">
        <div class="card-heading"><div><h2>Diagnostics</h2><p>Export local diagnostics to a text file for troubleshooting. Nothing leaves this PC automatically.</p></div></div>
        <div class="diagnostics-actions">${button('export_diagnostics', 'Export diagnostics')}</div>
        ${logHtml}
      </section>
    </div>
    <section class="panel about-card">
      <div class="about-copy">
        <h2>About Veltrix Optimizer</h2>
        <p>Native Windows client and local configuration.</p>
        <p>Version ${esc(info.version || 'Unavailable')} · Windows x64</p>
        <p>Local only. No account, cloud sync, or background telemetry.</p>
      </div>
      <div class="about-side"><span class="status-chip">${info.admin ? 'Administrator session' : 'Standard user session'}</span><small>VELTRIX OPTIMIZER</small></div>
    </section>`;
}
function modulePage() {
  if (page === 'emulators') return emulatorDetail ? emulatorDetailPage() : emulatorsPage();
  if (page === 'software') return softwarePage();
  if (page === 'tweaks') return tweaksPage();
  if (page === 'uninstaller') return uninstallerPage();
  if (page === 'networking') return networkingPage();
  if (page === 'startup') return startupPage();
  if (page === 'drivers') return driversPage();
  if (page === 'registry') return registryPage();
  if (page === 'repair') return repairPage();
  if (page === 'settings') return settingsPage();
  return header('Overview', 'Your Windows system at a glance.');
}

function shell(content) {
  return `<div class="app-frame"><div class="app-shell">
    <aside class="sidebar">
      <div class="brand"><span class="brand-mark">V</span><span class="brand-name">VEL<span>TRIX</span></span><span class="brand-tag">OPTIMIZER</span></div>
      <label class="side-search">${svg('search')}<input type="search" data-search-shortcut aria-label="Search pages and actions" placeholder="Search pages"><kbd>Ctrl+K</kbd></label>
      <div class="side-scroll">${['PLAY', 'OPTIMIZE', 'SYSTEM'].map(group => `<div class="nav-group"><div class="group-label">${group}</div>${nav.filter(item => item[0] === group).map(item => `<button class="nav-item ${page === item[1] ? 'active' : ''}" data-page="${item[1]}">${svg(item[3])}<span>${item[2]}</span>${page === item[1] ? '<i class="active-dot"></i>' : ''}</button>`).join('')}</div>`).join('')}</div>
      <div class="side-footer"><div class="user-dot">V</div><span><b>VELTRIX</b><small>Local workspace</small></span><span class="local-indicator" aria-label="Local-only mode">LOCAL ONLY</span></div>
    </aside>
    <main>${notice ? `<div class="notice ${noticeKind}" role="status">${esc(notice)}</div>` : ''}${content}</main>
  </div></div>`;
}
function render() {
  applyTheme();
  document.querySelector('#app').innerHTML = shell(page === 'overview' ? overview() : modulePage());
  document.querySelectorAll('[data-page]').forEach(element => element.onclick = () => {
    if (page === element.dataset.page) return;
    page = element.dataset.page;
    activeModuleTab = 0;
    emulatorDetail = null;
    searchText = '';
    refresh(true);
  });
  const pageSearch = document.querySelector('[data-search-shortcut]');
  if (pageSearch) {
    pageSearch.oninput = () => {
      const query = pageSearch.value.trim().toLowerCase();
      document.querySelectorAll('.nav-item').forEach(item => { item.hidden = Boolean(query) && !item.textContent.toLowerCase().includes(query); });
    };
    pageSearch.addEventListener('keydown', event => {
      if (event.key === 'Enter') document.querySelector('.nav-item:not([hidden])')?.click();
      if (event.key === 'Escape') { pageSearch.value = ''; pageSearch.oninput(); pageSearch.blur(); }
    });
    document.onkeydown = event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); pageSearch.focus(); }
    };
  }
  document.querySelectorAll('#refresh, [data-refresh]').forEach(element => {
    element.disabled = actionRunning || !window.__TAURI__;
    element.onclick = () => refresh();
  });
  document.querySelector('[data-retry]')?.addEventListener('click', refresh);
  const bind = (selector, handler) => document.querySelectorAll(selector).forEach(element => {
    element.disabled = actionRunning || !window.__TAURI__;
    element.onclick = () => handler(element);
  });
  bind('[data-action]', async element => {
    const { action } = element.dataset;
    const label = element.textContent.trim();
    const prompt = actionPrompts[action];
    if (!prompt || await confirmAction(prompt)) {
      let actionArgs = null;
      if (element.dataset.actionArgs) {
        try { actionArgs = JSON.parse(element.dataset.actionArgs); } catch { actionArgs = null; }
      }
      if (actionArgs && typeof actionArgs === 'object') return runTask(label, 'run_action', { action, args: actionArgs }, true);
      return runTask(label, 'run_action', { action }, true);
    }
  });
  bind('[data-tweak]', async ({ dataset }) => {
    if (await confirmAction('Change this Windows setting? The previous value will be saved.')) return runTask('Change Windows tweak', 'set_tweak', { args: { id: dataset.tweak, enabled: dataset.enabled === '1' } }, true);
  });
  bind('[data-startup]', ({ dataset }) => runTask(`Update startup: ${dataset.startup}`, 'set_startup_entry', { args: { id: dataset.startup, enabled: dataset.enabled === '1' } }, true));
  bind('[data-uninstall]', async ({ dataset }) => {
    if (await confirmAction(`Launch the official uninstaller for ${dataset.uninstall}? Follow the uninstaller window to finish removal.`)) return runTask(`Uninstall ${dataset.uninstall}`, 'uninstall_app', { args: { name: dataset.uninstall } }, true);
  });
  bind('[data-registry]', async ({ dataset }) => {
    const backup = dataset.registry === 'backup';
    if (await confirmAction(backup ? 'Save current startup entries? This replaces the previous Veltrix startup backup.' : 'Import the saved startup registry backup? Existing entries with matching names will be overwritten.')) return runTask(backup ? 'Back up startup key' : 'Restore startup key', backup ? 'backup_registry' : 'restore_registry', undefined, true);
  });
  bind('[data-stop-emulator]', async ({ dataset }) => {
    const label = dataset.stopEmulator;
    const name = ['GameLoop', 'LDPlayer', 'MuMu'].find(value => label.toLowerCase().includes(value.toLowerCase()));
    if (name && await confirmAction(`Stop ${label} processes? Unsaved work in the emulator may be lost.`)) return runTask(`Stop ${name}`, 'stop_emulator', { args: { name } }, true);
  });
  document.querySelectorAll('[data-clear-activity]').forEach(element => element.onclick = () => { activity.length = 0; render(); });
  document.querySelectorAll('[data-theme-choice]').forEach(element => element.onclick = () => {
    if (!THEMES.includes(element.dataset.themeChoice)) return;
    themePref = element.dataset.themeChoice;
    saveThemePref(themePref);
    applyTheme();
    render();
  });
  document.querySelectorAll('[data-tab]').forEach(element => element.onclick = () => { activeModuleTab = Number(element.dataset.tab); render(); });
  document.querySelectorAll('[data-emulator-open]').forEach(element => element.onclick = () => { emulatorDetail = element.dataset.emulatorOpen; render(); });
  document.querySelectorAll('[data-emulator-back]').forEach(element => element.onclick = () => { emulatorDetail = null; render(); });
  document.querySelectorAll('[data-emulator-preset]').forEach(element => element.onclick = () => {
    const preset = EMULATOR_PRESETS.find(item => item.id === element.dataset.emulatorPreset);
    if (!preset) return;
    storeEmulatorConfig(element.dataset.emulator, preset.config);
    render();
  });
  document.querySelectorAll('[data-config]').forEach(element => {
    const commit = () => {
      const numeric = ['cpu', 'ram', 'fps'].includes(element.dataset.config);
      const value = numeric ? Number(element.value) : element.value;
      if (numeric && !Number.isFinite(value)) return;
      storeEmulatorConfig(element.dataset.engine, { [element.dataset.config]: value });
    };
    element.addEventListener('change', commit);
  });
  document.querySelectorAll('[data-save-emulator]').forEach(element => {
    element.disabled = actionRunning || !window.__TAURI__;
    element.onclick = () => {
      const id = element.dataset.saveEmulator;
      const engine = EMULATORS.find(item => item.id === id);
      if (!engine) return;
      const config = {
        cpu: Number(document.querySelector(`[data-engine="${id}"][data-config="cpu"]`)?.value ?? engine.config.cpu),
        ram: Number(document.querySelector(`[data-engine="${id}"][data-config="ram"]`)?.value ?? engine.config.ram),
        resolution: document.querySelector(`[data-engine="${id}"][data-config="resolution"]`)?.value ?? engine.config.resolution,
        fps: Number(document.querySelector(`[data-engine="${id}"][data-config="fps"]`)?.value ?? engine.config.fps),
        renderer: document.querySelector(`[data-engine="${id}"][data-config="renderer"]`)?.value ?? engine.config.renderer,
      };
      runTask(`Save ${engine.name} configuration`, 'run_action', { action: 'save_emulator_config', args: { name: id, config } }, false);
    };
  });
  for (const [selector, handler] of [
    ['#dns', async preset => await confirmAction(`Set DNS to ${preset} on all active adapters?`) && runTask(`Set DNS: ${preset}`, 'set_dns', { preset }, true)],
    ['#package', async name => await confirmAction(`Install ${name} using winget?`) && runTask(`Install ${name}`, 'install_package', { args: { name } }, true)]
  ]) {
    const select = document.querySelector(selector);
    if (!select) continue;
    select.disabled = actionRunning || !window.__TAURI__;
    select.addEventListener('change', () => {
      const value = select.value;
      select.value = '';
      if (value) handler(value);
    });
  }
  const filter = document.querySelector('#filter');
  if (filter) {
    filter.value = searchText;
    const applySearch = () => {
      const query = searchText.trim().toLowerCase();
      const items = [...document.querySelectorAll('.data-row, .workbench-stack .setting-row')];
      for (const item of items) item.hidden = Boolean(query) && !item.textContent.toLowerCase().includes(query);
      const count = items.filter(item => !item.hidden).length;
      const counter = document.querySelector('.result-count');
      if (counter) counter.textContent = count + ' results';
      const noMatches = document.querySelector('#no-matches');
      if (noMatches) noMatches.hidden = !items.length || count > 0;
    };
    filter.addEventListener('input', () => { searchText = filter.value; applySearch(); });
    applySearch();
  }
  syncUsagePolling();
}
document.addEventListener?.('error', event => {
  const img = event.target;
  if (img && img.classList?.contains('app-real-icon')) img.parentElement?.classList.add('icon-missing');
}, true);
render(); refresh();
if (window.__TAURI__?.core?.invoke) {
  invoke('is_admin').then(value => { adminSession = Boolean(value); if (page === 'startup') render(); }).catch(() => {});
  invoke('start_thermal_monitor').catch(() => {});
}






