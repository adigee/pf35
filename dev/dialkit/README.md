# DialKit live controls (dev-only)

[DialKit](https://dialkit.dev) puts live sliders beside a page so values can be tuned by eye,
then **Save changes** writes the tuned values back into the control declaration.

The site is plain static HTML/JS with no build, so this uses DialKit's vanilla adapter served
through a dev-only Vite server (needed for Save). None of it ships:

- everything lives under `dev/`, which `.vercelignore` excludes from deploys;
- production HTML references nothing here — `dev/vite.config.js` injects each page's tuner
  module at request time, on the dev server only;
- `vite`/`dialkit` are dependencies of `dev/package.json`, not the root, so Vercel's framework
  detection never sees Vite.

## Run

```bash
npm --prefix dev install
```

```bash
npm --prefix dev run dev
```

Open http://127.0.0.1:5173/404.html (the panel sits bottom-right).

## Tuners

| Page | Module | Controls |
| --- | --- | --- |
| `404.html` | `404.dials.js` | copy width (ch), shell padding, eyebrow gap, headline gap (rem), replay highlight |

Save updates the defaults in the tuner module. To ship a value, copy it into the page's own CSS
(using the matching `--sp-*` token where one exists). To add a page, write a `<page>.dials.js`
module and map it in `TUNERS` in `dev/vite.config.js`.
