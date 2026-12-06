# 注册/更新 Windows 计划任务：每天 04:00 拉取生产服务器备份。
# 需要在有权限注册计划任务的账户下运行（普通用户通常可以；失败时用管理员 PowerShell）。

param(
    [string]$TaskName = "CMM Backup Pull",
    [string]$At = "04:00"
)

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "pull-backups.ps1"

if (-not (Test-Path -LiteralPath $scriptPath)) {
    throw "脚本不存在: $scriptPath"
}

$action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument ("-NoProfile -ExecutionPolicy Bypass -File `"{0}`"" -f $scriptPath)

$trigger = New-ScheduledTaskTrigger -Daily -At $At

$settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2)

try {
    Register-ScheduledTask `
        -TaskName $TaskName `
        -Action $action `
        -Trigger $trigger `
        -Settings $settings `
        -Description "每天拉取 crypto-market-monitor 的数据库备份与案例图片到 E:\code\backups" `
        -Force | Out-Null
} catch {
    Write-Error ("注册计划任务失败: {0}`n请在管理员 PowerShell 中重新运行本脚本。" -f $_.Exception.Message)
    exit 1
}

$task = Get-ScheduledTask -TaskName $TaskName
$info = Get-ScheduledTaskInfo -TaskName $TaskName

Write-Host ("已注册计划任务: {0}" -f $task.TaskName)
Write-Host ("触发器: 每天 {0}" -f $At)
Write-Host ("下次运行: {0}" -f $info.NextRunTime)
