#!/bin/sh
# Wymaga Go 1.26+. Na Windows: ustaw zmienne w PowerShellu i uruchom samo "go build".
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o "${1:-MeshPeek.exe}" .
