$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path "$PSScriptRoot\dist" | Out-Null
docker build --output "type=local,dest=$PSScriptRoot\dist" "$PSScriptRoot"
Write-Host "Built: $PSScriptRoot\dist\ps5savecloud-agent.elf"
