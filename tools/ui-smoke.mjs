import fs from 'node:fs';
import vm from 'node:vm';

const appSource = fs.readFileSync('src/app.js', 'utf8').replace(/\nrender\(\); refresh\(\);\s*$/, '');
const css = fs.readFileSync('src/styles.css', 'utf8');
const root = { innerHTML: '' };
const nodes = new Map();
const document = {
  querySelector: selector => selector === '#app' ? root : (nodes.get(selector) || null),
  querySelectorAll: () => [],
  getElementById: () => root
};
const context = {
  window: { __TAURI__: { core: { invoke: async () => ({}) } } },
  document, console,
  setTimeout: () => 0, clearTimeout: () => {}
};
vm.createContext(context);
vm.runInContext(`${appSource}
this.__ui = {
  render,
  actionPrompts,
  setView(options = {}) {
    page = options.page || 'overview';
    rows = options.rows || [];
    system = options.system || {};
    scanError = options.scanError || '';
    busy = Boolean(options.busy);
    notice = options.notice || '';
    noticeKind = options.noticeKind || 'success';
    activeModuleTab = options.tab || 0;
    emulatorDetail = options.emulatorDetail || null;
    searchText = '';
    themePref = options.theme || 'system';
    actionRunning = Boolean(options.actionRunning);
    activity.length = 0;
    if (Array.isArray(options.activity)) activity.push(...options.activity);
    usageHistory.length = 0;
    if (Array.isArray(options.usage)) usageHistory.push(...options.usage);
    render();
    return document.querySelector('#app').innerHTML;
  }
};
`, context);

const { actionPrompts, setView } = context.__ui;
let checks = 0;
const assert = (condition, message) => {
  checks++;
  if (!condition) throw new Error(message);
};
const count = (text, needle) => text.split(needle).length - 1;
const forbidden = /\bPremium\b|\bLicence\b|\bLicense\b|\bSubscription\b|\bActivate\b|health score/i;
const noForbidden = (html, page) => assert(!forbidden.test(html), `${page} contains forbidden account/licence/score UI`);

// Shared style and shell contracts.
assert(css.includes('--bg: #dfe3ea') && css.includes('--orange: #f4511e') && css.includes('--lime: #a6eb3c'), 'Synergy light palette missing');
assert(css.includes('--sidebar: #f1f4f7') && css.includes('--panel: #f7f9fb'), 'light sidebar/panel tones missing');
assert(css.includes('[data-theme="dark"]') && css.includes('color-scheme: light'), 'light/dark theme contracts missing');
assert(css.includes('.usage-chart') && css.includes('.theme-tile') && css.includes('.repair-grid') && css.includes('.registry-grid'), 'page-specific styles missing');
assert(css.includes('@media (max-width: 760px)') && css.includes('@media (max-width: 560px)'), 'responsive breakpoints missing');
assert(appSource.includes('.data-row, .workbench-stack .setting-row'), 'row filter must cover list and category rows');
assert(appSource.includes('setInterval(pollUsage, 2000)'), 'live usage polling missing');
assert(!appSource.includes('style=') && !appSource.includes('.style.'), 'dynamic inline styles would violate the WebView CSP');
assert(css.includes('.status-strip') && css.includes('.bar-progress') && css.includes('.gauge-value') && css.includes(':root[data-theme="light"]'), 'status strip/gauge/light theme styles missing');

let html = setView({ page: 'overview' });
assert(html.includes('app-shell') && html.includes('SYSTEM INTELLIGENCE'), 'initial shell/dashboard missing');
assert(!html.includes('window-strip') && html.includes('VELTRIX') && html.includes('brand-mark'), 'VELTRIX shell/brand missing');
assert(html.includes('Maintenance controls') && html.includes('Maintenance queue'), 'dashboard maintenance and log panels missing');
assert(html.indexOf('Maintenance controls') < html.indexOf('Maintenance queue') && html.indexOf('Maintenance queue') > html.indexOf('hardware-strip'), 'overview log must sit at the bottom below maintenance controls');
assert(html.includes('System headroom') && html.includes('Live usage') && html.includes('usage-chart') === false, 'overview headroom/live usage panels missing');
assert(!html.includes('health-ring') && !html.includes('OVERALL SCORE'), 'overview must not invent a health score');
assert(!html.includes('\uFFFD'), 'broken dashboard text');
assert(html.includes('data-search-shortcut') && html.includes('Ctrl+K'), 'sidebar search missing');
assert(count(html, 'class="nav-item') === 11 && count(html, 'class="nav-item active"') === 1, 'eleven nav items with one active item required');
assert(html.includes('class="nav-item active" data-page="overview"'), 'overview must be the initial active page');
assert(count(html, 'class="metric-top"') === 5 && html.includes('PROCESSOR') && html.includes('CPU TEMPERATURE') && html.includes('GRAPHICS') && html.includes('MEMORY') && html.includes('SYSTEM DISK'), 'overview metric cards missing');
const emptyMetrics = html.slice(html.indexOf('id="metrics"'), html.indexOf('snapshot-grid'));
assert(count(emptyMetrics, 'No reading') === 5 && html.includes('Access unavailable'), 'empty overview must show honest unavailable state');
noForbidden(html, 'overview');

// Overview: populated, live graph, partial, busy, error, activity, and notice.
const now = Date.now();
const fullSystem = { cpu_percent: 42.5, cpu_temp_c: 58.2, cpu_model: 'Test CPU', memory_percent: 63.2, memory_total_gb: 16, disk_free_percent: 8.5, gpu: 'Test GPU', uptime_hours: 12.4, build: '26100', os: 'Windows 11 Pro', admin: true };
html = setView({ page: 'overview', system: fullSystem, usage: [{ t: now - 5000, cpu: 40, memory: 60 }, { t: now, cpu: 42.5, memory: 63.2 }] });
assert(html.includes('42.5%') && html.includes('58.2°C') && html.includes('63.2%') && html.includes('8.5% free') && html.includes('10.1 GB'), 'overview readings missing');
assert(html.includes('value="42.5"') && html.includes('value="91.5"') && html.includes('<progress'), 'overview progress bars missing');
assert(html.includes('Administrator') && html.includes('Windows 11 Pro') && html.includes('Test GPU') && html.includes('12.4 hours') && html.includes('26100'), 'overview hardware/OS details missing');
assert(!html.includes('No reading'), 'populated overview must not show missing readings');
assert(html.includes('metric warn'), 'low disk space must use warning tone');
assert(html.includes('usage-chart') && html.includes('<polyline') && html.includes('CPU <b>42.5%</b>') && html.includes('Memory <b>63.2%</b>'), 'live usage graph/legend missing');
assert(html.includes('Processor headroom') && html.includes('57.5%') && html.includes('Memory headroom') && html.includes('36.8%'), 'overview headroom bars wrong');
assert(html.includes('bar-progress') && html.includes('value="57.5"') && html.includes('gauge-value') && html.includes('stroke-dashoffset="187.9"'), 'overview headroom gauge/progress markup wrong');

html = setView({ page: 'overview', system: { cpu_percent: null, memory_percent: 55, disk_free_percent: null, admin: false } });
assert(html.includes('55%'), 'partial memory reading missing');
assert(count(html.slice(html.indexOf('id="metrics"'), html.indexOf('snapshot-grid')), 'No reading') === 4, 'null readings must be individually unavailable');
assert(html.includes('Standard user'), 'standard user role missing');

html = setView({ page: 'overview', scanError: 'PowerShell failed (1): access denied', system: {} });
assert(html.includes('notice error') && html.includes('PowerShell failed (1): access denied') && html.includes('Retry scan'), 'overview scan error recovery missing');
assert(html.includes('Scan unavailable') && html.includes('Access unavailable'), 'overview error status missing');

html = setView({ page: 'overview', busy: true, system: fullSystem });
assert(html.includes('Scanning...') && html.includes('42.5%'), 'overview refresh state must keep readings visible');

html = setView({ page: 'overview', system: fullSystem, activity: [{ label: 'Quick Optimize', status: 'Failed', message: 'Access denied' }, { label: 'Flush DNS', status: 'Completed', message: 'DNS cache cleared.' }] });
assert(html.includes('Quick Optimize') && html.includes('Failed') && html.includes('Access denied') && html.includes('Flush DNS'), 'activity results missing');
html = setView({ page: 'overview', system: fullSystem, notice: 'Tweak applied; previous value saved.', noticeKind: 'success' });
assert(html.includes('notice success') && html.includes('Tweak applied'), 'success notice missing');

// All eleven pages render, one active nav item, and contain no forbidden surfaces.
const headings = { emulators: 'Emulators', software: 'Software &amp; apps', tweaks: 'System &amp; Kernel Tweaks', uninstaller: 'Uninstaller', networking: 'Networking', startup: 'Startup Apps', drivers: 'Hardware drivers', registry: 'Registry fixes', repair: 'Windows Repair Center', settings: 'Settings' };
const modulePages = Object.keys(headings);
for (const page of modulePages) {
  html = setView({ page });
  assert(html.includes(`<h1>${headings[page]}</h1>`), `${page} heading missing`);
  assert(count(html, 'class="nav-item active"') === 1 && html.includes(`class="nav-item active" data-page="${page}"`), `${page} active nav state wrong`);
  noForbidden(html, page);
}
assert(setView({ page: 'emulators' }).includes('GameLoop') && setView({ page: 'emulators' }).includes('MuMu') && setView({ page: 'emulators' }).includes('LDPlayer'), 'emulator engine cards always shown');
for (const page of ['software', 'uninstaller', 'networking', 'startup', 'drivers', 'registry']) assert(setView({ page }).includes('No entries found.'), `${page} empty state missing`);
assert(setView({ page: 'tweaks' }).includes('No preference entries found.'), 'tweak empty state missing');
assert(setView({ page: 'repair' }).includes('System<b>0</b>') && setView({ page: 'repair' }).includes('Network<b>0</b>') && setView({ page: 'repair' }).includes('Storage<b>0</b>'), 'repair empty state tab counts wrong');
assert(setView({ page: 'settings' }).includes('Version Unavailable · Windows x64'), 'settings empty state missing');

// Software: 3-tab layout (Installed, External, Runtimes), 250 rows, search toolbar, package install and winget actions.
const bigRows = Array.from({ length: 250 }, (_, index) => ({ name: `App ${String(index + 1).padStart(3, '0')}`, version: `1.${index}`, publisher: index === 0 ? 'Long Publisher '.repeat(20) : 'Test Publisher' }));
html = setView({ page: 'software', rows: bigRows });
assert(html.includes('Installed<b>250</b>') && html.includes('External<b>1</b>') && html.includes('Runtimes<b>1</b>'), 'software tab counts wrong (3 tabs)');
assert(html.includes('<small>Installed apps</small><strong>250</strong><span>Installed records</span>'), 'software stat card wrong');
assert(html.includes('App 001') && html.includes('App 250') && html.includes('1.0'), 'software rows missing');
assert(count(html, 'class="data-row"') === 250, 'software must render all 250 rows');
assert(html.includes('id="filter"') && html.includes('id="package"') && html.includes('software_refresh') && html.includes('software_upgrade'), 'software controls missing');
html = setView({ page: 'software', rows: [bigRows[0]] });
assert(html.includes('Installed<b>1</b>') && html.includes('External<b>1</b>') && html.includes('Runtimes<b>1</b>'), 'software single-row tab counts wrong');
html = setView({ page: 'software', rows: [], tab: 1 });
const cats = ['Communication', 'Browsers', 'Dependencies &amp; Drivers', 'Gaming', 'Development', 'Media &amp; Creative'];
const missing = cats.filter(c => !html.includes(c));
if (missing.length > 0) console.log('DEBUG: Missing categories:', missing, 'HTML length:', html.length);
assert(missing.length === 0, 'software External tab categories missing: ' + missing.join(', '));
assert(html.includes('Discord') && html.includes('Telegram') && html.includes('Slack') && html.includes('Firefox') && html.includes('Chrome') && html.includes('Edge'), 'software External tab apps missing');
assert(html.includes('install_package') && count(html, 'data-action="install_package"') >= 18, 'software External tab install buttons missing');
html = setView({ page: 'software', rows: [], tab: 2 });
assert(html.includes('Visual C++') && html.includes('.NET Desktop Runtime') && html.includes('DirectX') && html.includes('WebView2'), 'software Runtimes tab apps missing');
assert(count(html, 'data-action="install_package"') >= 4, 'software Runtimes tab install buttons missing');

// Uninstaller: 3-tab layout (All Apps, Large, Recent), leftover panel, row-level Windows handoff.
html = setView({ page: 'uninstaller', rows: [{ name: 'Large App', version: '2.0', publisher: 'Publisher & Co', size: 200 * 1024 * 1024 }, { name: 'Recent App', version: '1.0', publisher: 'Other', installDate: new Date().toISOString() }, { name: 'Small App', version: '1.0', publisher: 'Test', size: 10 * 1024 * 1024 }] });
assert(html.includes('All Apps<b>3</b>') && html.includes('Large<b>1</b>') && html.includes('Recent<b>1</b>'), 'uninstaller tab counts wrong (3 tabs)');
assert(html.includes('Leftover removal') && html.includes('Scan for leftovers') && html.includes('Remove selected'), 'uninstaller leftover panel missing');
html = setView({ page: 'uninstaller', rows: [{ name: 'Long Application Name ' + 'Z'.repeat(180), version: '2.0', publisher: 'Publisher & Co' }] });
assert(html.includes('data-uninstall="Long Application Name'), 'uninstaller row action missing');
assert(html.includes('data-uninstall="Long Application Name') && html.includes('>Uninstall</button>') && html.includes('Publisher &amp; Co'), 'uninstaller handoff/escaping missing');

// Emulators: 4 engine cards always shown with install status, config sections, keymap, mouse macro panel.
html = setView({ page: 'emulators', rows: [{ name: 'MuMuPlayer', version: '6.8.0.0', location: 'G:\\Program Files\\MuMu' }, { name: 'LDPlayer 9', version: '9.5', location: '' }] });
assert(html.includes('<small>Engines</small><strong>4</strong><span>Supported emulators</span>') && html.includes('<small>Installed</small><strong>2</strong><span>Detected on this PC</span>') && html.includes('<small>ADB</small><strong>Bridge</strong><span>Android Debug Bridge</span>'), 'emulator stat cards wrong');
assert(count(html, 'class="emulator-card"') === 4 && html.includes('GameLoop') && html.includes('GameLoop Connect') && html.includes('MuMu') && html.includes('LDPlayer'), 'emulator engine cards wrong');
assert(html.includes('Not installed') && html.includes('Installed'), 'emulator install status missing');
assert(html.includes('config-section') && html.includes('Keymap') && html.includes('Performance settings'), 'emulator config sections missing');
assert(html.includes('emulator_settings') && html.includes('repair_adb_status') && html.includes('Check ADB') && html.includes('Global mouse macro'), 'emulator actions missing');
// Emulator detail page: presets, configuration selects, engine tools, activity log.
html = setView({ page: 'emulators', rows: [{ name: 'MuMuPlayer', version: '6.8.0.0', location: 'G:\\Program Files\\MuMu' }], emulatorDetail: 'mumu' });
assert(html.includes('data-emulator-back') && html.includes('Performance profile') && html.includes('Instance configuration'), 'emulator detail structure missing');
assert(html.includes('data-emulator-preset="performance"') && html.includes('data-emulator-preset="balanced"') && html.includes('data-emulator-preset="quality"') && html.includes('Performance') && html.includes('Balanced') && html.includes('Quality'), 'emulator preset cards missing');
assert(count(html, 'data-config=') === 6 && html.includes('Renderer') && html.includes('Keymap preset') && html.includes('data-save-emulator="mumu"'), 'emulator configuration controls missing');
assert(html.includes('emulator_clear_cache') && html.includes('emulator_optimize_priority') && html.includes('emulator_backup_registry') && html.includes('Engine tools'), 'emulator engine tools missing');
assert(html.includes('profile') && html.includes('Activity log'), 'emulator detail activity log missing');

// Networking: 3-tab layout (Diagnostics, DNS, Optimization), audit card, DNS preset, flush/test/reset actions, honest unavailable state.
const adapters = [
  { Name: 'Ethernet', Status: 'Up', LinkSpeed: '1 Gbps', IPv4: '192.168.1.20', Gateway: '192.168.1.1', DNS: '1.1.1.1, 1.0.0.1', MacAddress: 'AA-BB' },
  { Name: 'Wi-Fi', Status: 'Disconnected', LinkSpeed: '300 Mbps', IPv4: '', Gateway: '', DNS: '', MacAddress: 'CC-DD' }
];
html = setView({ page: 'networking', rows: adapters });
assert(html.includes('Diagnostics<b>2</b>') && html.includes('DNS<b>2</b>') && html.includes('Optimization<b>2</b>'), 'networking tab counts wrong (3 tabs)');
assert(html.includes('<small>Adapters</small><strong>2</strong>') && html.includes('<small>Connected</small><strong>1</strong>') && html.includes('Connection status</small><strong class="good">Online'), 'networking audit metrics wrong');
assert(html.includes('Ethernet') && html.includes('Wi-Fi') && html.includes('1.1.1.1, 1.0.0.1'), 'networking rows missing');
// DNS select is in tab 1 (DNS), check it there
const htmlTab1 = setView({ page: 'networking', rows: adapters, tab: 1 });
assert(htmlTab1.includes('id="dns"') && htmlTab1.includes('flush_dns'), 'networking DNS controls missing in DNS tab');
// Diagnostics tab (tab 0) has Run diagnostics and Test latency buttons
assert(html.includes('network_ping') && html.includes('Run diagnostics'), 'networking controls missing in Diagnostics tab');
// Optimization tab (tab 2) has Reset network stack, Flush DNS, Test latency
const htmlTab2 = setView({ page: 'networking', rows: adapters, tab: 2 });
assert(htmlTab2.includes('network_reset') && htmlTab2.includes('flush_dns') && htmlTab2.includes('network_ping'), 'networking controls missing in Optimization tab');
// Tab 1 (DNS) should show all adapters in list
html = setView({ page: 'networking', rows: adapters, tab: 1 });
assert(html.includes('Ethernet') && html.includes('Wi-Fi'), 'DNS tab must show all adapters in list');
// Tab 2 (Optimization) should show all adapters in list
html = setView({ page: 'networking', rows: adapters, tab: 2 });
assert(html.includes('Ethernet') && html.includes('Wi-Fi'), 'Optimization tab must show all adapters in list');
html = setView({ page: 'networking', rows: [], busy: true });
assert(html.includes('<strong>Unavailable</strong>') && html.includes('Loading Windows data...') && html.includes('Scanning Windows'), 'network busy state must be honest');

// Startup: 8-tab layout (All, Registry, Folder, Task, Store, Service, Enabled, Disabled), source badges, status strip with per-source counts.
const startups = [
  { id: 'Steam', name: 'Steam', command: '"C:\\Steam\\steam.exe" -silent', enabled: true, source: 'Registry' },
  { id: 'Discord', name: 'Discord', command: '"C:\\Discord\\Discord.exe"', enabled: false, source: 'Registry' },
  { id: 'Chrome', name: 'Chrome', command: '"C:\\Chrome\\chrome.exe"', enabled: true, source: 'Folder' }
];
html = setView({ page: 'startup', rows: startups });
assert(html.includes('All<b>3</b>') && html.includes('Registry<b>2</b>') && html.includes('Folder<b>1</b>') && html.includes('Task<b>0</b>') && html.includes('Store<b>0</b>') && html.includes('Service<b>0</b>') && html.includes('Enabled<b>2</b>') && html.includes('Disabled<b>1</b>'), 'startup tab counts wrong (8 tabs)');
assert(html.includes('3 total') && html.includes('2 enabled') && html.includes('1 disabled') && html.includes('2 Registry') && html.includes('1 Folder'), 'startup status strip wrong');
assert(html.includes('data-startup="Steam" data-enabled="0"') && html.includes('data-startup="Discord" data-enabled="1"'), 'startup toggle payloads wrong');
assert(html.includes('startup_folder') && html.includes('startup_settings') && html.includes('task_manager'), 'startup controls missing');
assert(html.includes('source-badge') && html.includes('Registry') && html.includes('Folder'), 'startup source badges missing');
// Tab 1 (Registry) should show only Registry entries
html = setView({ page: 'startup', rows: startups, tab: 1 });
assert(html.includes('Steam') && html.includes('Discord') && !html.includes('Chrome'), 'Registry tab must filter non-Registry entries');
// Tab 2 (Folder) should show only Folder entries
html = setView({ page: 'startup', rows: startups, tab: 2 });
assert(html.includes('Chrome') && !html.includes('Steam') && !html.includes('Discord'), 'Folder tab must filter non-Folder entries');
// Tab 6 (Enabled) should show only enabled entries
html = setView({ page: 'startup', rows: startups, tab: 6 });
assert(html.includes('Steam') && html.includes('Chrome') && !html.includes('Discord'), 'Enabled tab must filter disabled entries');
// Tab 7 (Disabled) should show only disabled entries
html = setView({ page: 'startup', rows: startups, tab: 7 });
assert(html.includes('Discord') && !html.includes('Steam') && !html.includes('Chrome'), 'Disabled tab must filter enabled entries');

// Drivers: truthful issue counts, GPU stat, tabs (All, Updates, Alerts), and device actions.
const devices = [
  { Name: 'Test GPU', Status: 'OK', Class: 'Display', Manufacturer: 'TestCo' },
  { Name: 'Broken Device', Status: 'Issue 28', Class: 'Net', Manufacturer: 'Other' }
];
html = setView({ page: 'drivers', rows: devices });
assert(html.includes('All devices<b>2</b>') && html.includes('Updates<b>2</b>') && html.includes('Alerts<b>1</b>'), 'driver tab counts wrong (3 tabs)');
assert(html.includes('<small>System bus health</small><strong>1 Need attention</strong><span>Inspect flagged controllers</span>'), 'driver issue stat wrong');
assert(html.includes('<small>Primary display GPU</small><strong>Test GPU</strong>'), 'driver display stat wrong');
assert(html.includes('scan_drivers') && html.includes('drivers_check_updates') && html.includes('drivers_install_inf') && html.includes('open_device_manager'), 'driver controls missing');
assert(html.includes('Working Normally') && html.includes('Issue 28') && html.includes('Needs attention') === false, 'driver status chips wrong');
// Tab 2 (Alerts) should filter to only devices with issues
html = setView({ page: 'drivers', rows: devices, tab: 2 });
const driverIssuesRows = html.slice(html.indexOf('id="rows"'));
assert(driverIssuesRows.includes('Broken Device') && !driverIssuesRows.includes('Test GPU'), 'driver alerts tab must filter healthy devices');
html = setView({ page: 'drivers', rows: [devices[0]] });
assert(html.includes('<small>System bus health</small><strong>0 Issues</strong><span>No reported issues</span>'), 'driver healthy stat wrong');

// Registry: Run entries with backup/restore and execution log.
html = setView({ page: 'registry', rows: [{ name: 'Steam', value: '"C:\\Steam\\steam.exe"', kind: 'Run entry' }] });
assert(html.includes('1 entries') && html.includes('Current user scope') && html.includes('HKCU RUN'), 'registry counts/status wrong');
assert(html.includes('data-registry="backup"') && html.includes('data-registry="restore"') && html.includes('Execution log'), 'registry backup/restore/log missing');
assert(html.includes('Steam') && html.includes('&quot;C:\\Steam\\steam.exe&quot;'), 'registry row missing');

// Tweaks: real group panels, counts, state tabs, reversible toggles, and search empty state.
const tweaks = [
  { id: 'gameMode', name: 'Game Mode', group: 'Gaming', description: 'Prioritize games.', state: true },
  { id: 'fileExtensions', name: 'Show file extensions', group: 'Explorer', description: 'Show extensions.', state: true },
  { id: 'widgets', name: 'Widgets', group: 'Taskbar', description: 'Taskbar widgets.', state: false },
  { id: 'transparency', name: 'Transparency', group: 'Appearance', description: 'Transparency effects.', state: null },
  { id: 'other', name: 'Legacy pref', description: 'No group.', state: false }
];
html = setView({ page: 'tweaks', rows: tweaks });
assert(html.includes('2 / 5 OPTIMIZED (40%)'), 'tweak optimization summary wrong');
assert(html.includes('All tweaks<b>5</b>') && html.includes('Enabled<b>2</b>') && html.includes('Disabled<b>2</b>'), 'tweak tab counts wrong');
for (const group of ['Gaming', 'Explorer', 'Taskbar', 'Appearance', 'Other']) assert(html.includes(group), `tweak group ${group} missing`);
assert(count(html, 'class="category-panel"') === 5 && count(html, 'data-tweak=') === 5, 'tweak category panels/toggles wrong');
assert(html.includes('Windows default') && html.includes('is-on') && html.includes('data-tweak="transparency" data-enabled="1"'), 'tweak default state/action wrong');
assert(html.includes('id="no-matches"') && html.includes('No preferences match your search.') && html.includes('5 results'), 'tweak search support missing');
assert(html.includes('undo_tweak') && html.includes('Undo last change'), 'tweak undo action missing');
html = setView({ page: 'tweaks', rows: tweaks, tab: 1 });
assert(count(html, 'data-tweak=') === 2 && html.includes('data-tweak="gameMode"') && !html.includes('data-tweak="widgets"'), 'tweak enabled tab wrong');
html = setView({ page: 'tweaks', rows: tweaks, tab: 2 });
assert(count(html, 'data-tweak=') === 2 && html.includes('data-tweak="widgets"') && !html.includes('data-tweak="gameMode"'), 'tweak disabled tab wrong');

// Repair: 3-tab layout (System, Network, Storage), available/unavailable cards, access notes, 11 tools, log.
const repair = [
  { name: 'System File Checker (SFC)', command: 'repair_sfc', status: 'Available', admin: true, category: 'System', description: 'Verifies all protected Windows system files.' },
  { name: 'Component Store Repair (DISM)', command: 'repair_dism', status: 'Available', admin: true, category: 'System', description: 'Repairs corrupted Windows component store images.' },
  { name: 'Microsoft Store Cache Reset', command: 'repair_store', status: 'Available', admin: false, category: 'System', description: 'Clears the Microsoft Store cache.' },
  { name: 'Gaming Services Repair', command: 'repair_gaming_services', status: 'Available', admin: true, category: 'System', description: 'Re-registers and repairs Xbox Gaming Services.' },
  { name: 'Create Restore Point', command: 'create_restore_point', status: 'Available', admin: true, category: 'System', description: 'Creates a manual system restore point.' },
  { name: 'VC++ Runtime Doctor', command: 'repair_vcredist', status: 'Available', admin: true, category: 'System', description: 'Installs or repairs latest Visual C++ Redistributables.' },
  { name: 'Network Stack Reset', command: 'network_reset', status: 'Available', admin: true, category: 'Network', description: 'Flushes DNS, resets Winsock and TCP/IP routing.' },
  { name: 'Flush DNS Cache', command: 'flush_dns', status: 'Available', admin: false, category: 'Network', description: 'Clears the local DNS resolver cache.' },
  { name: 'Test Latency', command: 'network_ping', status: 'Available', admin: false, category: 'Network', description: 'Runs a quick ping test to 1.1.1.1.' },
  { name: 'GameInput Latency Fix', command: 'repair_gameinput', status: 'Available', admin: true, category: 'Network', description: 'Restarts the GameInput service.' },
  { name: 'Temporary File Cleanup (24h)', command: 'quick_optimize', status: 'Available', admin: false, category: 'Storage', description: 'Removes eligible user temp files older than 24 hours.' }
];
html = setView({ page: 'repair', rows: repair });
assert(html.includes('System<b>6</b>') && html.includes('Network<b>4</b>') && html.includes('Storage<b>1</b>'), 'repair tab counts wrong');
assert(count(html, 'class="repair-card"') === 6, 'repair System tab cards count wrong');
assert(html.includes('data-action="repair_sfc"') && html.includes('data-action="repair_dism"') && html.includes('data-action="repair_store"') && html.includes('data-action="repair_gaming_services"') && html.includes('data-action="create_restore_point"') && html.includes('data-action="repair_vcredist"'), 'repair System tab actions missing');
assert(html.includes('Requires administrator') && html.includes('No elevation required'), 'repair System tab access notes missing');
assert(html.includes('Repair log') && html.includes('SYSTEM READY'), 'repair status/log panel missing');
html = setView({ page: 'repair', rows: repair, tab: 1 });
assert(count(html, 'class="repair-card"') === 4, 'repair Network tab cards count wrong');
assert(html.includes('data-action="network_reset"') && html.includes('data-action="flush_dns"') && html.includes('data-action="network_ping"') && html.includes('data-action="repair_gameinput"'), 'repair Network tab actions missing');
html = setView({ page: 'repair', rows: repair, tab: 2 });
assert(count(html, 'class="repair-card"') === 1, 'repair Storage tab cards count wrong');
assert(html.includes('data-action="quick_optimize"'), 'repair Storage tab actions missing');
html = setView({ page: 'repair', rows: [{ name: 'System File Checker', command: 'repair_sfc', status: 'Available', admin: true, category: 'System' }] });
assert(html.includes('Requires administrator'), 'repair access note must fall back when admin flag is absent');

// Settings: appearance themes, local version/access/path, diagnostics export, wallpaper, experience panels.
html = setView({ page: 'settings', rows: [{ version: '0.1.0', admin: false, dataPath: 'C:\\Users\\Test\\AppData\\Local' }] });
assert(html.includes('Veltrix Optimizer') && html.includes('Version 0.1.0 · Windows x64'), 'settings local version missing');
assert(html.includes('Standard user') && html.includes('C:\\Users\\Test\\AppData\\Local'), 'settings access/data path missing');
assert(count(html, 'class="setting-row"') === 7 && html.includes('3 listed') === false, 'settings row count wrong (3 local + 4 experience)');
assert(html.includes('export_diagnostics') && html.includes('Export diagnostics'), 'settings diagnostics export missing');
assert(html.includes('Appearance') && html.includes('Porcelain') && html.includes('Obsidian Glass') && count(html, 'data-theme-choice=') === 3, 'settings appearance tiles missing');
assert(html.includes('Wallpaper') && html.includes('Generate Light') && html.includes('Generate Dark'), 'settings wallpaper panel missing');
assert(html.includes('Experience') && html.includes('Interaction sounds') && html.includes('Reduce motion') && html.includes('Replay quick tour') && html.includes('Show welcome'), 'settings experience panel missing');
html = setView({ page: 'settings', rows: [{ version: '0.1.0', admin: true, dataPath: 'C:\\Data' }] });
assert(html.includes('Administrator') && html.includes('title="C:\\Data"') && html.includes('About Veltrix Optimizer'), 'settings admin/path/about missing');
html = setView({ page: 'settings', rows: [{ admin: false, dataPath: 'C:\\Data' }] });
assert(html.includes('Version Unavailable · Windows x64'), 'missing settings version must be honest');
html = setView({ page: 'settings', rows: [{ version: '0.1.0', admin: false, dataPath: 'C:\\Data' }], theme: 'dark' });
assert(html.includes('data-theme-choice="dark" aria-pressed="true"'), 'active theme tile not reflected');

// Hostile and long text must stay escaped and readable.
const hostile = '<img src=x onerror="window.__pwned=1">';
html = setView({ page: 'software', rows: [{ name: hostile, version: '<i>bad</i>', publisher: 'A & B' }] });
assert(!html.includes('<img src=x') && !html.includes('<i>bad</i>'), 'software output must escape markup');
assert(html.includes('&lt;img src=x onerror=&quot;window.__pwned=1&quot;&gt;') && html.includes('&lt;i&gt;bad&lt;/i&gt;') && html.includes('A &amp; B'), 'escaped software text wrong');
html = setView({ page: 'settings', rows: [{ version: '<script>x</script>', admin: false, dataPath: '<script>alert(1)</script>' }] });
assert(!html.includes('<script>alert(1)</script>') && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'settings output must escape markup');
html = setView({ page: 'uninstaller', rows: [{ name: 'App "quoted" <tag>', version: '1', publisher: 'Pub' }] });
assert(html.includes('data-uninstall="App &quot;quoted&quot; &lt;tag&gt;"'), 'uninstaller data attribute must be escaped');

// Error and loading states for every module.
for (const page of modulePages) {
  html = setView({ page, scanError: 'PowerShell failed (1): denied' });
  assert(html.includes('notice error') && html.includes('Retry scan') && html.includes('Scan unavailable'), `${page} error notice/retry missing`);
  if (!['settings', 'repair'].includes(page)) assert(html.includes('Data unavailable.'), `${page} error empty state wrong`);
  html = setView({ page, busy: true });
  assert(html.includes('Scanning...'), `${page} header loading state missing`);
  if (!['settings', 'repair'].includes(page)) assert(html.includes('Scanning Windows'), `${page} scan loading state missing`);
  if (page === 'repair') assert(html.includes('Scanning available repair tools...') && html.includes('SYSTEM SCANNING'), 'repair busy state missing');
  if (['software', 'uninstaller', 'networking', 'startup', 'drivers', 'registry', 'tweaks'].includes(page)) assert(html.includes('Loading Windows data...'), `${page} loading empty state missing`);
  if (['software', 'emulators', 'networking', 'drivers'].includes(page)) assert(html.includes('<strong>Unavailable</strong>'), `${page} busy summary must be unavailable`);
}

// Risky actions keep their confirmation gates.
for (const action of ['quick_optimize', 'network_reset', 'repair_sfc', 'repair_dism', 'repair_store', 'software_upgrade', 'undo_tweak']) {
  assert(typeof actionPrompts[action] === 'string' && actionPrompts[action].length > 10, `confirmation prompt missing for ${action}`);
}
assert(appSource.includes('confirmAction') && appSource.includes('data-tweak') && appSource.includes('data-registry') && appSource.includes('data-theme-choice'), 'confirmation/theme wiring missing');

console.log(`UI smoke passed: ${checks} assertions across shell, overview, live usage, 10 modules, themes, actions, escaping, and error/loading states.`);
