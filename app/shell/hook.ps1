# Run by OwlShell once the user's profile has loaded. See bashrc for what it
# is for. Written for Windows PowerShell 5 as well, which has no `e escape.
$global:__OwlMark = $env:OWL_SHELL_MARK
Remove-Item Env:OWL_SHELL_MARK, Env:OWL_SHELL_HOOK -ErrorAction SilentlyContinue
$global:__OwlPrompt = $function:prompt

function global:prompt {
  $ok = $?
  $last = $global:LASTEXITCODE
  $code = if ($ok) { 0 } elseif ($last) { $last } else { 1 }
  [Console]::Write("$([char]27)]133;D;$code;owl=$global:__OwlMark$([char]7)")
  $global:LASTEXITCODE = $last
  & $global:__OwlPrompt
}

if ($function:PSConsoleHostReadLine) {
  $global:__OwlReadLine = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__OwlReadLine
    if ("$line".Trim()) { [Console]::Write("$([char]27)]133;C;owl=$global:__OwlMark$([char]7)") }
    $line
  }
}
