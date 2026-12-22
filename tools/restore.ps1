# Восстановление базы из ежедневной копии. Нынешняя база не удаляется, а откладывается в папку data\before-restore.
param([string]$Copy)
. (Join-Path $PSScriptRoot 'common.ps1')
try {
  $name = 'dokumentoved'
  $data = Join-Path $script:Root 'data'
  $list = @(Get-ChildItem -LiteralPath (Join-Path $data 'backups') -Filter "$name-????-??-??.db" -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
  if (-not $list.Count) { throw 'Копий пока нет. Они создаются каждый день, когда программа запущена.' }
  if (-not $Copy) {
    Say 'Копии базы, сначала новые:' 'Cyan'
    for ($i = 0; $i -lt $list.Count; $i++) { Say ("  {0}. {1}" -f ($i + 1), $list[$i].BaseName.Substring($name.Length + 1)) }
    Say 'Всё, что внесено после этой даты, в программе пропадёт. Нынешняя база сохранится отдельно.' 'Yellow'
    $n = 0
    $answer = Read-Host 'Номер копии (Enter - отмена)'
    if (-not [int]::TryParse($answer, [ref]$n) -or $n -lt 1 -or $n -gt $list.Count) { Say 'Отменено, ничего не изменилось.'; exit 0 }
    $file = $list[$n - 1]
  } else { $file = $list | Where-Object { $_.Name -eq $Copy } | Select-Object -First 1; if (-not $file) { throw 'Такой копии нет.' } }
  [void](Stop-App)
  $old = Join-Path $data ('before-restore\' + (Get-Date -Format 'yyyy-MM-dd_HH-mm-ss'))
  New-Item -ItemType Directory -Force $old | Out-Null
  # Вместе с базой уходят её рабочие файлы -wal и -shm: иначе они испортят восстановленную.
  foreach ($x in "$name.db", "$name.db-wal", "$name.db-shm") { $f = Join-Path $data $x; if (Test-Path -LiteralPath $f) { Move-Item -LiteralPath $f -Destination $old } }
  Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $data "$name.db")
  Say "Восстановлено: $($file.Name). Прежняя база лежит в $old" 'Green'
  Say 'Теперь запустите программу файлом «2_Запуск.bat».'
} catch { Say "Ошибка: $($_.Exception.Message)" 'Red'; exit 1 }
