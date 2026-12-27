// MeshPeek: przeglądarka plików STL, 3MF i SVG na Windows 11.
// Program podaje własnemu oknu stronę z folderu web i pliki z dysku.
// Serwer słucha tylko na 127.0.0.1, pod losowym adresem.
package main

import (
	"crypto/rand"
	"crypto/sha1"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

//go:embed web
var webFS embed.FS

const maxFiles = 5000
const siteURL = "https://forgedinlayers.beastland-prints.workers.dev/"

type place struct {
	Name string `json:"name"`
	Path string `json:"path"`
}
type file struct {
	Name string `json:"name"`
	Path string `json:"path"`
	Size int64  `json:"size"`
	Time int64  `json:"time"`
}

var (
	dataDir  string // ustawienia i miniatury
	openPath string // plik podany przy starcie („Otwórz za pomocą”)
	openDir  string
	live     atomic.Int32
	prefsMu  sync.Mutex
)

func supported(p string) bool {
	switch strings.ToLower(filepath.Ext(p)) {
	case ".stl", ".3mf", ".svg":
		return true
	}
	return false
}

func main() {
	base, err := os.UserCacheDir()
	if err != nil {
		base = os.TempDir()
	}
	dataDir = filepath.Join(base, "MeshPeek")
	if _, err := os.Stat(dataDir); err != nil { // ustawienia z czasów, gdy program nazywał się Zerknij
		os.Rename(filepath.Join(base, "Zerknij"), dataDir)
	}
	os.MkdirAll(filepath.Join(dataDir, "miniatury"), 0o755)
	go tidy()

	if len(os.Args) > 1 {
		if p, err := filepath.Abs(os.Args[1]); err == nil {
			if st, err := os.Stat(p); err == nil {
				if st.IsDir() {
					openDir = p
				} else if supported(p) {
					openPath, openDir = p, filepath.Dir(p)
				}
			}
		}
	}

	addr := "127.0.0.1:0"
	if a := os.Getenv("MESHPEEK_ADDR"); a != "" { // tylko do testów
		addr = a
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		fail("Nie udało się uruchomić programu: " + err.Error())
	}
	key := make([]byte, 16)
	rand.Read(key)
	token := hex.EncodeToString(key)
	if t := os.Getenv("MESHPEEK_TOKEN"); t != "" { // tylko do testów
		token = t
	}
	host := ln.Addr().String()
	srv := &http.Server{Handler: handler(host, token)}
	go srv.Serve(ln)
	show("http://" + host + "/" + token + "/")
}

func handler(host, token string) http.Handler {
	mux := http.NewServeMux()
	web, _ := fs.Sub(webFS, "web")
	static := http.FileServerFS(web)
	index, _ := fs.ReadFile(web, "index.html")
	page := strings.Replace(string(index), `<html lang="pl">`, `<html lang="pl" data-desktop>`, 1)

	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'")
		io.WriteString(w, page)
	})
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, ".js") { // rejestr Windows potrafi podać zły typ
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
		} else if strings.HasSuffix(r.URL.Path, ".css") {
			w.Header().Set("Content-Type", "text/css; charset=utf-8")
		} else if strings.HasSuffix(r.URL.Path, ".woff2") {
			w.Header().Set("Content-Type", "font/woff2")
		}
		static.ServeHTTP(w, r)
	})
	mux.HandleFunc("GET /api/init", apiInit)
	mux.HandleFunc("GET /api/list", apiList)
	mux.HandleFunc("GET /api/file", apiFile)
	mux.HandleFunc("GET /api/thumb", getThumb)
	mux.HandleFunc("PUT /api/thumb", putThumb)
	mux.HandleFunc("POST /api/prefs", apiPrefs)
	mux.HandleFunc("POST /api/do", apiDo)
	mux.HandleFunc("GET /api/live", apiLive)

	inner := http.StripPrefix("/"+token, mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || !strings.HasPrefix(r.URL.Path, "/"+token+"/") {
			http.Error(w, "nie tutaj", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cache-Control", "no-store")
		inner.ServeHTTP(w, r)
	})
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	json.NewEncoder(w).Encode(v)
}
func bad(w http.ResponseWriter, msg string) { http.Error(w, msg, http.StatusBadRequest) }

func prefsFile() string { return filepath.Join(dataDir, "ustawienia.json") }

func apiInit(w http.ResponseWriter, r *http.Request) {
	prefsMu.Lock()
	raw, err := os.ReadFile(prefsFile())
	prefsMu.Unlock()
	if err != nil || !json.Valid(raw) {
		raw = []byte("{}")
	}
	out := map[string]any{"prefs": json.RawMessage(raw), "places": places(), "drives": drives(), "open": openPath, "dir": openDir}
	if openPath == "" && openDir != "" {
		out["open"] = openDir
	}
	reply(w, out)
}

func apiPrefs(w http.ResponseWriter, r *http.Request) {
	b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil || !json.Valid(b) {
		bad(w, "Złe ustawienia.")
		return
	}
	prefsMu.Lock()
	defer prefsMu.Unlock()
	tmp := prefsFile() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		os.Rename(tmp, prefsFile())
	}
}

func apiList(w http.ResponseWriter, r *http.Request) {
	dir := strings.TrimSpace(r.URL.Query().Get("dir"))
	if len(dir) == 2 && dir[1] == ':' {
		dir += `\`
	}
	if !filepath.IsAbs(dir) {
		bad(w, "Podaj pełną ścieżkę folderu, na przykład C:\\Modele.")
		return
	}
	dir = filepath.Clean(dir)
	if st, err := os.Stat(dir); err == nil && !st.IsDir() {
		dir = filepath.Dir(dir)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, fs.ErrPermission) {
			bad(w, "Windows nie pozwala zajrzeć do tego folderu.")
		} else {
			bad(w, "Nie ma takiego folderu: "+dir)
		}
		return
	}
	folders, files, more := []place{}, []file{}, false
	add := func(d string, e fs.DirEntry) {
		if in, err := e.Info(); err == nil && in.Mode().IsRegular() {
			files = append(files, file{e.Name(), filepath.Join(d, e.Name()), in.Size(), in.ModTime().UnixMilli()})
		}
	}
	for _, e := range entries {
		p := filepath.Join(dir, e.Name())
		if hidden(e, p) {
			continue
		}
		if isDir(e, p) {
			folders = append(folders, place{e.Name(), p})
		} else if supported(e.Name()) {
			add(dir, e)
		}
	}
	if r.URL.Query().Get("sub") == "1" {
		until := time.Now().Add(15 * time.Second)
		queue := folders
		for len(queue) > 0 && !more {
			d := queue[0].Path
			queue = queue[1:]
			es, err := os.ReadDir(d)
			if err != nil {
				continue
			}
			for _, e := range es {
				p := filepath.Join(d, e.Name())
				if hidden(e, p) {
					continue
				}
				if e.IsDir() { // skrótów i dowiązań tu nie śledzimy, żeby się nie zapętlić
					queue = append(queue, place{e.Name(), p})
				} else if supported(e.Name()) {
					add(d, e)
				}
			}
			if len(files) >= maxFiles || time.Now().After(until) || r.Context().Err() != nil {
				more = len(queue) > 0
			}
		}
	}
	sort.Slice(folders, func(i, j int) bool { return strings.ToLower(folders[i].Name) < strings.ToLower(folders[j].Name) })
	parent := filepath.Dir(dir)
	if parent == dir {
		parent = ""
	}
	reply(w, map[string]any{"dir": dir, "parent": parent, "folders": folders, "files": files, "more": more})
}

func hidden(e fs.DirEntry, p string) bool {
	return strings.HasPrefix(e.Name(), ".") || strings.HasPrefix(e.Name(), "$") || hiddenAttr(e)
}

func isDir(e fs.DirEntry, p string) bool {
	if e.IsDir() {
		return true
	}
	if e.Type()&(fs.ModeSymlink|fs.ModeIrregular) != 0 {
		st, err := os.Stat(p)
		return err == nil && st.IsDir()
	}
	return false
}

// tylko pliki, które program i tak pokazuje
func wanted(w http.ResponseWriter, p string) (os.FileInfo, bool) {
	if !filepath.IsAbs(p) || !supported(p) {
		bad(w, "To nie jest plik STL, 3MF ani SVG.")
		return nil, false
	}
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		bad(w, "Tego pliku już nie ma.")
		return nil, false
	}
	return st, true
}

func apiFile(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if _, ok := wanted(w, p); !ok {
		return
	}
	f, err := os.Open(p)
	if err != nil {
		bad(w, "Nie da się otworzyć pliku.")
		return
	}
	defer f.Close()
	if strings.EqualFold(filepath.Ext(p), ".svg") {
		w.Header().Set("Content-Type", "image/svg+xml")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox")
	} else {
		w.Header().Set("Content-Type", "application/octet-stream")
	}
	http.ServeContent(w, r, "", time.Time{}, f)
}

func thumbName(p string, st os.FileInfo) string {
	h := sha1.Sum([]byte(fmt.Sprintf("1|%s|%d|%d", strings.ToLower(p), st.Size(), st.ModTime().UnixNano())))
	return filepath.Join(dataDir, "miniatury", hex.EncodeToString(h[:]))
}

func getThumb(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	st, ok := wanted(w, p)
	if !ok {
		return
	}
	n := thumbName(p, st)
	for _, t := range []string{"1", "0"} {
		if b, err := os.ReadFile(n + "-" + t); err == nil {
			w.Header().Set("X-Tint", t)
			w.Header().Set("Content-Type", http.DetectContentType(b))
			w.Write(b)
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func putThumb(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	st, ok := wanted(w, p)
	if !ok {
		return
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 8<<20))
	if err != nil || !strings.HasPrefix(http.DetectContentType(b), "image/") {
		bad(w, "To nie obrazek.")
		return
	}
	t := "0"
	if r.URL.Query().Get("tint") == "1" {
		t = "1"
	}
	os.WriteFile(thumbName(p, st)+"-"+t, b, 0o644)
}

func apiDo(w http.ResponseWriter, r *http.Request) {
	var q struct{ What, Path string }
	if json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&q) != nil {
		bad(w, "Złe polecenie.")
		return
	}
	if q.What == "site" { // stały adres, nic z zewnątrz
		q.Path = siteURL
	} else if _, ok := wanted(w, q.Path); !ok {
		return
	}
	if err := act(q.What, q.Path); err != nil {
		bad(w, err.Error())
	}
}

// okno trzyma to połączenie; gdy zniknie, a działamy w zwykłej przeglądarce, kończymy
func apiLive(w http.ResponseWriter, r *http.Request) {
	live.Add(1)
	defer live.Add(-1)
	w.Header().Set("Content-Type", "text/event-stream")
	io.WriteString(w, ": jestem\n\n")
	http.NewResponseController(w).Flush()
	<-r.Context().Done()
}
func waitUntilClosed() {
	for i := 0; i < 60 && live.Load() == 0; i++ {
		time.Sleep(time.Second)
	}
	for idle := 0; idle < 5; idle++ {
		if live.Load() > 0 {
			idle = -1
		}
		time.Sleep(time.Second)
	}
}

func tidy() { // miniatury nieużywane od pół roku
	dir := filepath.Join(dataDir, "miniatury")
	es, _ := os.ReadDir(dir)
	for _, e := range es {
		if in, err := e.Info(); err == nil && time.Since(in.ModTime()) > 180*24*time.Hour {
			os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}
