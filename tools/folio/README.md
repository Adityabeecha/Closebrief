# Public page artwork

The deployed site reads the checked-in GLBs, WebPs and browser modules under `ui/web/vendor`. These tools are only for changing the art. Run from the repository root with Node 22+, Edge, and Playwright available through PLAYWRIGHT_MODULE or the local Node module path.

1. Install the build dependencies with `npm install --prefix tools/folio --ignore-scripts`.
2. Rebuild all four indexed, Draco-compressed models with `node tools/folio/build.mjs`. Mesh names identify materials and moving parts. The worker expects the positions and normals in these single-primitive meshes to be in model space.
3. Start the local app on port 8766 or set HOME_TEST_URL to the local homepage. Run `node tools/folio/posters.cjs` to render the same scenes and milestone frames to WebP.
4. Run `node tests/folio_browser.cjs` and the existing homepage and public browser suites. Check both themes and the 320px layout.

The renderer uses Three.js 0.160.1 and its JavaScript Draco decoder in a same-origin worker. GSAP 3.13.0 and ScrollTrigger 3.13.0 animate the homepage. Their distribution headers contain the license link. The generated table uses the December 2025 sample in `data/sample_fpa.csv` with May–December sparklines. The fold scene uses illustrative spreadsheet cells.
