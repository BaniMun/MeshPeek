package main

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/pkg/edge"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

var (
	user32  = windows.NewLazySystemDLL("user32")
	dwmapi  = windows.NewLazySystemDLL("dwmapi")
	metrics = user32.NewProc("GetSystemMetrics")
	dwmSet  = dwmapi.NewProc("DwmSetWindowAttribute")
)

func fail(msg string) {
	t, _ := windows.UTF16PtrFromString(msg)
	c, _ := windows.UTF16PtrFromString("MeshPeek")
	windows.MessageBox(0, t, c, windows.MB_OK|windows.MB_ICONERROR)
	os.Exit(1)
}

func show(url string) {
	if lf, err := os.Create(filepath.Join(dataDir, "dziennik.txt")); err == nil {
		log.SetOutput(lf)
	}
	backup := func(why string) {
		log.Print("okno WebView2 nie wstało: ", why)
		inBrowser(url)
		os.Exit(0)
	}
	if os.Getenv("MESHPEEK_TYLKO_SERWER") != "" { // tylko do testów
		select {}
	}
	webviewloader.Dir = dataDir
	edge.Fail = backup
	sw, _, _ := metrics.Call(0)
	sh, _, _ := metrics.Call(1)
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		DataPath:  filepath.Join(dataDir, "okno"),
		AutoFocus: true,
		WindowOptions: webview2.WindowOptions{
			Title: "MeshPeek", IconId: 1, Center: true,
			Width: uint(sw * 84 / 100), Height: uint(sh * 84 / 100),
		},
	})
	if w == nil {
		backup("brak środowiska WebView2")
	}
	if dark() {
		on := int32(1)
		dwmSet.Call(uintptr(w.Window()), 20, uintptr(unsafe.Pointer(&on)), 4)
	}
	w.Navigate(url)
	w.Run()
}

func dark() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("AppsUseLightTheme")
	return err == nil && v == 0
}

// plan B: ta sama aplikacja w oknie Edge albo w domyślnej przeglądarce
func inBrowser(url string) {
	for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles"} {
		p := filepath.Join(os.Getenv(v), `Microsoft\Edge\Application\msedge.exe`)
		if _, err := os.Stat(p); err == nil && exec.Command(p, "--app="+url).Start() == nil {
			waitUntilClosed()
			return
		}
	}
	if shell("open", url) != nil {
		fail("Nie udało się otworzyć okna programu. Zainstaluj „Microsoft Edge WebView2 Runtime” i spróbuj jeszcze raz.")
	}
	waitUntilClosed()
}

func shell(verb, target string) error {
	v, _ := windows.UTF16PtrFromString(verb)
	t, err := windows.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, v, t, nil, nil, windows.SW_SHOWNORMAL)
}

func act(what, path string) error {
	switch what {
	case "open":
		if err := shell("open", path); err == nil {
			return nil
		}
		fallthrough // brak przypisanego programu: niech Windows zapyta
	case "openwith":
		c := exec.Command("rundll32.exe")
		c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `rundll32.exe shell32.dll,OpenAs_RunDLL ` + path}
		return c.Start()
	case "site":
		return shell("open", path)
	case "reveal":
		c := exec.Command("explorer.exe")
		c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + path + `"`}
		return c.Start()
	}
	return errors.New("Nie znam takiego polecenia.")
}

func hiddenAttr(e fs.DirEntry) bool {
	in, err := e.Info()
	if err != nil {
		return true
	}
	a, ok := in.Sys().(*syscall.Win32FileAttributeData)
	return ok && a.FileAttributes&(windows.FILE_ATTRIBUTE_HIDDEN|windows.FILE_ATTRIBUTE_SYSTEM) != 0
}

func places() []place {
	out := []place{}
	for _, k := range []struct {
		n  string
		id *windows.KNOWNFOLDERID
	}{{"Pobrane", windows.FOLDERID_Downloads}, {"Pulpit", windows.FOLDERID_Desktop}, {"Dokumenty", windows.FOLDERID_Documents}} {
		if p, err := windows.KnownFolderPath(k.id, 0); err == nil {
			if _, err := os.Stat(p); err == nil {
				out = append(out, place{k.n, p})
			}
		}
	}
	return out
}

func drives() []place {
	out := []place{}
	mask, _ := windows.GetLogicalDrives()
	for i := 0; i < 26; i++ {
		if mask&(1<<i) == 0 {
			continue
		}
		root := string(rune('A'+i)) + `:\`
		r, _ := windows.UTF16PtrFromString(root)
		name := root[:2]
		switch windows.GetDriveType(r) {
		case windows.DRIVE_FIXED, windows.DRIVE_REMOVABLE:
			buf := make([]uint16, 261)
			if windows.GetVolumeInformation(r, &buf[0], 260, nil, nil, nil, nil, 0) != nil {
				continue // pusty czytnik kart
			}
			if l := strings.TrimSpace(windows.UTF16ToString(buf)); l != "" {
				name = l + " (" + root[:2] + ")"
			}
		case windows.DRIVE_REMOTE:
			name = "Sieciowy (" + root[:2] + ")"
		default:
			continue
		}
		out = append(out, place{name, root})
	}
	return out
}
