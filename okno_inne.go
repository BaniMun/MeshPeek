//go:build !windows

package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

// Wersja do testów poza Windows: sam serwer.
func fail(msg string)               { fmt.Fprintln(os.Stderr, msg); os.Exit(1) }
func show(url string)               { fmt.Println(url); select {} }
func act(what, path string) error   { return errors.New("Działa tylko w Windows.") }
func hiddenAttr(e fs.DirEntry) bool { return false }
func drives() []place               { return []place{{"Dysk (C:)", "/"}} }
func places() []place {
	h, _ := os.UserHomeDir()
	return []place{{"Pobrane", filepath.Join(h, "Pobrane")}}
}
