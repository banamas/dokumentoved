# КУАМ · Документовед — установка Ollama и модели.
. (Join-Path $PSScriptRoot 'common.ps1')
try {
  Say ''
  Say '=== Документовед: установка ИИ ===' 'Cyan'
  Say 'Нужно около 7 ГБ на диске и интернет. Скачается примерно 5 ГБ. Интернет нужен только сейчас.'
  Say ''

  $drive = Get-PSDrive -Name $env:LOCALAPPDATA.Substring(0, 1)
  if ($drive.Free -lt 7GB) { throw "Мало места на диске $($drive.Name): свободно $([math]::Round($drive.Free / 1GB)) ГБ, нужно 7 ГБ." }

  if (Find-Ollama) {
    Say '[1/3] Ollama уже установлена.' 'Green'
  } else {
    Say '[1/3] Скачиваю Ollama (около 1,9 ГБ)...' 'Yellow'
    $setup = Join-Path $env:TEMP 'OllamaSetup.exe'
    $complete = (Test-Path -LiteralPath $setup) -and (Get-AuthenticodeSignature -FilePath $setup).Status -eq 'Valid'
    if (-not $complete) {
      & curl.exe -L --fail --retry 3 -C - -o $setup 'https://ollama.com/download/OllamaSetup.exe'
      if ($LASTEXITCODE -ne 0) { throw 'Не удалось скачать Ollama. Проверьте интернет и запустите установку ещё раз: загрузка продолжится.' }
    }
    if ((Get-AuthenticodeSignature -FilePath $setup).Status -eq 'HashMismatch') { Remove-Item -LiteralPath $setup -Force; throw 'Скачанный файл повреждён. Запустите установку ещё раз.' }
    Say 'Устанавливаю Ollama...' 'Yellow'
    (Start-Process -FilePath $setup -ArgumentList '/SILENT', '/NORESTART' -PassThru).WaitForExit()
    Remove-Item -LiteralPath $setup -Force -ErrorAction SilentlyContinue
    if (-not (Find-Ollama)) { throw 'Ollama не установилась. Запустите установку ещё раз.' }
    Say 'Ollama установлена.' 'Green'
  }

  Say '[2/3] Запускаю Ollama...' 'Yellow'
  if (-not (Start-OllamaIfNeeded)) { throw 'Ollama не запускается. Перезагрузите компьютер и запустите установку ещё раз.' }

  Say "[3/3] Скачиваю модель $($script:Model) (около 3,3 ГБ)..." 'Yellow'
  & (Find-Ollama) pull $script:Model
  if ($LASTEXITCODE -ne 0) { throw 'Не удалось скачать модель. Проверьте интернет и запустите установку ещё раз: загрузка продолжится.' }

  Say ''
  Say 'Готово. Теперь запускайте «2_Запуск.bat».' 'Green'
} catch {
  Say ''
  Say "Ошибка: $($_.Exception.Message)" 'Red'
  exit 1
}
