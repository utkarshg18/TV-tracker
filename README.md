# TV Tracker — Setup Guide

## 1. Get a TMDB API Key (free, 2 minutes)

1. Go to [https://www.themoviedb.org](https://www.themoviedb.org) → create a free account
2. Click your avatar → **Settings** → **API** (left sidebar)
3. Click **Create** → choose **Developer** → fill in the form (app name: "TV Tracker", personal use)
4. Copy the **API Key** (32 hex chars, e.g. `a1b2c3d4e5f6…`) — the longer **API Read Access Token** (starts with `eyJ`) works too
5. Open TV Tracker → **Settings** → paste it in → **Save Key**

---

## 2. Run the App Locally (Quickest)

Because the app uses ES modules, you can't just open `index.html` with `file://` in most browsers.
Use a simple local server instead:

**Option A – Python (no install needed on most systems):**
```
cd path/to/App_for_TV_Time
python -m http.server 8080
```
Open: http://localhost:8080

**Option B – Node.js `serve`:**
```
npx serve .
```

**Option C – VS Code**: Install the "Live Server" extension → right-click `index.html` → Open with Live Server.

---

## 3. Host for Free on GitHub Pages

1. Create a new **public** GitHub repo (e.g. `tv-tracker`)
2. Push all files to the `main` branch
3. Go to repo **Settings** → **Pages** → Source: **Deploy from branch** → `main` / `/ (root)`
4. Your app URL will be: `https://<yourname>.github.io/tv-tracker/`
5. After first visit, it works **offline** thanks to the service worker.

---

## 4. Install on Your Phone ("Add to Home Screen")

### iPhone / Safari:
1. Open the GitHub Pages URL (or local server URL) in **Safari**
2. Tap the **Share** button (box with arrow) → **Add to Home Screen**
3. Tap **Add** — the icon appears on your home screen

### Android / Chrome:
1. Open the URL in Chrome
2. Tap the **⋮ menu** → **Install app** (or **Add to Home Screen**)
3. Tap **Install**

The app then runs in full-screen standalone mode, like a native app.

---

## 5. Import TV Time Data

1. If you exported from TV Time, extract the ZIP — you'll have `tracking.csv` and/or `movies.csv`
2. In TV Tracker → **Settings** → **TV Time Import**
3. Select your CSV files → **Start Import**
4. The importer will match each show/movie against TMDB (rate-limited to avoid hitting API limits)
5. Items that couldn't be matched automatically appear in a **review list** — search and pick the right result manually
6. Original watch dates are preserved where present in the CSV

**Expected TV Time CSV columns:**
| File | Key columns |
|------|------------|
| `tracking.csv` | `Show Name`, `Season Number`, `Episode Number`, `Watched Date` (and optionally `tvdb_id`) |
| `movies.csv` | `Movie Name`, `Watched Date` (and optionally `year`) |

If your columns differ, let me know the exact header names and I'll adjust the parser.

---

## 6. Data & Privacy

- **All data lives in your browser's IndexedDB** — nothing leaves your device except TMDB API calls.
- Posters are loaded from TMDB's CDN (`image.tmdb.org`) — only the path is stored, not the image data.
- Export your data regularly: **Settings → Export JSON** (the app warns you after 30 days without a backup).

---

## 7. File Structure

```
index.html          ← Entry point (PWA shell)
manifest.json       ← PWA manifest
sw.js               ← Service worker (offline caching)
css/app.css         ← All styles (dark theme)
js/
  app.js            ← Router + toast
  db.js             ← IndexedDB wrapper
  tmdb.js           ← TMDB API client
  ui/
    search.js       ← Search view
    show.js         ← Show detail + episodes
    movie.js        ← Movie detail
    lists.js        ← Watching/Watchlist/Finished/Movies
    upcoming.js     ← Upcoming episodes
    stats.js        ← Watch statistics
    settings.js     ← Settings, export, import
    tvtime.js       ← TV Time CSV importer
icons/
  icon-192.png
  icon-512.png
```

