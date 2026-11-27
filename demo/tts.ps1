# Text-to-speech for the demo narration, fully offline.
# Uses the Windows OneCore voices (more natural than the old SAPI ones).
#
#   powershell -ExecutionPolicy Bypass -File demo\tts.ps1 -Jobs jobs.json -Voice Mark
#
# jobs.json: [{ "text": "...", "out": "C:\\path\\scene1.wav" }, ...]
param(
  [Parameter(Mandatory = $true)][string]$Jobs,
  [string]$Voice = "Mark",
  [double]$Rate = 1.0
)
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]

# WinRT async -> .NET Task
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $task.Wait() | Out-Null
  $task.Result
}

$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
$pick = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
  Where-Object { $_.DisplayName -like "*$Voice*" } | Select-Object -First 1
if ($pick) { $synth.Voice = $pick }
$synth.Options.SpeakingRate = $Rate
Write-Host ("Voice: " + $synth.Voice.DisplayName)

foreach ($job in (Get-Content -Raw -Encoding UTF8 $Jobs | ConvertFrom-Json)) {
  $stream = Await ($synth.SynthesizeTextToStreamAsync($job.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
  $in = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
  $out = [System.IO.File]::Create($job.out)
  $in.CopyTo($out)
  $out.Close(); $in.Close()
  Write-Host ("  wrote " + $job.out)
}
