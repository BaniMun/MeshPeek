<img src="obrazki/logo.svg" alt="" width="96">

# MeshPeek

Podgląd plików do druku 3D: **STL, 3MF i SVG**. Widzisz, co jest w pliku, bez otwierania slicera.
Narzędzie od [Forged In Layers](https://forgedinlayers.beastland-prints.workers.dev/).

- **Windows 11:** pobierz `MeshPeek.exe` z [Releases](https://github.com/BaniMun/MeshPeek/releases/latest). Jeden plik, bez instalacji.
- **iPhone, iPad i reszta:** otwórz [banimun.github.io/MeshPeek](https://banimun.github.io/MeshPeek/). Pliki zostają w pamięci przeglądarki i nigdzie nie są wysyłane.

![MeshPeek na Windows](obrazki/windows.png)

## Co potrafi

- Miniatury całego folderu, także z podfolderami. Szukanie, filtry i przypinanie folderów.
- Obracany model na stole z siatką co 10 mm (przy bardzo małych i bardzo dużych modelach siatka zmienia skalę).
- Wymiary, objętość, liczba trójkątów i przybliżona waga z PLA.
- 3MF z Bambu Studio, OrcaSlicera, Creality Print i PrusaSlicera: kolory filamentów, malowanie, lista obiektów. Po pocięciu także czas druku i zużycie filamentu.
- SVG: rozmiar w milimetrach i ostrzeżenie, gdy napisy nie są zamienione na krzywe.
- Na telefonie i tablecie można wrzucić od razu cały ZIP z modelami.

Ciemny i jasny wygląd. Klawisze: strzałki przełączają pliki, spacja powiększa podgląd, Esc wraca.

<img src="obrazki/telefon.png" alt="MeshPeek na telefonie" width="520">

## Warto wiedzieć

- Program nie ma płatnego podpisu, więc Windows może ostrzec przy pierwszym uruchomieniu: „Więcej informacji”, potem „Uruchom mimo to”.
- Na iPhonie i iPadzie dodaj stronę do ekranu początkowego (Udostępnij, potem „Do ekranu początkowego”), bo Safari kasuje dane stron dawno nieodwiedzanych. Oryginały i tak trzymaj u siebie.
- Nie pokazuje tekstur w 3MF ani kratownic z belek (beam lattice). Drobne malowanie jest uproszczone do jednego koloru na trójkąt.
- Ustawienia i miniatury programu leżą w `%LOCALAPPDATA%\MeshPeek`. Można je skasować.

## Budowanie

```
go build -trimpath -ldflags "-s -w -H windowsgui" -o MeshPeek.exe .
node --test tests/silnik.test.mjs
```

Potrzebne jest Go 1.26 lub nowsze. Poza Windows użyj `./zbuduj.sh`.
Każdy tag `v…` sam buduje program i dokłada go do Releases, a zmiana w `web/` odświeża stronę.

- `web/` to cała aplikacja: `engine.js` czyta pliki i rysuje miniatury, `viewer.js` pokazuje model, `app.js` to lista i przyciski.
- `main.go` i `okno_windows.go` to okno programu i dostęp do dysku.
- `third_party/` to [go-webview2](https://github.com/jchv/go-webview2) (MIT, z poprawkami ładowania i obsługi błędów) oraz [golang.org/x/sys](https://github.com/golang/sys) (BSD). W `web/vendor/` są [three.js](https://threejs.org) (MIT) i krój [Inter](https://rsms.me/inter/) (OFL).

## In English

MeshPeek previews STL, 3MF and SVG files: a single-file Windows 11 app and a web page for phones and tablets that keeps your files in the browser. The interface is in Polish.
