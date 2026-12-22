. (Join-Path $PSScriptRoot 'common.ps1')
if (Stop-App) { Say 'Программа остановлена.' 'Green' } else { Say 'Программа не была запущена.' }