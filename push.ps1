# يرفع «شوف» للآيفون على مستودع عامّ مؤقّت (kiraq00009) ويشغّل البناء السحابيّ؛ بعد التنزيل ينحذف المستودع
Set-Location $PSScriptRoot
$gh = "C:\Program Files\GitHub CLI\gh.exe"
node build-web.js
if (-not (Test-Path .git)) { git init -q -b main }
git add -A
git -c user.name=kiraq00009 -c user.email=kiraq00009@users.noreply.github.com commit -qm "Shoof iOS build"
& $gh repo view kiraq00009/shoof-ios *> $null
if ($LASTEXITCODE -ne 0) { & $gh repo create kiraq00009/shoof-ios --public --source . --push } else { git push -q -u origin main }
Start-Sleep 12
& $gh run list -R kiraq00009/shoof-ios -L 2
