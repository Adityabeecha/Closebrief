# Closebrief public artwork

The site serves the checked-in WebPs, GLBs and scripts from `ui/web/vendor`. The build tools and ray tracer run offline. They are independent of the application and its deployment.

## Rebuilding

Use Node 22.12 or newer and a separate Python environment with Mitsuba 3.9.1. Run the following commands from the repository root. Set `PYTHON` to the environment's Python executable if needed.

```sh
npm --prefix tools/folio install --ignore-scripts
python -m pip install mitsuba==3.9.1
node tools/folio/build.mjs
node tools/folio/posters.cjs
```

The first script constructs all seven scenes with Three.js. It writes intermediate OBJ files and print textures to `.film/desks/` and five Draco-compressed models to `ui/web/vendor/`. For a single render, use `node tools/folio/posters.cjs binder` after the build. The sign-in and create-account screens use the two stills with a CSS page turn, so opening the workspace never initializes the WebGL viewer.

## Keeping the preview and 3D view aligned

The browser projects a matching ray-traced WebP onto each mesh in its original world space. Keep the camera bounds in `render.py` and `ui/web/vendor/folio.js` together. A changed hinge position in the model must also change in the browser. The first frame of the homepage is inlined by `app/routers/ui.py`. For immutable asset URLs, update the revision on changed scripts and models when publishing new artwork.

The shared decoder expects indexed triangles with positions and normals grouped by moving part and material. Its worker runs only on eligible desktop browsers. GSAP and ScrollTrigger animate the hinged report and lighting as the page scrolls. Small screens, reduced motion and unsupported renderers keep the stills and HTML controls.

## Browser checks

Point `HOME_TEST_URL` at the local homepage, set `PLAYWRIGHT_MODULE` if necessary and run `node tests/folio_browser.cjs`. The test covers the original logo, header link, card stacking, exact figures, animation pause control, video chapter playback and policy headings. Also run `tests/home_browser.cjs` and `tests/public_site_browser.cjs` against the same server.

The Three.js and Draco license files are in `ui/web/vendor/`. The GSAP and ScrollTrigger 3.13.0 distribution headers include the license link.
