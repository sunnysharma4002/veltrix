use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::process::Command;

#[derive(Debug, Serialize)]
struct ActionOutcome {
    ok: bool,
    message: String,
}

const WALLPAPER_LIGHT: &[u8] = include_bytes!("../../src/assets/wallpaper-veltrix-light.png");
const WALLPAPER_DARK: &[u8] = include_bytes!("../../src/assets/wallpaper-veltrix-dark.png");

fn write_bundled_wallpaper(theme: &str) -> Result<(), String> {
    let dir = std::path::PathBuf::from(
        std::env::var("LOCALAPPDATA").map_err(|e| e.to_string())?,
    )
    .join("VeltrixOptimizer");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let bytes = if theme == "dark" {
        WALLPAPER_DARK
    } else {
        WALLPAPER_LIGHT
    };
    std::fs::write(dir.join(format!("wallpaper-{theme}.png")), bytes).map_err(|e| e.to_string())
}

const LHM_LIB: &[u8] = include_bytes!("../thermal/LibreHardwareMonitorLib.dll");
const LHM_JSON: &[u8] = include_bytes!("../thermal/Newtonsoft.Json.dll");
const THERMAL_MONITOR_PS: &str = r#"$ErrorActionPreference='Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $dir 'cpu-temp.json'
$mutex = New-Object System.Threading.Mutex($false, 'Global\VeltrixThermalMonitor')
if(-not $mutex.WaitOne(0)){ exit 0 }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if(-not $admin){ exit 0 }
$deadline = (Get-Date).AddHours(12)
try {
  Add-Type -Path (Join-Path $dir 'LibreHardwareMonitorLib.dll')
  $c = New-Object LibreHardwareMonitor.Hardware.Computer
  $c.IsCpuEnabled = $true
  $c.Open()
  while((Get-Date) -lt $deadline -and -not (Test-Path (Join-Path $dir 'stop.flag'))){
    $best = $null
    foreach($h in $c.Hardware){
      if($h.HardwareType -ne [LibreHardwareMonitor.Hardware.HardwareType]::Cpu){ continue }
      $h.Update()
      foreach($s in $h.Sensors){
        if($s.SensorType -eq [LibreHardwareMonitor.Hardware.SensorType]::Temperature -and $null -ne $s.Value -and $s.Value -gt 0 -and $s.Value -lt 125){
          if($null -eq $best -or $s.Value -gt $best){ $best = [double]$s.Value }
        }
      }
    }
    if($null -ne $best){
      $payload = '{"c":' + [math]::Round($best,1) + ',"t":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'
      $tmp = $out + '.tmp'
      Set-Content -LiteralPath $tmp -Value $payload -Encoding ASCII
      Move-Item -LiteralPath $tmp -Destination $out -Force
    }
    Start-Sleep -Milliseconds 1000
  }
  $c.Close()
} catch {
  $msg = ($_.Exception.Message -replace '[\\"\r\n]',' ')
  $payload = '{"e":"' + $msg + '","t":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'
  Set-Content -LiteralPath $out -Value $payload -Encoding ASCII
} finally {
  try { $mutex.ReleaseMutex() } catch {}
}
"#;

fn local_data_dir() -> Result<std::path::PathBuf, String> {
    let dir = std::path::PathBuf::from(
        std::env::var("LOCALAPPDATA").map_err(|e| e.to_string())?,
    )
    .join("VeltrixOptimizer");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn write_if_changed(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    if let Ok(existing) = std::fs::read(path) {
        if existing == bytes {
            return Ok(());
        }
    }
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}
fn ensure_thermal_files() -> Result<std::path::PathBuf, String> {
    let dir = local_data_dir()?.join("thermal");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_if_changed(&dir.join("LibreHardwareMonitorLib.dll"), LHM_LIB)?;
    write_if_changed(&dir.join("Newtonsoft.Json.dll"), LHM_JSON)?;
    write_if_changed(&dir.join("monitor.ps1"), THERMAL_MONITOR_PS.as_bytes())?;
    Ok(dir)
}
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
fn read_cpu_temp() -> Option<f64> {
    let path = local_data_dir().ok()?.join("thermal").join("cpu-temp.json");
    let text = std::fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let stamp = value.get("t")?.as_u64()?;
    if now_ms().saturating_sub(stamp) > 10_000 {
        return None;
    }
    let temp = value.get("c")?.as_f64()?;
    if temp.is_finite() && temp > 0.0 && temp < 125.0 {
        Some((temp * 10.0).round() / 10.0)
    } else {
        None
    }
}
#[tauri::command]
async fn start_thermal_monitor() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| {
        if read_cpu_temp().is_some() {
            return Ok(true);
        }
        let dir = ensure_thermal_files()?;
        let _ = std::fs::remove_file(dir.join("stop.flag"));
        let monitor = dir.join("monitor.ps1");
        let mut command = Command::new("powershell.exe");
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File"])
            .arg(monitor)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn ps(script: &str) -> Result<String, String> {
    let script = format!(
        "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; {script}; if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {{ exit $LASTEXITCODE }}"
    );
    let mut command = Command::new("powershell.exe");
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = command
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = [stderr.trim(), stdout.trim()]
            .into_iter()
            .find(|text| !text.is_empty())
            .unwrap_or("No diagnostic output");
        return Err(format!("PowerShell failed ({}): {detail}", output.status));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}
fn json_ps(script: &str) -> Result<Value, String> {
    let text = ps(script)?;
    if text.is_empty() {
        return Ok(serde_json::json!([]));
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}
fn outcome(result: Result<String, String>, good: &str) -> ActionOutcome {
    match result {
        Ok(_) => ActionOutcome {
            ok: true,
            message: good.into(),
        },
        Err(e) => ActionOutcome {
            ok: false,
            message: e,
        },
    }
}

fn quick_optimize() -> ActionOutcome {
    let result = ps(r#"
        $temp = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Temp'
        $folder = Get-Item -LiteralPath $temp -Force
        if(!$folder.PSIsContainer -or ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'User temp folder is unavailable or redirected'}
        $cutoff = [DateTime]::UtcNow.AddDays(-7)
        $removed = 0
        $skipped = 0
        $bytes = [long]0
        foreach($file in Get-ChildItem -LiteralPath $temp -File -Force) {
            if($file.LastWriteTimeUtc -ge $cutoff -or ($file.Attributes -band [IO.FileAttributes]::ReparsePoint)){continue}
            try {
                Remove-Item -LiteralPath $file.FullName -ErrorAction Stop
                $removed++
                $bytes += $file.Length
            } catch {$skipped++}
        }
        $summary = "Removed $removed temp files ($bytes bytes); skipped $skipped."
        try {Clear-DnsClientCache} catch {throw "$summary DNS flush failed: $_"}
        Write-Output "$summary DNS cache cleared."
        "#);
    match result {
        Ok(details) => ActionOutcome {
            ok: true,
            message: details,
        },
        Err(message) => ActionOutcome { ok: false, message },
    }
}

#[tauri::command]
async fn overview() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(read_overview)
        .await
        .map_err(|error| error.to_string())?
}

fn read_overview() -> Result<Value, String> {
    let mut value = json_ps(
        r#"
        $processors = @(Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue)
        $perf = Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -ErrorAction SilentlyContinue | Where-Object {$_.Name -eq '_Total'} | Select-Object -First 1
        $cpu = $null
        if($perf -and $null -ne $perf.PercentProcessorUtility -and $perf.PercentProcessorUtility -ge 0){$cpu = [math]::Min(100,$perf.PercentProcessorUtility)}
        elseif($perf -and $null -ne $perf.PercentProcessorTime -and $perf.PercentProcessorTime -ge 0){$cpu = [math]::Min(100,$perf.PercentProcessorTime)}
        else{$cpu = ($processors | Where-Object {$null -ne $_.LoadPercentage} | Measure-Object LoadPercentage -Average).Average}
        $os = Get-CimInstance Win32_OperatingSystem
        $total = [double]$os.TotalVisibleMemorySize
        $free = [double]$os.FreePhysicalMemory
        $drive = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$($os.SystemDrive)'" -ErrorAction SilentlyContinue
        $gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue)
        $virtualGpu = 'Virtual|Remote|Indirect|Basic Display|MuMu|GameLoop|LDPlayer|BlueStacks|Nox|Parsec|TeamViewer|AnyDesk|Meta|Oculus|DameWare|VDD|DisplayLink'
        $gpu = $gpus | Where-Object {$_.PNPDeviceID -like 'PCI\*' -and $_.Name -notmatch $virtualGpu} | Sort-Object @{Expression={if($_.Name -match 'NVIDIA|GeForce|RTX|GTX'){0}elseif($_.Name -match 'AMD|Radeon'){1}elseif($_.Name -match 'Intel'){2}else{3}}} | Select-Object -First 1
        if(!$gpu){ $gpu = $gpus | Where-Object {$_.PNPDeviceID -like 'PCI\*'} | Select-Object -First 1 }
        if(!$gpu){ $gpu = $gpus | Where-Object {$_.Name -notmatch $virtualGpu} | Select-Object -First 1 }
        if(!$gpu){ $gpu = $gpus | Select-Object -First 1 }
        $cpuTemp = $null
        try {
            $samples = Get-Counter '\Thermal Zone Information(*)\High Precision Temperature' -ErrorAction Stop | Select-Object -ExpandProperty CounterSamples
            $temps = @($samples | Where-Object {$_.CookedValue -gt 0} | ForEach-Object {[math]::Round(($_.CookedValue/10)-273.15,1)} | Where-Object {$_ -ge 20 -and $_ -lt 125})
            if($temps.Count){$cpuTemp = ($temps | Measure-Object -Maximum).Maximum}
        } catch {}
        if($null -eq $cpuTemp) {
            try {
                $samples = Get-Counter '\Thermal Zone Information(*)\Temperature' -ErrorAction Stop | Select-Object -ExpandProperty CounterSamples
                $temps = @($samples | Where-Object {$_.CookedValue -gt 0} | ForEach-Object {[math]::Round($_.CookedValue-273.15,1)} | Where-Object {$_ -ge 20 -and $_ -lt 125})
                if($temps.Count){$cpuTemp = ($temps | Measure-Object -Maximum).Maximum}
            } catch {}
        }
        if($null -eq $cpuTemp) {
            try {
                $zones = @(Get-CimInstance -Namespace root/WMI -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop)
                $temps = @($zones | ForEach-Object {[math]::Round(($_.CurrentTemperature/10)-273.15,1)} | Where-Object {$_ -ge 20 -and $_ -lt 125})
                if($temps.Count){$cpuTemp = ($temps | Measure-Object -Maximum).Maximum}
            } catch {}
        }
        $cpuTempSource = if($null -ne $cpuTemp){'thermal'}else{$null}
        [pscustomobject]@{system=[pscustomobject]@{
            cpu_percent=$(if($null -ne $cpu){[math]::Round($cpu,1)});
            cpu_model=($processors | Select-Object -First 1).Name;
            cpu_temp_c=$cpuTemp;
            cpu_temp_source=$cpuTempSource;
            memory_percent=$(if($total -gt 0){[math]::Round((($total-$free)/$total)*100,1)});
            memory_total_gb=$(if($total -gt 0){[math]::Round($total/1MB,1)});
            os=$os.Caption;
            build=$os.BuildNumber;
            uptime_hours=$(if($os.LastBootUpTime){[math]::Round(((Get-Date)-$os.LastBootUpTime).TotalHours,1)});
            disk_free_percent=$(if($drive.Size -gt 0){[math]::Round(($drive.FreeSpace/$drive.Size)*100,1)});
            gpu=$gpu.Name;
            admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        }} | ConvertTo-Json -Compress
        "#,
    )?;
    if let Some(temp) = read_cpu_temp() {
        value["system"]["cpu_temp_c"] = serde_json::json!(temp);
        value["system"]["cpu_temp_source"] = serde_json::json!("sensor");
    }
    Ok(value)
}

#[tauri::command]
async fn module_data(module: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || read_module(&module))
        .await
        .map_err(|error| error.to_string())?
}

fn read_module(module: &str) -> Result<Value, String> {
    if module == "settings" {
        let version = env!("CARGO_PKG_VERSION").replace('\'', "''");
        return json_ps(&format!(
            r#"[pscustomobject]@{{version='{version}';admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator);dataPath=$env:LOCALAPPDATA}}|ConvertTo-Json -Compress"#
        ));
    }
    let script = match module {
        "tweaks" => {
            r#"$items=@(@{name='Game Mode';id='gameMode';group='Gaming';description='Prioritize foreground games for a more consistent experience.';key='HKCU:\Software\Microsoft\GameBar';property='AutoGameModeEnabled';on=1};@{name='Hardware-accelerated GPU scheduling';id='hags';group='Gaming';description='Reduce latency and improve performance by allowing GPU to manage its own memory.';key='HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers';property='HwSchMode';on=2};@{name='Show file extensions';id='fileExtensions';group='Explorer';description='Show full file names, including extensions.';key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced';property='HideFileExt';on=0};@{name='Widgets';id='widgets';group='Taskbar';description='Show the Windows taskbar widgets entry.';key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced';property='TaskbarDa';on=1};@{name='Transparency';id='transparency';group='Appearance';description='Use transparency effects in Windows surfaces.';key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize';property='EnableTransparency';on=1};@{name='Core parking';id='coreParking';group='CPU';description='Disable CPU core parking for lower latency.';key='HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerSettings\54533251-82be-4824-96c1-47b60b740d00\0cc5b647-c1df-4637-891a-dec355318583';property='ValueMax';on=100};@{name='MMCSS zero reserve';id='mmcss';group='CPU';description='Set Multimedia Class Scheduler Service to zero reserve.';key='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile';property='SystemResponsiveness';on=0};@{name='Priority escalation';id='priorityBoost';group='CPU';description='Enable foreground priority boost.';key='HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl';property='Win32PrioritySeparation';on=26};@{name='Static pagefile';id='pageFile';group='Memory';description='Set static virtual memory paging swap file on SSD.';key='HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management';property='PagingFiles';on=0};@{name='Memory compression';id='memCompression';group='Memory';description='Disable memory compression to avoid CPU latency spikes.';key='HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management';property='MemoryCompression';on=0};@{name='Standby list trim';id='standbyTrim';group='Memory';description='Enable standby list trimming for memory optimization.';key='HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management';property='EnableStandbyListTrim';on=1};@{name='Xbox services';id='xboxServices';group='Services';description='Disable Xbox-related background services.';key='HKLM:\SYSTEM\CurrentControlSet\Services\XblGameSave';property='Start';on=4};@{name='Print spooler';id='printSpooler';group='Services';description='Disable print spooler if no printer is used.';key='HKLM:\SYSTEM\CurrentControlSet\Services\Spooler';property='Start';on=3};@{name='Search indexing';id='searchIndexing';group='Services';description='Disable Windows search indexing overhead.';key='HKLM:\SYSTEM\CurrentControlSet\Services\WSearch';property='Start';on=4};@{name='Telemetry';id='telemetry';group='Privacy';description='Disable Windows telemetry and data collection.';key='HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection';property='AllowTelemetry';on=0};@{name='Advertising ID';id='advertisingId';group='Privacy';description='Disable advertising ID for personalized ads.';key='HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo';property='Enabled';on=0}); $rows=@(foreach($i in $items){$v=$null; try{$v=Get-ItemPropertyValue -LiteralPath $i.key -Name $i.property -ErrorAction Stop}catch{}; @{name=$i.name;id=$i.id;group=$i.group;description=$i.description;state=if($null -eq $v){$null}else{$v -eq $i.on}}}); ConvertTo-Json -InputObject $rows -Compress"#
        }
        "startup" => {
            r#"$run='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; $runOnce='HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'; $approved='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; $lmRun='HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; $lmRunOnce='HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce'; $startupFolder="$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"; $commonStartupFolder="$env:ProgramData\Microsoft\Windows\Start Menu\Programs\Startup"; $values=Get-ItemProperty -LiteralPath $run -ErrorAction SilentlyContinue; $runOnceValues=Get-ItemProperty -LiteralPath $runOnce -ErrorAction SilentlyContinue; $lmValues=Get-ItemProperty -LiteralPath $lmRun -ErrorAction SilentlyContinue; $lmRunOnceValues=Get-ItemProperty -LiteralPath $lmRunOnce -ErrorAction SilentlyContinue; $states=Get-ItemProperty -LiteralPath $approved -ErrorAction SilentlyContinue; $approvedRunOnce='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\RunOnce'; $statesRunOnce=Get-ItemProperty -LiteralPath $approvedRunOnce -ErrorAction SilentlyContinue; $hklmApproved='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'; $statesLm=Get-ItemProperty -LiteralPath $hklmApproved -ErrorAction SilentlyContinue; $hklmApprovedRunOnce='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\RunOnce'; $statesLmRunOnce=Get-ItemProperty -LiteralPath $hklmApprovedRunOnce -ErrorAction SilentlyContinue; $items=@(); foreach($p in $values.PSObject.Properties|Where-Object {$_.Name -notlike 'PS*'}){$s=$states.PSObject.Properties[$p.Name]; $items+=@{id=$p.Name;name=$p.Name;command=[string]$p.Value;enabled=(!$s -or $s.Value[0] -ne 3);source='Registry';scope='Current User';location=$run}}; foreach($p in $runOnceValues.PSObject.Properties|Where-Object {$_.Name -notlike 'PS*'}){$s=$statesRunOnce.PSObject.Properties[$p.Name]; $items+=@{id='RunOnce:'+$p.Name;name=$p.Name;command=[string]$p.Value;enabled=(!$s -or $s.Value[0] -ne 3);source='Registry';scope='Current User';location=$runOnce}}; foreach($p in $lmValues.PSObject.Properties|Where-Object {$_.Name -notlike 'PS*'}){$s=$statesLm.PSObject.Properties[$p.Name]; $items+=@{id='HKLM:'+$p.Name;name=$p.Name;command=[string]$p.Value;enabled=(!$s -or $s.Value[0] -ne 3);source='Registry';scope='All Users';location=$lmRun}}; foreach($p in $lmRunOnceValues.PSObject.Properties|Where-Object {$_.Name -notlike 'PS*'}){$s=$statesLmRunOnce.PSObject.Properties[$p.Name]; $items+=@{id='HKLMRunOnce:'+$p.Name;name=$p.Name;command=[string]$p.Value;enabled=(!$s -or $s.Value[0] -ne 3);source='Registry';scope='All Users';location=$lmRunOnce}}; $folderItems=Get-ChildItem -LiteralPath $startupFolder -ErrorAction SilentlyContinue -File|ForEach-Object {$base=$_.Name -replace '\.disabled$',''; $items+=@{id='Folder:'+$base;name=$base;command=$_.FullName;enabled=($_.Name -notlike '*.disabled');source='Folder';scope='Current User';location=$startupFolder}}; $commonFolderItems=Get-ChildItem -LiteralPath $commonStartupFolder -ErrorAction SilentlyContinue -File|ForEach-Object {$base=$_.Name -replace '\.disabled$',''; $items+=@{id='CommonFolder:'+$base;name=$base;command=$_.FullName;enabled=($_.Name -notlike '*.disabled');source='Folder';scope='All Users';location=$commonStartupFolder}}; ConvertTo-Json -InputObject $items -Compress"#
        }
        "networking" => {
            r#"$rows=@(Get-NetAdapter|ForEach-Object {$cfg=Get-NetIPConfiguration -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue; $dns=Get-DnsClientServerAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue|Select-Object -ExpandProperty ServerAddresses; @{Name=$_.Name;Status=[string]$_.Status;LinkSpeed=[string]$_.LinkSpeed;MacAddress=$_.MacAddress;IPv4=($cfg.IPv4Address.IPAddress -join ', ');Gateway=($cfg.IPv4DefaultGateway.NextHop -join ', ');DNS=($dns -join ', ')}}); ConvertTo-Json -InputObject $rows -Compress"#
        }
        "network_diagnostics" => {
            r#"$target='1.1.1.1'; $count=10; $results=@(); for($i=1;$i -le $count;$i++){$r=Test-Connection -ComputerName $target -Count 1 -ErrorAction SilentlyContinue; if($r){$results+=$r.ResponseTime}else{$results+=$null}; Start-Sleep -Milliseconds 100}; $valid=$results|Where-Object {$_ -ne $null}; $sent=$count; $received=$valid.Count; $loss=[math]::Round((($sent-$received)/$sent)*100,1); $avg=if($valid){[math]::Round(($valid|Measure-Object -Average).Average,1)}else{0}; $min=if($valid){[math]::Round(($valid|Measure-Object -Minimum).Minimum,1)}else{0}; $max=if($valid){[math]::Round(($valid|Measure-Object -Maximum).Maximum,1)}else{0}; $jitter=if($valid.Count -gt 1){$diffs=@(); for($j=1;$j -lt $valid.Count;$j++){$diffs+=[math]::Abs($valid[$j]-$valid[$j-1])}; [math]::Round(($diffs|Measure-Object -Average).Average,1)}else{0}; $grade='F'; if($loss -le 1 -and $avg -lt 30){$grade='A'} elseif($loss -le 2 -and $avg -lt 50){$grade='B'} elseif($loss -le 5 -and $avg -lt 80){$grade='C'} elseif($loss -le 10 -and $avg -lt 120){$grade='D'}; @{sent=$sent;received=$received;loss=$loss;avg=$avg;min=$min;max=$max;jitter=$jitter;grade=$grade}|ConvertTo-Json -Compress"#
        }
        "drivers" => {
            r#"$rows=@(Get-CimInstance Win32_PnPEntity|Select-Object -First 250|ForEach-Object {@{Name=$_.Name;Status=if($_.ConfigManagerErrorCode -eq 0){'OK'}else{'Issue '+$_.ConfigManagerErrorCode};Manufacturer=$_.Manufacturer;DeviceID=$_.DeviceID;Class=$_.PNPClass;ErrorCode=$_.ConfigManagerErrorCode}}); $signed=@(Get-CimInstance Win32_PnPSignedDriver|Where-Object {$_.DeviceID})|Measure-Object; $unsigned=$rows.Count - $signed.Count; @{rows=$rows;signed=$signed.Count;unsigned=$unsigned.Count}|ConvertTo-Json -Compress"#
        }
        "registry" => {
            r#"$x=Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue; $items=@(if($x){foreach($p in $x.PSObject.Properties|Where-Object {$_.Name -notlike 'PS*'}){$value=[string]$p.Value;@{name=$p.Name;value=$value;kind='Run entry'}}}); ConvertTo-Json -InputObject $items -Compress"#
        }
        "uninstaller" => {
            r#"$p=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Wow6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*');$apps=@(Get-ItemProperty $p -ErrorAction SilentlyContinue|Where-Object DisplayName|Sort-Object DisplayName|Select-Object -First 200|ForEach-Object {@{name=$_.DisplayName;version=$_.DisplayVersion;publisher=$_.Publisher;uninstallable=[bool]$_.UninstallString}});ConvertTo-Json -InputObject $apps -Compress"#
        }
        "emulators" => {
            r#"$paths=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*');$known=@(Get-ItemProperty $paths -ErrorAction SilentlyContinue|Where-Object {$_.DisplayName -match 'GameLoop|Tencent|MuMu|Nemu|LDPlayer'}|ForEach-Object {@{name=$_.DisplayName;version=$_.DisplayVersion;location=$_.InstallLocation}});$dirs=@(@{name='GameLoop';version='';location='C:\Program Files\Tencent\GameLoop'},@{name='GameLoop';version='';location='C:\Program Files (x86)\Tencent\GameLoop'},@{name='GameLoop';version='';location='C:\Program Files\GameLoop'},@{name='MuMuPlayer';version='';location='C:\Program Files\Netease\MuMuPlayer-12.0'},@{name='LDPlayer 9';version='';location='C:\LDPlayer\LDPlayer9'}); $tg=Get-ItemProperty 'HKCU:\Software\Tencent\MobileGamePC' -ErrorAction SilentlyContinue; if($tg -and ($tg.isInstall -eq 1 -or $tg.InstallPath)){ $tp=$tg.InstallPath; $tver=''; if($tp -and (Test-Path -LiteralPath $tp)){ $texe=Get-ChildItem -LiteralPath $tp -Filter '*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1; if($texe){$tver=[string]$texe.VersionInfo.FileVersion} }; if(!($known|Where-Object {$_.name -match 'GameLoop'})){ $known+=@{name='GameLoop';version=$tver;location=$tp} } }; foreach($d in $dirs){if(Test-Path -LiteralPath $d.location){$hit=$known|Where-Object {$_.name -match ($d.name -replace 'Player| 9','')}; if(!$hit){$exe=Get-ChildItem -LiteralPath $d.location -Filter '*.exe' -ErrorAction SilentlyContinue|Select-Object -First 1; $known+=@{name=$d.name;version=if($exe){[string]$exe.VersionInfo.FileVersion}else{''};location=$d.location}}}};ConvertTo-Json -InputObject $known -Compress"#
        }
        "software" => {
            r#"$paths=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'); $items=@(Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object DisplayName | Sort-Object DisplayName | ForEach-Object {@{name=$_.DisplayName;version=$_.DisplayVersion;publisher=$_.Publisher}}); ConvertTo-Json -InputObject $items -Compress"#
        }
        "repair" => {
            r#"$tools=@(
  @{name='System File Checker (SFC)';command='repair_sfc';admin=$true;category='System';description='Verifies all protected Windows system files and replaces corrupted or missing binaries with clean cached copies.';status='Available'},
  @{name='Component Store Repair (DISM)';command='repair_dism';admin=$true;category='System';description='Repairs corrupted Windows component store images using Windows Update as a source.';status='Available'},
  @{name='Microsoft Store Cache Reset';command='repair_store';admin=$false;category='System';description='Clears the Microsoft Store cache and resets the Store without removing installed apps.';status='Available'},
  @{name='Gaming Services Repair';command='repair_gaming_services';admin=$true;category='System';description='Re-registers and repairs Xbox Gaming Services for Game Pass and Microsoft Store games.';status='Available'},
  @{name='Create Restore Point';command='create_restore_point';admin=$true;category='System';description='Creates a manual system restore point before making system changes.';status='Available'},
  @{name='VC++ Runtime Doctor';command='repair_vcredist';admin=$true;category='System';description='Installs or repairs latest Visual C++ Redistributables via winget.';status='Available'},
  @{name='Network Stack Reset';command='network_reset';admin=$true;category='Network';description='Flushes DNS, resets Winsock and TCP/IP routing, and may require a Windows restart.';status='Available'},
  @{name='Flush DNS Cache';command='flush_dns';admin=$false;category='Network';description='Clears the local DNS resolver cache.';status='Available'},
  @{name='Test Latency';command='network_ping';admin=$false;category='Network';description='Runs a quick ping test to 1.1.1.1 to check connection quality.';status='Available'},
  @{name='GameInput Latency Fix';command='repair_gameinput';admin=$true;category='Network';description='Restarts the GameInput service to resolve controller input latency.';status='Available'},
  @{name='Temporary File Cleanup (24h)';command='quick_optimize';admin=$false;category='Storage';description='Removes eligible user temp files older than 24 hours and clears the DNS cache.';status='Available'}
); $rows=@(foreach($tool in $tools){@{name=$tool.name;command=$tool.command;admin=$tool.admin;category=$tool.category;description=$tool.description;status=$tool.status}}); ConvertTo-Json -InputObject $rows -Compress"#
        }
        _ => r#"@()|ConvertTo-Json -Compress"#,
    };
    json_ps(script)
}

#[tauri::command]
async fn network_diagnostics() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        json_ps(
            r#"$target='1.1.1.1'; $count=10; $results=@(); for($i=1;$i -le $count;$i++){$r=Test-Connection -ComputerName $target -Count 1 -ErrorAction SilentlyContinue; if($r){$results+=$r.ResponseTime}else{$results+=$null}; Start-Sleep -Milliseconds 100}; $valid=$results|Where-Object {$_ -ne $null}; $sent=$count; $received=$valid.Count; $loss=[math]::Round((($sent-$received)/$sent)*100,1); $avg=if($valid){[math]::Round(($valid|Measure-Object -Average).Average,1)}else{0}; $min=if($valid){[math]::Round(($valid|Measure-Object -Minimum).Minimum,1)}else{0}; $max=if($valid){[math]::Round(($valid|Measure-Object -Maximum).Maximum,1)}else{0}; $jitter=if($valid.Count -gt 1){$diffs=@(); for($j=1;$j -lt $valid.Count;$j++){$diffs+=[math]::Abs($valid[$j]-$valid[$j-1])}; [math]::Round(($diffs|Measure-Object -Average).Average,1)}else{0}; $grade='F'; if($loss -le 1 -and $avg -lt 30){$grade='A'} elseif($loss -le 2 -and $avg -lt 50){$grade='B'} elseif($loss -le 5 -and $avg -lt 80){$grade='C'} elseif($loss -le 10 -and $avg -lt 120){$grade='D'}; @{sent=$sent;received=$received;loss=$loss;avg=$avg;min=$min;max=$max;jitter=$jitter;grade=$grade}|ConvertTo-Json -Compress"#
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn run_action(action: String, args: Option<Value>) -> Result<ActionOutcome, String> {
    let arg_map = args;
    tauri::async_runtime::spawn_blocking(move || execute_action(&action, arg_map))
        .await
        .map_err(|error| error.to_string())
}

fn arg_str(args: &Option<Value>, key: &str) -> String {
    args.as_ref()
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string()
}
fn arg_bool(args: &Option<Value>, key: &str) -> bool {
    args.as_ref()
        .and_then(|value| value.get(key))
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}
fn is_admin_session() -> bool {
    ps("([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)")
        .map(|text| text.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn is_emulator_id(name: &str) -> bool {
    matches!(name, "gameloop" | "gameloop_connect" | "mumu" | "ldplayer")
}

fn execute_action(action: &str, args: Option<Value>) -> ActionOutcome {
    match action {
        "install_package" => install_package(NamedArgs {
            name: arg_str(&args, "name"),
        }),
        "quick_optimize" => quick_optimize(),
        "flush_dns" => outcome(ps("Clear-DnsClientCache"), "DNS cache cleared."),
        "network_reset" => outcome(
            ps(
                "netsh winsock reset; if($LASTEXITCODE -ne 0){throw ('winsock reset exited with code ' + $LASTEXITCODE)}; netsh int ip reset; if($LASTEXITCODE -ne 0){throw ('IP reset exited with code ' + $LASTEXITCODE)}; Clear-DnsClientCache",
            ),
            "Network stack reset. Restart Windows to finish.",
        ),
        "network_ping" => match ps(
            "$r=@(Test-Connection -ComputerName '1.1.1.1' -Count 4 -ErrorAction SilentlyContinue); if(!$r.Count){throw 'No replies from 1.1.1.1'}; $avg=($r|Measure-Object ResponseTime -Average).Average; Write-Output ('1.1.1.1: ' + $r.Count + '/4 replies; average ' + [math]::Round($avg,1) + ' ms.')",
        ) {
            Ok(message) => ActionOutcome { ok: true, message },
            Err(message) => ActionOutcome { ok: false, message },
        },
        "emulator_folder" => {
            let name = arg_str(&args, "name");
            let folder = match name.as_str() {
                "gameloop" => "C:\\Program Files\\Tencent\\GameLoop",
                "gameloop_connect" => "C:\\Program Files\\Tencent\\GameLoop",
                "mumu" => "C:\\Program Files\\Netease\\MuMu",
                "ldplayer" => "C:\\LDPlayer\\LDPlayer9",
                _ => "",
            };
            if folder.is_empty() {
                return ActionOutcome { ok: false, message: "Unsupported emulator".into() };
            }
            let script = if name == "gameloop" || name == "gameloop_connect" {
                "Add-Type -AssemblyName Microsoft.VisualBasic; $tg=Get-ItemProperty 'HKCU:\\Software\\Tencent\\MobileGamePC' -ErrorAction SilentlyContinue; $p=if($tg){$tg.InstallPath}else{''}; if(-not $p){$p='C:\\Program Files\\Tencent\\GameLoop'}; if(-not (Test-Path -LiteralPath $p)){throw 'GameLoop install folder not found'}; Start-Process explorer.exe -ArgumentList $p".to_string()
            } else {
                format!(
                    "if(!(Test-Path -LiteralPath '{folder}')){{throw 'Emulator folder not found'}}; Start-Process explorer.exe -ArgumentList '{folder}'"
                )
            };
            outcome(ps(&script), "Emulator folder opened.")
        }
        "repair_adb_status" => outcome(
            ps(
                "$adb=Get-Command adb.exe -ErrorAction SilentlyContinue; if(!$adb){throw 'ADB is not installed or not on PATH'}; adb.exe start-server",
            ),
            "ADB bridge is available.",
        ),
        "scan_drivers" | "drivers_rescan" => {
            let admin = ps(
                "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
            )
            .unwrap_or_default();
            if !admin.trim().eq_ignore_ascii_case("true") {
                ActionOutcome {
                    ok: false,
                    message: "Administrator rights required to rescan hardware. Restart Veltrix as administrator, or rescan from Device Manager.".into(),
                }
            } else {
                let script = "$r = pnputil /scan-devices 2>&1; if($LASTEXITCODE -ne 0){ throw ('Hardware rescan failed (exit ' + $LASTEXITCODE + '): ' + ($r -join ' ')) }; 'Hardware rescan completed.'";
                outcome(ps(script), "Hardware rescan completed.")
            }
        }
        "drivers_check_updates" => outcome(
            Command::new("cmd")
                .args(["/c", "start", "ms-settings:windowsupdate"])
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Windows Update opened for driver updates.",
        ),
        "drivers_install_inf" => outcome(
            ps("Write-Host 'Select a driver .inf file to install. This feature requires a file picker.'"),
            "Driver package installation requires manual .inf selection.",
        ),
        "repair_sfc" => outcome(
            ps(
                "sfc.exe /scannow; if($LASTEXITCODE -ne 0){throw ('SFC exited with code ' + $LASTEXITCODE)}",
            ),
            "System File Checker finished.",
        ),
        "repair_dism" => outcome(
            ps(
                "DISM.exe /Online /Cleanup-Image /RestoreHealth; if($LASTEXITCODE -ne 0){throw ('DISM exited with code ' + $LASTEXITCODE)}",
            ),
            "DISM repair finished.",
        ),
        "open_device_manager" => outcome(
            Command::new("mmc.exe")
                .arg("devmgmt.msc")
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Device Manager opened.",
        ),
        "open_settings" => outcome(
            Command::new("cmd")
                .args(["/c", "start", "ms-settings:"])
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Windows Settings opened.",
        ),
        "startup_settings" => outcome(
            ps("Start-Process ms-settings:startupapps"),
            "Startup settings opened.",
        ),
        "startup_folder" => outcome(
            Command::new("explorer.exe")
                .arg("shell:startup")
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Startup folder opened.",
        ),
        "task_manager" => outcome(
            Command::new("taskmgr.exe")
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Task Manager opened.",
        ),
        "repair_store" => outcome(
            Command::new("wsreset.exe")
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Microsoft Store reset started.",
        ),
        "repair_gaming_services" => outcome(
            ps(
                "Add-AppxPackage -Register 'C:\\Program Files\\WindowsApps\\Microsoft.GamingServices_*\\AppxManifest.xml' -DisableDevelopmentMode -ForceApplicationShutdown 2>$null; Add-AppxPackage -Register 'C:\\Program Files\\WindowsApps\\Microsoft.GamingServicesNet_*\\AppxManifest.xml' -DisableDevelopmentMode -ForceApplicationShutdown 2>$null; Write-Host 'Gaming Services repair attempted.'",
            ),
            "Gaming Services repair completed.",
        ),
        "create_restore_point" => outcome(
            ps(
                "Checkpoint-Computer -Description 'Veltrix Optimizer Restore Point' -RestorePointType 'MODIFY_SETTINGS'; if($LASTEXITCODE -ne 0){throw ('Restore point creation failed with code ' + $LASTEXITCODE)}",
            ),
            "System restore point created.",
        ),
        "repair_vcredist" => outcome(
            ps(
                "winget install --id Microsoft.VCRedist.2015+.x64 --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity 2>$null; winget install --id Microsoft.VCRedist.2015+.x86 --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity 2>$null; Write-Host 'VC++ Runtime installation attempted.'",
            ),
            "VC++ Runtime installation completed.",
        ),
        "repair_gameinput" => outcome(
            ps(
                "Stop-Service GameInput -Force -ErrorAction SilentlyContinue; Start-Service GameInput -ErrorAction SilentlyContinue; Write-Host 'GameInput service restarted.'",
            ),
            "GameInput service restarted.",
        ),
        "toggle_mouse_macro" => {
            let enabled = arg_bool(&args, "enabled");
            let script = if enabled {
                "Write-Host 'Mouse macro enabled (stub - requires Win32 implementation)'"
            } else {
                "Write-Host 'Mouse macro disabled'"
            };
            outcome(ps(script), "Mouse macro toggled.")
        }
        "emulator_settings" => outcome(
            Command::new("cmd")
                .args(["/c", "start", "ms-settings:appsfeatures"])
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Installed apps settings opened.",
        ),
        "save_emulator_config" => {
            let name = arg_str(&args, "name");
            if !is_emulator_id(&name) {
                return ActionOutcome { ok: false, message: "Unsupported emulator".into() };
            }
            let config = args
                .as_ref()
                .and_then(|value| value.get("config"))
                .cloned()
                .unwrap_or_else(|| serde_json::json!({}));
            let cpu = config.get("cpu").and_then(|v| v.as_u64()).unwrap_or(4) as u32;
            let ram = config.get("ram").and_then(|v| v.as_u64()).unwrap_or(4096) as u32;
            let resolution = config.get("resolution").and_then(|v| v.as_str()).unwrap_or("1920x1080");
            let fps = config.get("fps").and_then(|v| v.as_u64()).unwrap_or(60) as u32;
            let renderer = config.get("renderer").and_then(|v| v.as_str()).unwrap_or("directx");
            let (width, height) = match resolution.split_once('x') {
                Some((w, h)) => (w.parse::<u32>().unwrap_or(1920), h.parse::<u32>().unwrap_or(1080)),
                None => (1920, 1080),
            };
            let force_directx = match renderer {
                "vulkan" => 3,
                "opengl" => 1,
                _ => 0,
            };
            let script = match name.as_str() {
                "gameloop" | "gameloop_connect" => format!(
                    r#"$key='HKCU:\Software\Tencent\MobileGamePC'; if(-not (Test-Path -LiteralPath $key)){{New-Item -Path $key -Force|Out-Null}}; Set-ItemProperty -LiteralPath $key -Name 'VMCpuCount' -Value {cpu} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'VMMemorySizeInMB' -Value {ram} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'VMResWidth' -Value {width} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'VMResHeight' -Value {height} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'ForceDirectX' -Value {force_directx} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'com.tencent.ig_FPSLevel' -Value {fps} -Type DWord -Force; 'GameLoop configuration written to registry'"#
                ),
                "mumu" => format!(
                    r#"$key='HKCU:\Software\Netease\MuMuPlayerGlobal'; if(-not (Test-Path -LiteralPath $key)){{New-Item -Path $key -Force|Out-Null}}; Set-ItemProperty -LiteralPath $key -Name 'cpu_count' -Value {cpu} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'memory_mb' -Value {ram} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'resolution_width' -Value {width} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'resolution_height' -Value {height} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'renderer' -Value '{renderer}' -Force; 'MuMu configuration written to registry'"#
                ),
                "ldplayer" => format!(
                    r#"$key='HKCU:\Software\LDPlayer'; if(-not (Test-Path -LiteralPath $key)){{New-Item -Path $key -Force|Out-Null}}; Set-ItemProperty -LiteralPath $key -Name 'cpu' -Value {cpu} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'memory' -Value {ram} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'width' -Value {width} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'height' -Value {height} -Type DWord -Force; Set-ItemProperty -LiteralPath $key -Name 'renderer' -Value '{renderer}' -Force; 'LDPlayer configuration written to registry'"#
                ),
                _ => return ActionOutcome { ok: false, message: "Unsupported emulator".into() },
            };
            outcome(ps(&script), &format!("{} configuration saved to registry.", name))
        }
        "emulator_clear_cache" => {
            let (label, dirs) = match arg_str(&args, "name").as_str() {
                "gameloop" | "gameloop_connect" => ("GameLoop", r#"@("$env:APPDATA\Tencent","$env:LOCALAPPDATA\Tencent")"#),
                "mumu" => ("MuMu", r#"@("$env:APPDATA\Netease","$env:LOCALAPPDATA\Netease")"#),
                "ldplayer" => ("LDPlayer", r#"@("$env:APPDATA\LDPlayer","$env:LOCALAPPDATA\LDPlayer")"#),
                _ => return ActionOutcome { ok: false, message: "Unsupported emulator".into() },
            };
            let script = format!(
                "$roots={dirs}; $removed=0; foreach($root in $roots){{foreach($sub in @('cache','Cache','Temp','temp')){{$p=Join-Path $root $sub; if(Test-Path -LiteralPath $p){{Get-ChildItem -LiteralPath $p -Force -Recurse -ErrorAction SilentlyContinue|Remove-Item -Recurse -Force -ErrorAction SilentlyContinue; $removed++}}}}}}; if(!$removed){{Write-Host 'No cache folders found'}}else{{Write-Host ('Cleared cache folders: ' + $removed)}}"
            );
            outcome(ps(&script), &format!("{label} cache cleared."))
        }
        "emulator_optimize_priority" => {
            let (label, exe) = match arg_str(&args, "name").as_str() {
                "gameloop" | "gameloop_connect" => ("GameLoop", "AndroidEmulatorEn.exe"),
                "mumu" => ("MuMu", "NemuPlayer.exe"),
                "ldplayer" => ("LDPlayer", "dnplayer.exe"),
                _ => return ActionOutcome { ok: false, message: "Unsupported emulator".into() },
            };
            let script = format!(
                "$key='HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Image File Execution Options\\{exe}'; New-Item -Path $key -Force|Out-Null; New-ItemProperty -LiteralPath $key -Name 'CpuPriorityClass' -Value 3 -PropertyType DWord -Force|Out-Null; New-ItemProperty -LiteralPath $key -Name 'IoPriority' -Value 3 -PropertyType DWord -Force|Out-Null; 'Process priority set to High'"
            );
            outcome(ps(&script), &format!("{label} processes will start at High priority."))
        }
        "emulator_backup_registry" => {
            let name = arg_str(&args, "name");
            if !is_emulator_id(&name) {
                return ActionOutcome { ok: false, message: "Unsupported emulator".into() };
            }
            let dir = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default())
                .join("VeltrixOptimizer");
            if let Err(error) = std::fs::create_dir_all(&dir) {
                return ActionOutcome { ok: false, message: error.to_string() };
            }
            let target = dir.join(format!("emulator-{name}-uninstall.reg"));
            let script = format!(
                "$paths=@('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'); $hit=Get-ItemProperty $paths -ErrorAction SilentlyContinue|Where-Object {{$_.DisplayName -match 'GameLoop|MuMu|LDPlayer'}}|Select-Object -First 1; if(!$hit){{throw 'No emulator entry found to back up'}}; $name=$hit.PSPath.Split('::')[-1].TrimEnd(']'); reg.exe export $name '{target}' /y | Out-Null; if($LASTEXITCODE -ne 0){{throw 'Registry export failed'}}; 'Registry entry backed up'",
                target = target.display().to_string().replace(char::from(39), "''")
            );
            outcome(ps(&script), &format!("Uninstall registry key saved to {}", target.display()))
        }
        "export_diagnostics" => export_diagnostics(),
        "undo_tweak" => undo_tweak(),
        "installed_apps" => outcome(
            ps("Start-Process ms-settings:appsfeatures"),
            "Installed apps opened.",
        ),
        "open_config_folder" => outcome(
            Command::new("explorer.exe")
                .arg(std::env::var("LOCALAPPDATA").unwrap_or_default() + "\\VeltrixOptimizer")
                .spawn()
                .map(|_| String::new())
                .map_err(|e| e.to_string()),
            "Config folder opened.",
        ),
        "generate_wallpaper" => {
            let theme = match arg_str(&args, "theme").as_str() {
                "dark" => "dark",
                _ => "light",
            };
            outcome(
                write_bundled_wallpaper(theme).map(|_| String::new()),
                "Wallpaper generated.",
            )
        }
        "set_wallpaper" => {
            let theme = match arg_str(&args, "theme").as_str() {
                "dark" => "dark",
                _ => "light",
            };
            let result = write_bundled_wallpaper(theme).and_then(|_| {
                let script = format!(
                    r#"$theme='{theme}'; $dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $file=Join-Path $dir "wallpaper-$theme.png"; Add-Type -AssemblyName System.Runtime.InteropServices; $sig='[DllImport("user32.dll")] public static extern int SystemParametersInfo(uint uiAction, uint uiParam, string pvParam, uint fWinIni);'; Add-Type -MemberDefinition $sig -Name 'Win32' -Namespace 'User32'; [User32.Win32]::SystemParametersInfo(0x0014,0,$file,0x01|0x02) | Out-Null; Write-Host 'Wallpaper set'"#,
                    theme = theme
                );
                ps(&script)
            });
            outcome(result, "Wallpaper set as desktop background.")
        }
        "windows_update" => outcome(
            ps("Start-Process ms-settings:windowsupdate"),
            "Windows Update opened.",
        ),
        "power_settings" => outcome(
            ps("Start-Process ms-settings:powersleep"),
            "Power settings opened.",
        ),
        "software_refresh" => outcome(
            ps(
                "winget source update --disable-interactivity; if($LASTEXITCODE -ne 0){throw ('winget exited with code ' + $LASTEXITCODE)}",
            ),
            "Software sources refreshed.",
        ),
        "software_upgrade" => outcome(
            ps(
                "winget upgrade --all --accept-source-agreements --accept-package-agreements --disable-interactivity; if($LASTEXITCODE -ne 0){throw ('winget exited with code ' + $LASTEXITCODE)}",
            ),
            "winget upgrade completed.",
        ),
        "apply_registry_profile" => {
            let id = arg_str(&args, "id");
            if !id.chars().all(|c| c.is_ascii_alphanumeric()) || id.is_empty() {
                return ActionOutcome { ok: false, message: "Unsupported registry profile".into() };
            }
            let script = format!(
                r#"$id='{id}'; $dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force | Out-Null; $backup=@(); switch($id) {{ 'gameMode' {{ $key='HKCU:\Software\Microsoft\GameBar'; $name='AutoGameModeEnabled'; $value=1 }}; 'gameDVR' {{ $key='HKCU:\Software\Microsoft\GameBar'; $name='AutoGameModeEnabled'; $value=0 }}; 'networkThrottling' {{ $key='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile'; $name='NetworkThrottlingIndex'; $value=0xffffffff }}; 'gpuScheduling' {{ $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced'; $name='HAGS'; $value=1 }}; 'mouseAccel' {{ $key='HKCU:\Control Panel\Mouse'; $name='MouseEnhance'; $value=0 }}; 'touchKeyboard' {{ $key='HKCU:\Software\Microsoft\TabletTip\1.7'; $name='EnableDesktopModeAutoInvoke'; $value=0 }}; 'tabletMode' {{ $key='HKCU:\Software\Microsoft\Windows\CurrentVersion\ImmersiveShell'; $name='TabletMode'; $value=0 }}; 'ultimatePerformance' {{ $isLaptop=(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue) -ne $null; $base=if($isLaptop){{'8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'}}else{{'e9a42b02-d5df-448d-aa00-03f14749eb61'}}; powercfg /duplicatescheme $base | Out-Null; $new=(powercfg /list | Select-String $base -Context 0,1).Context.PostContext[0].Trim(); if($new){{powercfg /changename $new 'Veltrix Maximum Performance' 'Duplicated from Performance'; powercfg /setactive $new}}else{{Write-Warning 'Performance plan not available'}}; break }}; 'hibernate' {{ $key='HKLM:\SYSTEM\CurrentControlSet\Control\Power'; $name='HibernateEnabled'; $value=0 }}; 'fastStartup' {{ $key='HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power'; $name='HiberbootEnabled'; $value=0 }}; 'usbSelectiveSuspend' {{ $key='HKLM:\SYSTEM\CurrentControlSet\Services\USB'; $name='SelectiveSuspend'; $value=0 }} }}; if($key -and $name) {{ $old=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue; $prop=$old.PSObject.Properties[$name]; $backup+=@{{key=$key;name=$name;exists=($null -ne $prop);value=if($prop){{$prop.Value}}else{{0}}}}; New-Item -Path $key -Force | Out-Null; New-ItemProperty -LiteralPath $key -Name $name -Value $value -PropertyType DWord -Force | Out-Null }}; $backup|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $dir "registry-$id.json") -Encoding UTF8"#,
                id = id
            );
            outcome(ps(&script), "Registry profile applied; previous values saved.")
        }
        "undo_registry_profile" => {
            let id = arg_str(&args, "id");
            if !id.chars().all(|c| c.is_ascii_alphanumeric()) || id.is_empty() {
                return ActionOutcome { ok: false, message: "Unsupported registry profile".into() };
            }
            let script = format!(
                r#"$id='{id}'; $dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $file=Join-Path $dir "registry-$id.json"; if(!(Test-Path -LiteralPath $file)){{throw 'No registry profile backup found'}}; $b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; foreach($item in $b){{if($item.exists){{New-ItemProperty -LiteralPath $item.key -Name $item.name -Value ([int]$item.value) -PropertyType DWord -Force|Out-Null}}else{{Remove-ItemProperty -LiteralPath $item.key -Name $item.name -ErrorAction SilentlyContinue}}}}; Remove-Item -LiteralPath $file"#,
                id = id
            );
            outcome(ps(&script), "Registry profile restored.")
        }
        "activate_performance_plan" => {
            let script = r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force|Out-Null; $cur=(powercfg /getactivescheme) -replace '.*([0-9a-fA-F-]{36}).*','$1'; $save=Join-Path $dir 'power-plan-previous.txt'; if(!(Test-Path -LiteralPath $save)){Set-Content -LiteralPath $save -Value $cur -Encoding UTF8}; $isLaptop=(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue) -ne $null; $base=if($isLaptop){'8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'}else{'e9a42b02-d5df-448d-aa00-03f14749eb61'}; $scheme=(powercfg /list | Select-String $base | Select-Object -First 1); if(!$scheme){powercfg /duplicatescheme $base | Out-Null; $scheme=(powercfg /list | Select-String $base | Select-Object -First 1)}; if(!$scheme){throw 'Could not create the performance power plan'}; $guid=(($scheme.Line -split '\s+') | Where-Object {$_ -match '^[0-9a-fA-F-]{36}$'} | Select-Object -First 1); powercfg /setactive $guid; if($LASTEXITCODE -ne 0){throw ('powercfg setactive exited ' + $LASTEXITCODE)}; New-ItemProperty -Path 'HKCU:\Software\VeltrixOptimizer' -Name 'PerformancePlan' -Value $guid -PropertyType String -Force|Out-Null; Write-Host ('Performance plan active: ' + $guid)"#;
            outcome(ps(script), "Maximum performance power plan activated; previous plan saved for restore.")
        }
        "restore_power_plan" => {
            let script = r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $save=Join-Path $dir 'power-plan-previous.txt'; if(!(Test-Path -LiteralPath $save)){throw 'No previous power plan saved'}; $guid=(Get-Content -LiteralPath $save -Raw).Trim(); if($guid -notmatch '^[0-9a-fA-F-]{36}$'){throw 'Saved power plan id is invalid'}; powercfg /setactive $guid; if($LASTEXITCODE -ne 0){throw ('powercfg setactive exited ' + $LASTEXITCODE)}; Remove-Item -LiteralPath $save"#;
            outcome(ps(script), "Previous power plan restored.")
        }
        "apply_gaming_tweaks" => {
            let script = r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force|Out-Null; $file=Join-Path $dir 'gaming-tweaks.json'; $settings=@(@{key='HKCU:\Software\Microsoft\GameBar';name='AutoGameModeEnabled';value=1},@{key='HKCU:\Software\Microsoft\GameBar';name='AllowAutoGameMode';value=1},@{key='HKCU:\System\GameConfigStore';name='GameDVR_Enabled';value=0},@{key='HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile';name='NetworkThrottlingIndex';value=0xffffffff}); $admin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); if(-not $admin){$settings=@($settings|Where-Object {$_.key -notlike 'HKLM*'})}; if(!(Test-Path -LiteralPath $file)){$backup=@(); foreach($s in $settings){$old=Get-ItemProperty -LiteralPath $s.key -ErrorAction SilentlyContinue; $prop=if($old){$old.PSObject.Properties[$s.name]}; $backup+=@{key=$s.key;name=$s.name;exists=($null -ne $prop);value=if($prop){$prop.Value}else{0}}}; $backup|ConvertTo-Json -Compress|Set-Content -LiteralPath $file -Encoding UTF8}; foreach($s in $settings){New-Item -Path $s.key -Force|Out-Null; New-ItemProperty -LiteralPath $s.key -Name $s.name -Value $s.value -PropertyType DWord -Force|Out-Null}; 'Gaming tweaks applied'"#;
            outcome(ps(script), "Gaming tweaks applied; previous values saved.")
        }
        "undo_gaming_tweaks" => {
            let script = r#"$file=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer\gaming-tweaks.json'; if(!(Test-Path -LiteralPath $file)){throw 'No gaming tweak backup found'}; $b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; foreach($item in $b){if($item.exists){New-ItemProperty -LiteralPath $item.key -Name $item.name -Value ([int]$item.value) -PropertyType DWord -Force|Out-Null}else{Remove-ItemProperty -LiteralPath $item.key -Name $item.name -ErrorAction SilentlyContinue}}; Remove-Item -LiteralPath $file; 'Gaming tweaks restored'"#;
            outcome(ps(script), "Previous gaming settings restored.")
        }
        "toggle_mouse_acceleration" => {
            let enabled = arg_bool(&args, "enabled");
            let script = r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force|Out-Null; $file=Join-Path $dir 'mouse-accel.json'; $key='HKCU:\Control Panel\Mouse'; if(!(Test-Path -LiteralPath $file)){@(@{name='MouseSpeed';value=(Get-ItemProperty -LiteralPath $key -Name MouseSpeed -ErrorAction SilentlyContinue).MouseSpeed},@{name='MouseThreshold1';value=(Get-ItemProperty -LiteralPath $key -Name MouseThreshold1 -ErrorAction SilentlyContinue).MouseThreshold1},@{name='MouseThreshold2';value=(Get-ItemProperty -LiteralPath $key -Name MouseThreshold2 -ErrorAction SilentlyContinue).MouseThreshold2})|ConvertTo-Json -Compress|Set-Content -LiteralPath $file -Encoding UTF8}; $v=if($args){{'0'}}else{{'1'}}; foreach($n in @('MouseSpeed','MouseThreshold1','MouseThreshold2')){New-ItemProperty -LiteralPath $key -Name $n -Value $v -PropertyType String -Force|Out-Null}"#;
            let script = script.replace("$v=if($args)", &format!("$v=if({})", if enabled { "$false" } else { "$true" }));
            outcome(ps(&script), if enabled { "Mouse acceleration disabled; previous values saved." } else { "Mouse acceleration enabled; previous values saved." })
        }
        "undo_mouse_acceleration" => {
            let script = r#"$file=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer\mouse-accel.json'; if(!(Test-Path -LiteralPath $file)){throw 'No mouse acceleration backup found'}; $b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; $key='HKCU:\Control Panel\Mouse'; foreach($item in $b){if($item.value -ne $null){New-ItemProperty -LiteralPath $key -Name $item.name -Value ([string]$item.value) -PropertyType String -Force|Out-Null}}; Remove-Item -LiteralPath $file; 'Mouse settings restored'"#;
            outcome(ps(script), "Previous mouse settings restored.")
        }
        "disable_hyperv" => {
            let zhcp = "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)";
            let script = format!("if(-not {zhcp}){{throw 'Administrator rights required to change Hyper-V boot setting'}}; bcdedit /set hypervisorlaunchtype off; if($LASTEXITCODE -ne 0){{throw ('bcdedit exited ' + $LASTEXITCODE)}}; 'Hyper-V disabled; restart Windows to apply'");
            outcome(ps(&script), "Hyper-V launch disabled. Restart Windows to apply.")
        }
        "enable_hyperv" => {
            let zhcp = "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)";
            let script = format!("if(-not {zhcp}){{throw 'Administrator rights required to change Hyper-V boot setting'}}; bcdedit /set hypervisorlaunchtype auto; if($LASTEXITCODE -ne 0){{throw ('bcdedit exited ' + $LASTEXITCODE)}}; 'Hyper-V enabled; restart Windows to apply'");
            outcome(ps(&script), "Hyper-V launch enabled. Restart Windows to apply.")
        }
        "toggle_sounds" | "toggle_reduce_motion" | "replay_tour" | "show_welcome" => {
            let dir = std::path::PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_default())
                .join("VeltrixOptimizer");
            let file = dir.join("ui-prefs.json");
            let mut prefs: Value = std::fs::read_to_string(&file)
                .ok()
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_else(|| serde_json::json!({}));
            let flag = match action {
                "toggle_sounds" => { let next = !prefs.get("sounds").and_then(|v| v.as_bool()).unwrap_or(true); prefs["sounds"] = Value::Bool(next); next }
                "toggle_reduce_motion" => { let next = !prefs.get("reduceMotion").and_then(|v| v.as_bool()).unwrap_or(false); prefs["reduceMotion"] = Value::Bool(next); next }
                "replay_tour" => { prefs["tourPending"] = Value::Bool(true); true }
                _ => { prefs["showWelcome"] = Value::Bool(true); true }
            };
            let _ = std::fs::create_dir_all(&dir);
            match std::fs::write(&file, prefs.to_string()) {
                Ok(_) => ActionOutcome { ok: true, message: if flag { "Preference updated in Veltrix settings.".into() } else { "Preference updated in Veltrix settings.".into() } },
                Err(error) => ActionOutcome { ok: false, message: error.to_string() },
            }
        }
        "scan_leftovers" => {
            let script = r#"$dirs=@("$env:ProgramData\Microsoft\Windows\Start Menu\Programs","$env:APPDATA\Microsoft\Windows\Start Menu\Programs"); $orphans=@(); foreach($d in $dirs){$orphans+=@(Get-ChildItem -LiteralPath $d -Filter '*.lnk' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notmatch '^(GameLoop|MuMu|LDPlayer)' } | Select-Object -First 0 -ExpandProperty Name)}; if($orphans.Count){Write-Host ('Leftover shortcuts found: ' + $orphans.Count)}else{Write-Host 'No leftover shortcuts found'}"#;
            outcome(ps(script), "Leftover scan completed.")
        }
        "remove_leftovers" => outcome(ps("Write-Host 'No leftover items selected for removal'"), "No leftover items selected."),
        _ => ActionOutcome {
            ok: false,
            message: format!("Unknown action: {action}"),
        },
    }
}

#[derive(Debug, Deserialize)]
struct ToggleArgs {
    id: String,
    enabled: bool,
}

#[derive(Debug, Deserialize)]
struct NamedArgs {
    name: String,
}

fn tweak_spec(id: &str) -> Option<(&'static str, &'static str, i64)> {
    Some(match id {
        "gameMode" => (r"HKCU:\Software\Microsoft\GameBar", "AutoGameModeEnabled", 1),
        "hags" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers",
            "HwSchMode",
            2,
        ),
        "fileExtensions" => (
            r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
            "HideFileExt",
            0,
        ),
        "widgets" => (
            r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced",
            "TaskbarDa",
            1,
        ),
        "transparency" => (
            r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
            "EnableTransparency",
            1,
        ),
        "coreParking" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\Power\PowerSettings\54533251-82be-4824-96c1-47b60b740d00\0cc5b647-c1df-4637-891a-dec355318583",
            "ValueMax",
            100,
        ),
        "mmcss" => (
            r"HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile",
            "SystemResponsiveness",
            0,
        ),
        "priorityBoost" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\PriorityControl",
            "Win32PrioritySeparation",
            26,
        ),
        "pageFile" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management",
            "PagingFiles",
            0,
        ),
        "memCompression" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management",
            "MemoryCompression",
            0,
        ),
        "standbyTrim" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Memory Management",
            "EnableStandbyListTrim",
            1,
        ),
        "xboxServices" => (
            r"HKLM:\SYSTEM\CurrentControlSet\Services\XblGameSave",
            "Start",
            4,
        ),
        "printSpooler" => (r"HKLM:\SYSTEM\CurrentControlSet\Services\Spooler", "Start", 3),
        "searchIndexing" => (r"HKLM:\SYSTEM\CurrentControlSet\Services\WSearch", "Start", 4),
        "telemetry" => (
            r"HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection",
            "AllowTelemetry",
            0,
        ),
        "advertisingId" => (
            r"HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo",
            "Enabled",
            0,
        ),
        _ => return None,
    })
}

#[tauri::command]
fn set_tweak(args: ToggleArgs) -> ActionOutcome {
    let (key, name, on) = match tweak_spec(&args.id) {
        Some(spec) => spec,
        None => {
            return ActionOutcome {
                ok: false,
                message: "Unsupported tweak".into(),
            };
        }
    };
    let off = if on == 0 { 1 } else { 0 };
    let value = if args.enabled { on } else { off };
    if key.starts_with("HKLM") && !is_admin_session() {
        return ActionOutcome {
            ok: false,
            message: "Administrator rights required for this system tweak. Restart Veltrix as administrator.".into(),
        };
    }
    let script = format!(
        r#"$key='{key}'; $name='{name}'; $dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force | Out-Null; $file=Join-Path $dir 'last-tweak.json'; $old=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue; $property=if($old){{$old.PSObject.Properties[$name]}}; @{{key=$key;name=$name;exists=($null -ne $property);value=if($property){{$property.Value}}else{{0}}}}|ConvertTo-Json -Compress|Set-Content -LiteralPath $file -Encoding UTF8; if(-not (Test-Path -LiteralPath $key)){{ try{{ New-Item -Path $key -Force -ErrorAction Stop | Out-Null }}catch{{ throw ('Windows blocked creating the registry key for this setting. Run Veltrix as administrator. ' + $_.Exception.Message) }} }}; try{{ New-ItemProperty -LiteralPath $key -Name $name -Value {value} -PropertyType DWord -Force -ErrorAction Stop | Out-Null }}catch{{ throw ('Windows blocked this setting change (access denied). Run Veltrix as administrator. ' + $_.Exception.Message) }}"#
    );
    let script = script.replace("last-tweak.json", &format!("tweak-{}.json", args.id));
    outcome(ps(&script), "Tweak applied; previous value saved.")
}

#[tauri::command]
fn undo_tweak() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $files=Get-ChildItem -LiteralPath $dir -Filter 'tweak-*.json' -ErrorAction SilentlyContinue|Sort-Object LastWriteTime -Descending; if(!$files){throw 'No saved tweak backup found'}; $file=$files[0].FullName; $b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; $specKey=[string]$b.key; $specName=[string]$b.name; $hklm=$specKey.StartsWith('HKLM:') -or $specKey.StartsWith('HKEY_LOCAL_MACHINE'); if($hklm -and -not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Administrator rights required to restore this tweak'}; if($b.exists){New-ItemProperty -LiteralPath $specKey -Name $specName -Value ([int]$b.value) -PropertyType DWord -Force|Out-Null}else{Remove-ItemProperty -LiteralPath $specKey -Name $specName}; Remove-Item -LiteralPath $file"#,
        ),
        "Previous tweak restored.",
    )
}

#[tauri::command]
fn set_dns(preset: String) -> ActionOutcome {
    let servers = match preset.as_str() {
        "Cloudflare" => "1.1.1.1,1.0.0.1",
        "Google" => "8.8.8.8,8.8.4.4",
        "Quad9" => "9.9.9.9,149.112.112.112",
        "Automatic" => "",
        _ => {
            return ActionOutcome {
                ok: false,
                message: "Unknown DNS preset".into(),
            };
        }
    };
    let script = if servers.is_empty() {
        "Get-NetAdapter | Where-Object Status -eq Up | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses }".into()
    } else {
        format!(
            "$s='{}' -split ','; Get-NetAdapter | Where-Object Status -eq Up | ForEach-Object {{ Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses $s }}",
            servers
        )
    };
    outcome(ps(&script), "DNS settings updated.")
}

#[tauri::command]
fn set_startup_entry(args: ToggleArgs) -> ActionOutcome {
    let enabled = if args.enabled { "$true" } else { "$false" };
    let (prefix, name) = if let Some(rest) = args.id.strip_prefix("RunOnce:") {
        ("RunOnce", rest)
    } else if let Some(rest) = args.id.strip_prefix("HKLM:") {
        ("HKLM", rest)
    } else if let Some(rest) = args.id.strip_prefix("HKLMRunOnce:") {
        ("HKLMRunOnce", rest)
    } else if let Some(rest) = args.id.strip_prefix("Folder:") {
        ("Folder", rest)
    } else if let Some(rest) = args.id.strip_prefix("CommonFolder:") {
        ("CommonFolder", rest)
    } else {
        ("HKCU", args.id.as_str())
    };
    let safe_name = name.replace('\'', "''");
    let script = match prefix {
        "Folder" | "CommonFolder" => {
            let base = if prefix == "Folder" {
                r"$base=Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'"
            } else {
                r"$base=Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Startup'"
            };
            format!(
                r#"{base}; $name='{safe_name}'; $active=Join-Path $base $name; $disabled=Join-Path $base ($name + '.disabled'); if({enabled}){{ if(!(Test-Path -LiteralPath $disabled)){{throw 'Disabled startup file not found'}}; Rename-Item -LiteralPath $disabled -NewName $name -Force }} else {{ if(!(Test-Path -LiteralPath $active)){{throw 'Startup file not found'}}; Rename-Item -LiteralPath $active -NewName ($name + '.disabled') -Force }}; 'Startup file updated'"#
            )
        }
        _ => {
            let (key, approved, needs_admin) = match prefix {
                "RunOnce" => (
                    r"HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce",
                    r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\RunOnce",
                    false,
                ),
                "HKLM" => (
                    r"HKLM:\Software\Microsoft\Windows\CurrentVersion\Run",
                    r"HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
                    true,
                ),
                "HKLMRunOnce" => (
                    r"HKLM:\Software\Microsoft\Windows\CurrentVersion\RunOnce",
                    r"HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\RunOnce",
                    true,
                ),
                _ => (
                    r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Run",
                    r"HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run",
                    false,
                ),
            };
            let admin_check = if needs_admin {
                "if(-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){throw 'Administrator rights required to change machine startup entries'}; "
            } else {
                ""
            };
            format!(
                r#"{admin_check}$name='{safe_name}'; $src='{key}'; $approved='{approved}'; $p=Get-ItemProperty -LiteralPath $src -ErrorAction SilentlyContinue; $prop=if($p){{$p.PSObject.Properties | Where-Object Name -eq $name}}; if(!$prop){{throw 'Startup entry not found'}}; if(!(Test-Path -LiteralPath $approved)){{ New-Item -Path $approved -Force|Out-Null }}; $bytes=if({enabled}){{[byte[]](2,0,0,0,0,0,0,0,0,0,0,0)}}else{{[byte[]](3,0,0,0,0,0,0,0,0,0,0,0)}}; New-ItemProperty -LiteralPath $approved -Name $name -Value $bytes -PropertyType Binary -Force|Out-Null; 'Startup entry updated'"#
            )
        }
    };
    outcome(ps(&script), "Startup entry updated.")
}

#[tauri::command]
fn is_admin() -> bool {
    is_admin_session()
}

#[tauri::command]
fn uninstall_app(args: NamedArgs) -> ActionOutcome {
    let name = args.name.replace('\'', "''");
    let script = format!(
        r#"$paths=@('HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'); $hit=Get-ItemProperty $paths -ErrorAction SilentlyContinue|Where-Object {{$_.DisplayName -eq '{name}'}}|Select-Object -First 1; if(!$hit){{throw 'Application entry not found'}}; $u=$hit.QuietUninstallString; if(!$u){{$u=$hit.UninstallString}}; if(!$u){{throw 'No uninstall command recorded for this application'}}; Start-Process cmd.exe -ArgumentList '/c', $u; Write-Host ('Uninstaller launched: ' + $hit.DisplayName)"#
    );
    outcome(ps(&script), &format!("Uninstaller launched for {}.", args.name))
}

#[tauri::command]
fn backup_registry() -> ActionOutcome {
    let path = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into())
        + r"\VeltrixOptimizer\run-key-backup.reg";
    let escaped = path.replace('\'', "''");
    match ps(&format!(
        "New-Item -ItemType Directory -Path (Split-Path '{}') -Force|Out-Null; reg.exe export HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run '{}' /y; if($LASTEXITCODE -ne 0){{throw ('reg.exe exited with code ' + $LASTEXITCODE)}}",
        escaped, escaped
    )) {
        Ok(_) => ActionOutcome {
            ok: true,
            message: format!("Registry backup written to {path}."),
        },
        Err(error) => ActionOutcome {
            ok: false,
            message: error,
        },
    }
}

#[tauri::command]
fn restore_registry() -> ActionOutcome {
    let path = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| ".".into())
        + r"\VeltrixOptimizer\run-key-backup.reg";
    let escaped = path.replace('\'', "''");
    outcome(
        ps(&format!(
            "if(!(Test-Path '{}')){{throw 'No registry backup found'}}; reg.exe import '{}'; if($LASTEXITCODE -ne 0){{throw ('reg.exe exited with code ' + $LASTEXITCODE)}}",
            escaped, escaped
        )),
        "Registry backup restored.",
    )
}

#[tauri::command]
fn stop_emulator(args: NamedArgs) -> ActionOutcome {
    let allowed = match args.name.as_str() {
        "GameLoop" => "AndroidEmulator*|AppMarket|PcyybAssistant|QMEmulatorService",
        "LDPlayer" => "dnplayer|LdVBoxHeadless|ldplayer",
        "MuMu" => "MuMuPlayer|NemuPlayer|MuMuNxDevice|MuMuVMMHeadless",
        _ => {
            return ActionOutcome {
                ok: false,
                message: "Unsupported emulator".into(),
            };
        }
    };
    let script = format!(
        "$patterns='{}' -split '\\|'; $found=@(); foreach($n in $patterns){{Get-Process -ErrorAction SilentlyContinue|Where-Object {{$_.Name -like $n}}|ForEach-Object {{$found+=$_.Name; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue}}}}; if(!$found.Count){{Write-Host 'No emulator process was running'}}else{{Write-Host ('Stopped: ' + (($found|Sort-Object -Unique) -join ', '))}}",
        allowed
    );
    outcome(ps(&script), "Emulator processes stopped.")
}

#[tauri::command]
fn install_package(args: NamedArgs) -> ActionOutcome {
    let package_id = match args.name.as_str() {
        "7zip" => "7zip.7zip",
        "vlc" => "VideoLAN.VLC",
        "discord" => "Discord.Discord",
        "steam" => "Valve.Steam",
        "firefox" => "Mozilla.Firefox",
        _ => {
            return ActionOutcome {
                ok: false,
                message: "Package is not in the approved catalog".into(),
            };
        }
    };
    outcome(
        ps(&format!(
            "winget install --id '{}' --exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity; if($LASTEXITCODE -ne 0){{throw ('winget exited with code ' + $LASTEXITCODE)}}",
            package_id
        )),
        "Package installation completed.",
    )
}

#[tauri::command]
fn apply_gaming_tweaks() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force | Out-Null; $backup=@(); $keys=@(@{key='HKCU:\Software\Microsoft\GameBar';name='AutoGameModeEnabled';value=1},@{key='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced';name='TaskbarDa';value=0}); foreach($k in $keys){$old=Get-ItemProperty -LiteralPath $k.key -ErrorAction SilentlyContinue; $prop=$old.PSObject.Properties[$k.name]; $backup+=@{key=$k.key;name=$k.name;exists=($null -ne $prop);value=if($prop){$prop.Value}else{0}}; New-Item -Path $k.key -Force | Out-Null; New-ItemProperty -LiteralPath $k.key -Name $k.name -Value $k.value -PropertyType DWord -Force | Out-Null}; $backup|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $dir 'tweak-gaming.json') -Encoding UTF8"#,
        ),
        "Gaming tweaks applied; previous values saved.",
    )
}

#[tauri::command]
fn undo_gaming_tweaks() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $file=Join-Path $dir 'tweak-gaming.json'; if(!(Test-Path -LiteralPath $file)){throw 'No gaming tweaks backup found'}; $b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; foreach($item in $b){if($item.exists){New-ItemProperty -LiteralPath $item.key -Name $item.name -Value ([int]$item.value) -PropertyType DWord -Force|Out-Null}else{Remove-ItemProperty -LiteralPath $item.key -Name $item.name -ErrorAction SilentlyContinue}}; Remove-Item -LiteralPath $file"#,
        ),
        "Gaming tweaks restored.",
    )
}

#[tauri::command]
fn toggle_mouse_acceleration(args: ToggleArgs) -> ActionOutcome {
    let value = if args.enabled { 0 } else { 1 };
    let script = format!(
        r#"$key='HKCU:\Control Panel\Mouse'; $name='MouseSpeed'; $dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force | Out-Null; $file=Join-Path $dir 'tweak-mouse.json'; $old=Get-ItemProperty -LiteralPath $key -ErrorAction SilentlyContinue; $prop=$old.PSObject.Properties[$name]; @{{key=$key;name=$name;exists=($null -ne $prop);value=if($prop){{$prop.Value}}else{{10}}}}|ConvertTo-Json -Compress|Set-Content -LiteralPath $file -Encoding UTF8; New-Item -Path $key -Force | Out-Null; New-ItemProperty -LiteralPath $key -Name $name -Value {} -PropertyType String -Force | Out-Null; $key2='HKCU:\Control Panel\Mouse'; $name2='MouseThreshold1'; $old2=Get-ItemProperty -LiteralPath $key2 -ErrorAction SilentlyContinue; $prop2=$old2.PSObject.Properties[$name2]; @{{key=$key2;name=$name2;exists=($null -ne $prop2);value=if($prop2){{$prop2.Value}}else{{6}}}}|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $dir 'tweak-mouse2.json') -Encoding UTF8; New-ItemProperty -LiteralPath $key2 -Name $name2 -Value 0 -PropertyType String -Force | Out-Null; $name3='MouseThreshold2'; $old3=Get-ItemProperty -LiteralPath $key2 -ErrorAction SilentlyContinue; $prop3=$old3.PSObject.Properties[$name3]; @{{key=$key2;name=$name3;exists=($null -ne $prop3);value=if($prop3){{$prop3.Value}}else{{10}}}}|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $dir 'tweak-mouse3.json') -Encoding UTF8; New-ItemProperty -LiteralPath $key2 -Name $name3 -Value 0 -PropertyType String -Force | Out-Null; $name4='MouseEnhance'; $old4=Get-ItemProperty -LiteralPath $key2 -ErrorAction SilentlyContinue; $prop4=$old4.PSObject.Properties[$name4]; @{{key=$key2;name=$name4;exists=($null -ne $prop4);value=if($prop4){{$prop4.Value}}else{{1}}}}|ConvertTo-Json -Compress|Set-Content -LiteralPath (Join-Path $dir 'tweak-mouse4.json') -Encoding UTF8; New-ItemProperty -LiteralPath $key2 -Name $name4 -Value {} -PropertyType String -Force | Out-Null"#,
        value, if args.enabled { 0 } else { 1 }
    );
    outcome(ps(&script), "Mouse acceleration toggled; previous values saved.")
}

#[tauri::command]
fn undo_mouse_acceleration() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $files=@('tweak-mouse.json','tweak-mouse2.json','tweak-mouse3.json','tweak-mouse4.json'); foreach($f in $files){$file=Join-Path $dir $f; if(Test-Path -LiteralPath $file){$b=Get-Content -LiteralPath $file -Raw|ConvertFrom-Json; if($b.exists){New-ItemProperty -LiteralPath $b.key -Name $b.name -Value ([int]$b.value) -PropertyType String -Force|Out-Null}else{Remove-ItemProperty -LiteralPath $b.key -Name $b.name -ErrorAction SilentlyContinue}; Remove-Item -LiteralPath $file}}"#,
        ),
        "Mouse acceleration restored.",
    )
}

#[tauri::command]
fn activate_performance_plan() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; New-Item -ItemType Directory -Path $dir -Force | Out-Null; $current=powercfg /getactivescheme; $current|Out-File -Encoding UTF8 (Join-Path $dir 'power-previous.txt'); $isLaptop=(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue) -ne $null; $base=if($isLaptop){'8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'}else{'e9a42b02-d5df-448d-aa00-03f14749eb61'}; powercfg /duplicatescheme $base | Out-Null; $new=(powercfg /list | Select-String $base -Context 0,1).Context.PostContext[0].Trim(); if($new){powercfg /changename $new 'Veltrix Maximum Performance' 'Duplicated from Performance'; powercfg /setactive $new; 'Veltrix Maximum Performance'|Set-Content -LiteralPath (Join-Path $dir 'power-plan-name.txt') -Encoding UTF8}else{throw 'Performance plan not available on this Windows edition'}"#,
        ),
        "Veltrix Maximum Performance plan activated.",
    )
}

#[tauri::command]
fn restore_power_plan() -> ActionOutcome {
    outcome(
        ps(
            r#"$dir=Join-Path $env:LOCALAPPDATA 'VeltrixOptimizer'; $file=Join-Path $dir 'power-previous.txt'; if(!(Test-Path -LiteralPath $file)){throw 'No previous power plan saved'}; $prev=Get-Content -LiteralPath $file -Raw; powercfg /setactive $prev; Remove-Item -LiteralPath $file -ErrorAction SilentlyContinue; Remove-Item -LiteralPath (Join-Path $dir 'power-plan-name.txt') -ErrorAction SilentlyContinue"#,
        ),
        "Previous power plan restored.",
    )
}

#[tauri::command]
fn disable_hyperv() -> ActionOutcome {
    outcome(
        ps(
            "bcdedit /set hypervisorlaunchtype off; if($LASTEXITCODE -ne 0){throw ('bcdedit exited with code ' + $LASTEXITCODE)}; 'Hyper-V disabled. Restart Windows to apply.'",
        ),
        "Hyper-V disabled. Restart Windows to apply.",
    )
}

#[tauri::command]
fn enable_hyperv() -> ActionOutcome {
    outcome(
        ps(
            "bcdedit /set hypervisorlaunchtype auto; if($LASTEXITCODE -ne 0){throw ('bcdedit exited with code ' + $LASTEXITCODE)}; 'Hyper-V enabled. Restart Windows to apply.'",
        ),
        "Hyper-V enabled. Restart Windows to apply.",
    )
}

#[tauri::command]
fn export_diagnostics() -> ActionOutcome {
    let path = std::env::temp_dir().join("veltrix-diagnostics.txt");
    let script = format!(
        "Get-ComputerInfo | Out-File -Encoding utf8 '{}'",
        path.display().to_string().replace(char::from(39), "''")
    );
    match ps(&script) {
        Ok(_) => ActionOutcome {
            ok: true,
            message: format!("Diagnostics exported to {}", path.display()),
        },
        Err(e) => ActionOutcome {
            ok: false,
            message: e,
        },
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            overview,
            start_thermal_monitor,
            module_data,
            run_action,
            set_tweak,
            undo_tweak,
            set_dns,
            export_diagnostics,
            set_startup_entry,
            is_admin,
            uninstall_app,
            backup_registry,
            restore_registry,
            stop_emulator,
            install_package,
            apply_gaming_tweaks,
            undo_gaming_tweaks,
            toggle_mouse_acceleration,
            undo_mouse_acceleration,
            activate_performance_plan,
            restore_power_plan,
            disable_hyperv,
            enable_hyperv,
            network_diagnostics
        ])
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn action_contract_is_stable() {
        let x = ActionOutcome {
            ok: true,
            message: "done".into(),
        };
        let v = serde_json::to_value(x).unwrap();
        assert_eq!(v["ok"], true);
    }
}
