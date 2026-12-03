# Windows PowerShell 5.1's command names with -NoProfile, written to names.json (the alias table of
# desktop/src/common/terminal-rules-ps.ts is checked against it). Run with
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File names.ps1 > names.json
$a = Get-Alias | ForEach-Object { $_.Name.ToLower() + '=' + $_.Definition }
$m = Get-Module -ListAvailable | ForEach-Object { foreach ($k in $_.ExportedAliases.Keys) { $k.ToLower() + '=' + $_.ExportedAliases[$k].Definition } } | Sort-Object -Unique
$f = Get-ChildItem function: | ForEach-Object { $_.Name }
[ordered]@{ aliases = @($a); moduleAliases = @($m); functions = @($f); version = $PSVersionTable.PSVersion.ToString() } | ConvertTo-Json -Depth 3 -Compress
