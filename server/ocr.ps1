# Распознавание текста со скана средствами Windows. Файл никуда не отправляется.
param([Parameter(Mandatory = $true)][string]$Path, [int]$MaxPages = 15)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Data.Pdf.PdfDocument, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $null = [Windows.Data.Pdf.PdfPageRenderOptions, Windows.Data.Pdf, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
  $ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
  $opT = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $opA = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
  function Wait-Op($op, [type]$type) { $t = $opT.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language 'ru'))
  if ($null -eq $engine) { throw 'NOLANG' }
  function Read-Stream($stream) {
    $dec = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $max = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    if ($dec.PixelWidth -gt $max -or $dec.PixelHeight -gt $max) { throw 'TOOBIG' }
    $bmp = Wait-Op ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Wait-Op ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $bmp.Dispose()
    # Строки сверху вниз; большой промежуток между строками означает новый абзац.
    $prev = $null
    $rows = foreach ($l in $res.Lines) { $wd = $l.Words | Select-Object -First 1; $r = $wd.BoundingRect; [pscustomobject]@{ Y = $r.Y; H = $r.Height; X = $r.X; T = $l.Text } }
    foreach ($r in ($rows | Sort-Object { [math]::Round($_.Y / 14) }, X)) { if ($null -ne $prev -and ($r.Y - $prev.Y) -gt 2.6 * [math]::Max($r.H, $prev.H)) { '' }; $r.T; $prev = $r }
  }
  $file = Wait-Op ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
  if ($Path -match '\.pdf$') {
    $pdf = Wait-Op ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
    for ($i = 0; $i -lt [math]::Min($pdf.PageCount, $MaxPages); $i++) {
      $page = $pdf.GetPage($i); $s = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
      $o = New-Object Windows.Data.Pdf.PdfPageRenderOptions; $o.DestinationWidth = 2200
      $opA.Invoke($null, @($page.RenderToStreamAsync($s, $o))).Wait()
      Read-Stream $s; ''; $page.Dispose(); $s.Dispose()
    }
    if ($pdf.PageCount -gt $MaxPages) { "[Прочитаны первые $MaxPages страниц из $($pdf.PageCount)]" }
  } else {
    $s = Wait-Op ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    Read-Stream $s; $s.Dispose()
  }
} catch { $m = $_.Exception.ToString(); if ($m -match 'NOLANG') { exit 3 }; if ($m -match 'TOOBIG') { exit 4 }; [Console]::Error.WriteLine($m); exit 1 }
