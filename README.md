# BINDU · Drone Show

A full-screen drone light show website.
"My brain at 2am" code scene -> night skyline -> 4,700 drones take off, swarm,
form a rotating sphere, scatter, then fly into **BINDU's portrait + her name**, with fireworks and sound.
Move your mouse / finger over the portrait and the drones scatter and come back.

## Run it
- Quick look: open a terminal in `public/` and run `python -m http.server 8000`, then open http://localhost:8000
  (do not double-click index.html: browsers block loading the photo from file://)
- With Flask: `pip install -r requirements.txt && python app.py` -> http://localhost:5000

## Deploy
**Render (static, free):** push to GitHub -> Render -> New -> *Static Site* -> Publish directory `public` (no build command).
**Render (web service):** New -> *Web Service* -> Build `pip install -r requirements.txt` -> Start `gunicorn app:app` (or use `render.yaml`).
**PythonAnywhere:** upload the folder, create a Flask web app pointing to `app.py` (WSGI: `from app import app as application`).
**GitHub Pages / Netlify / Vercel:** serve the `public/` folder as-is.

## Customise (top of `public/app.js`, `CONFIG`)
| Setting | What it does |
|---|---|
| `name` | text made of drones under the portrait |
| `photo` / `mask` | picture and its cut-out (white = person, black = background) |
| `faceDrones` | number of drones in the portrait (4300 default; lower for slow phones) |
| `captionA` / `captionB` | the two captions from the video |
| `timeline` | seconds at which each stage starts |
| `music` | drop an `assets/music.mp3` and it plays instead of the built-in score |

Shortcuts: `F` full screen, `R` replay. Add `?t=12` to the URL to jump to second 12 of the show.

## Using a different photo
Replace `assets/bindu.jpg` (any portrait, ~900px wide) and `assets/bindu-mask.png`
(same size; white where the person is). If you only have the photo, make the mask with any
background remover (e.g. remove.bg) and save the result as a black/white PNG.
