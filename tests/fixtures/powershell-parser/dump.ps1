# Parse every line of corpus.json with Windows PowerShell 5.1's own parser and write what it read to parsed.json
# (tests/unit/e-terminal-rules-ps-parser.test.ts compares it with desktop/src/common/terminal-rules-ps.ts). Run with
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File dump.ps1 <folder with corpus.json>
# The lines are only parsed, never run. Lines PowerShell itself reads as ONE command whose words are all constants are
# also given, without their command, to a small program that prints the words it received (echoargs.exe, compiled
# here): what a program really gets from 5.1 (it drops empty words and passes quotes unescaped). Command names are
# looked up with Get-Command (it runs nothing).
param([Parameter(Mandatory = $true)][string]$Dir)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
$corpus = [System.IO.File]::ReadAllText((Join-Path $Dir 'corpus.json'), $utf8) | ConvertFrom-Json
$echo = Join-Path $Dir 'echoargs.exe'
if (-not (Test-Path $echo)) {
  Add-Type -OutputType ConsoleApplication -OutputAssembly $echo -TypeDefinition @'
public static class EchoArgs {
  public static void Main(string[] a) {
    var parts = new string[a.Length];
    for (int i = 0; i < a.Length; i++) parts[i] = System.Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(a[i]));
    System.Console.Write("[" + string.Join(",", parts) + "]");
  }
}
'@
}
function El($e) {
  $t = $e.GetType().Name
  $o = [ordered]@{ t = $t; x = $e.Extent.Text }
  if ($e -is [System.Management.Automation.Language.StringConstantExpressionAst]) { $o.v = $e.Value; $o.q = [string]$e.StringConstantType }
  elseif ($e -is [System.Management.Automation.Language.ConstantExpressionAst]) { $o.v = [System.Convert]::ToString($e.Value, [System.Globalization.CultureInfo]::InvariantCulture); $o.vt = $e.Value.GetType().Name }
  elseif ($e -is [System.Management.Automation.Language.CommandParameterAst]) { $o.p = $e.ParameterName; $o.arg = $(if ($e.Argument) { $e.Argument.GetType().Name } else { $null }) }
  $o
}
$names = @{}
$out = foreach ($line in $corpus) {
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseInput($line, [ref]$tokens, [ref]$errors)
  $r = [ordered]@{ line = $line; errors = @($errors | ForEach-Object { $_.ErrorId }) }
  $r.blocks = @(@('ParamBlock', 'BeginBlock', 'ProcessBlock', 'DynamicParamBlock') | Where-Object { $ast.$_ })
  $st = @(if ($ast.EndBlock) { $ast.EndBlock.Statements } else { @() })
  $r.statements = $st.Count
  $r.traps = @(if ($ast.EndBlock -and $ast.EndBlock.Traps) { $ast.EndBlock.Traps } else { @() }).Count
  if ($st.Count -ge 1) {
    $s = $st[0]
    $r.statement = $s.GetType().Name
    if ($s -is [System.Management.Automation.Language.PipelineAst]) {
      $r.pipeline = $s.PipelineElements.Count
      $c = $s.PipelineElements[0]
      $r.element = $c.GetType().Name
      if ($c -is [System.Management.Automation.Language.CommandAst]) {
        $r.name = $c.GetCommandName()
        $r.invocation = [string]$c.InvocationOperator
        $r.redirections = $c.Redirections.Count
        $r.elements = @($c.CommandElements | ForEach-Object { El $_ })
        if ($r.name) { $names[$r.name] = 1 }
        $plain = $r.errors.Count -eq 0 -and $r.statements -eq 1 -and $r.pipeline -eq 1 -and $r.invocation -eq 'Unknown' -and $r.redirections -eq 0 -and $r.blocks.Count -eq 0 -and $r.traps -eq 0 -and
          @($c.CommandElements | Where-Object { -not ($_ -is [System.Management.Automation.Language.StringConstantExpressionAst] -or $_ -is [System.Management.Automation.Language.ConstantExpressionAst] -or ($_ -is [System.Management.Automation.Language.CommandParameterAst] -and -not $_.Argument)) }).Count -eq 0 -and
          $c.CommandElements[0] -is [System.Management.Automation.Language.StringConstantExpressionAst] -and [string]$c.CommandElements[0].StringConstantType -eq 'BareWord'
        $r.plain = $plain
        if ($plain) {
          # the words after the command, as a program receives them (the command replaced by echoargs.exe)
          $rest = $line.Substring($c.CommandElements[0].Extent.EndOffset)
          $got = & ([scriptblock]::Create('& ''' + $echo + '''' + $rest))
          $r.argv = @(([string]$got).Trim('[', ']').Split(',', [System.StringSplitOptions]::RemoveEmptyEntries) | ForEach-Object { [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($_)) })
        }
      }
    }
  }
  $r
}
$resolved = [ordered]@{}
foreach ($n in ($names.Keys | Sort-Object)) {
  $cmd = Get-Command -Name $n -ErrorAction SilentlyContinue | Select-Object -First 1
  $resolved[$n] = $(if ($cmd) { [ordered]@{ type = [string]$cmd.CommandType; name = $cmd.Name; resolved = $(if ($cmd.CommandType -eq 'Alias') { $cmd.ResolvedCommandName } else { $null }) } } else { $null })
}
$json = [ordered]@{ powershell = $PSVersionTable.PSVersion.ToString(); os = [System.Environment]::OSVersion.VersionString; lines = @($out); commands = $resolved } | ConvertTo-Json -Depth 8
[System.IO.File]::WriteAllText((Join-Path $Dir 'parsed.json'), $json, $utf8)
"done $(@($out).Count)"
