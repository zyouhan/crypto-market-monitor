# 从生产服务器拉取备份到本机：
#   - 数据库备份集：scp 到 E:\code\backups\db\<stamp>\
#   - 交易案例图片：按文件名增量，流式 tar 到 E:\code\backups\images\（服务器不落盘）
#
# 配置：E:\code\backups\backup.local.json
# 用法：powershell -NoProfile -File pull-backups.ps1 [-ConfigPath <path>]

param(
    [string]$ConfigPath = "E:\code\backups\backup.local.json"
)

# Windows PowerShell 5.1 下，原生命令写 stderr 会被当成错误；这里统一用 Continue，
# 再通过 $LASTEXITCODE 显式判断失败。
$ErrorActionPreference = "Continue"

function Write-Log {
    param([string]$Message)

    $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
    Write-Host $line
    Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8
}

function Send-Alert {
    param([string]$Message)

    if (-not $script:AlertKey) {
        return
    }

    try {
        Invoke-RestMethod -Method Post `
            -Uri ("https://sctapi.ftqq.com/{0}.send" -f $script:AlertKey) `
            -Body @{
                title = "本地备份拉取失败 $(hostname)"
                desp = $Message
            } `
            -TimeoutSec 15 | Out-Null
    } catch {
        Write-Log "告警发送失败: $($_.Exception.Message)"
    }
}

if (-not (Test-Path -LiteralPath $ConfigPath)) {
    throw "配置文件不存在: $ConfigPath"
}

$config = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 -ErrorAction Stop | ConvertFrom-Json

$required = @("host", "port", "user", "sshKey", "remotePath", "localRoot")

foreach ($name in $required) {
    if (-not $config.$name) {
        throw "配置缺少字段: $name"
    }
}

$localRoot = [string]$config.localRoot
$dbDir = Join-Path $localRoot "db"
$imgDir = Join-Path $localRoot "images"
$logDir = Join-Path $localRoot "logs"
$knownHosts = Join-Path $localRoot "known_hosts"

foreach ($dir in @($localRoot, $dbDir, $imgDir, $logDir)) {
    if (-not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force -ErrorAction Stop | Out-Null
    }
}

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$script:LogFile = Join-Path $logDir ("pull-" + $stamp + ".log")
$script:AlertKey = ""

if ($config.alertSendKey) {
    $script:AlertKey = [string]$config.alertSendKey
}

$sshArgs = @(
    "-i", [string]$config.sshKey,
    "-p", [string]$config.port,
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", ("UserKnownHostsFile=" + $knownHosts),
    "-o", "ConnectTimeout=15"
)

$scpArgs = @(
    "-i", [string]$config.sshKey,
    "-P", [string]$config.port,
    "-o", "BatchMode=yes",
    "-o", "StrictHostKeyChecking=accept-new",
    "-o", ("UserKnownHostsFile=" + $knownHosts),
    "-o", "ConnectTimeout=15"
)

$target = "{0}@{1}" -f $config.user, $config.host
$remotePath = [string]$config.remotePath

Write-Log "开始拉取备份，目标 $target"

try {
    # 1) 数据库备份集
    $remoteSets = @(
        & ssh @sshArgs $target ("ls -1 '{0}/backups' 2>/dev/null" -f $remotePath) 2>$null
    ) | Where-Object { $_ -match "^\d{8}-\d{6}$" } | Sort-Object

    if ($LASTEXITCODE -ne 0) {
        throw "无法列出服务器备份目录"
    }

    $localSets = @(
        Get-ChildItem -LiteralPath $dbDir -Directory -ErrorAction SilentlyContinue |
            ForEach-Object { $_.Name }
    )

    $newSets = @($remoteSets | Where-Object { $localSets -notcontains $_ })

    Write-Log ("服务器备份集 {0} 个，本地已有 {1} 个，新增 {2} 个" -f $remoteSets.Count, $localSets.Count, $newSets.Count)

    foreach ($setName in $newSets) {
        Write-Log "拉取数据库备份集 $setName"

        & scp @scpArgs -r ("{0}:{1}/backups/{2}" -f $target, $remotePath, $setName) $dbDir 2>$null

        if ($LASTEXITCODE -ne 0) {
            throw "拉取备份集失败: $setName"
        }
    }

    # 2) 图片：按文件名增量
    $remoteNames = @(
        & ssh @sshArgs $target ("cd '{0}' && docker compose exec -T server sh -c 'ls -1 /app/data/case-images 2>/dev/null'" -f $remotePath) 2>$null
    ) | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne "" }

    $localNames = @(
        Get-ChildItem -LiteralPath $imgDir -File -ErrorAction SilentlyContinue |
            ForEach-Object { $_.Name }
    )

    $missing = @($remoteNames | Where-Object { $localNames -notcontains $_ })

    Write-Log ("服务器图片 {0} 个，本地 {1} 个，缺失 {2} 个" -f $remoteNames.Count, $localNames.Count, $missing.Count)

    if ($missing.Count -gt 0) {
        $listFile = Join-Path $logDir ("images-" + $stamp + ".txt")
        $batFile = Join-Path $logDir ("pull-images-" + $stamp + ".bat")

        # 必须用 LF 写文件：容器的 GNU tar 会把 CRLF 里的 \r 当成文件名的一部分。
        $listContent = ($missing -join "`n") + "`n"
        [System.IO.File]::WriteAllText($listFile, $listContent, (New-Object System.Text.ASCIIEncoding))

        $batContent = @"
@echo off
ssh -i "$($config.sshKey)" -p $($config.port) -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$knownHosts" $target "cd $remotePath && docker compose exec -T server tar -cf - -C /app/data/case-images -T -" < "$listFile" | tar -xf - -C "$imgDir"
exit /b %ERRORLEVEL%
"@

        Set-Content -LiteralPath $batFile -Value $batContent -Encoding ASCII

        & cmd.exe /c $batFile

        $imageExit = $LASTEXITCODE

        Remove-Item -LiteralPath $batFile -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $listFile -Force -ErrorAction SilentlyContinue

        if ($imageExit -ne 0) {
            throw "图片拉取失败（exit $imageExit）"
        }

        $stillMissing = @(
            $missing | Where-Object {
                -not (Test-Path -LiteralPath (Join-Path $imgDir $_))
            }
        )

        if ($stillMissing.Count -gt 0) {
            throw ("图片拉取后仍缺失 {0} 个文件" -f $stillMissing.Count)
        }

        Write-Log "图片增量拉取完成"
    }

    # 3) 本地保留：数据库备份集 30 天，日志 90 天
    $cutoff = (Get-Date).AddDays(-30)

    Get-ChildItem -LiteralPath $dbDir -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.CreationTime -lt $cutoff } |
        ForEach-Object {
            Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue
        }

    $logCutoff = (Get-Date).AddDays(-90)

    Get-ChildItem -LiteralPath $logDir -File -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTime -lt $logCutoff } |
        Remove-Item -Force -ErrorAction SilentlyContinue

    Write-Log "拉取完成"
    exit 0
} catch {
    $message = $_.Exception.Message
    Write-Log ("拉取失败: " + $message)
    Send-Alert $message
    exit 1
}
