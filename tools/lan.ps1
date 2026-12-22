# Документовед — работа для всей локальной сети. Запускается от имени администратора.
. (Join-Path $PSScriptRoot 'common.ps1')
try {
  & netsh advfirewall firewall delete rule name="KUAM Dokumentoved" | Out-Null
  & netsh advfirewall firewall add rule name="KUAM Dokumentoved" dir=in action=allow protocol=TCP localport=$($script:Port) profile=domain,private | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Не удалось открыть порт в брандмауэре. Запустите файл от имени администратора.' }
  [void](Stop-App)
  if (-not (Start-App -Lan)) { throw 'Программа не запустилась. Подробности в файле data\errors.log' }
  [void](Start-OllamaIfNeeded)
  Say 'На других компьютерах откройте в браузере:' 'Green'
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } | ForEach-Object { Say "   http://$($_.IPAddress):$($script:Port)/" 'Green' }
  if (Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object { $_.NetworkCategory -eq 'Public' }) { Say 'Внимание: сеть отмечена в Windows как «Общедоступная», другие компьютеры не подключатся. Если это сеть университета, выберите для неё «Частная» в параметрах сети.' 'Yellow' }
  Say 'Этот компьютер должен оставаться включённым.'
  Start-Process "http://localhost:$($script:Port)/"
} catch { Say "Ошибка: $($_.Exception.Message)" 'Red'; exit 1 }