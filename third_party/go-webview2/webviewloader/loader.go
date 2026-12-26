package webviewloader

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Zmienione względem oryginału: dołączona, podpisana przez Microsoft biblioteka
// WebView2Loader.dll jest zapisywana w Dir i ładowana po pełnej ścieżce.

// Dir to folder, do którego trafia WebView2Loader.dll.
var Dir string

var (
	once    sync.Once
	create  *windows.Proc
	loadErr error
)

func load() {
	path := filepath.Join(Dir, "WebView2Loader.dll")
	if old, err := os.ReadFile(path); err != nil || !bytes.Equal(old, WebView2Loader) {
		if loadErr = os.MkdirAll(Dir, 0o755); loadErr != nil {
			return
		}
		if loadErr = os.WriteFile(path, WebView2Loader, 0o644); loadErr != nil {
			return
		}
	}
	dll, err := windows.LoadDLL(path)
	if err != nil {
		loadErr = err
		return
	}
	create, loadErr = dll.FindProc("CreateCoreWebView2EnvironmentWithOptions")
}

func CreateCoreWebView2EnvironmentWithOptions(browserExecutableFolder, userDataFolder *uint16, environmentOptions uintptr, environmentCompletedHandle uintptr) (uintptr, error) {
	once.Do(load)
	if loadErr != nil {
		return 0, fmt.Errorf("WebView2Loader: %w", loadErr)
	}
	res, _, _ := create.Call(
		uintptr(unsafe.Pointer(browserExecutableFolder)),
		uintptr(unsafe.Pointer(userDataFolder)),
		environmentOptions,
		environmentCompletedHandle,
	)
	return res, nil
}
