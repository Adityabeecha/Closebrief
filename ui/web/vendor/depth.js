(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const mobile = matchMedia("(max-width: 768px)");
  const saveData = navigator.connection?.saveData === true;
  const lens = document.querySelector(".lens");
  lens?.addEventListener("click", () => {
    const opened = lens.getAttribute("aria-expanded") !== "true";
    lens.setAttribute("aria-expanded", String(opened));
    document.getElementById("figures").hidden = !opened;
    lens.setAttribute(
      "aria-label",
      opened
        ? "Actual $2,049,154.94. Plan $2,146,154.78. Gap minus $96,999.84 or minus 4.5%. Close figures"
        : "Operating expenses, $97k below plan. Inspect exact figures"
    );
  });
  document.querySelector("#example")?.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && lens.getAttribute("aria-expanded") === "true") lens.click();
  });

  // Entrance effects play once. Keep offscreen scenes completely idle.
  const reveal = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("entered");
        reveal.unobserve(entry.target);
      }
    },
    { threshold: 0.18 }
  );
  document
    .querySelectorAll(".open-pack,.v4-tour-frame,#plans,.doc-body h2")
    .forEach((el) => reveal.observe(el));
  const pointer = matchMedia("(hover:hover) and (pointer:fine)");
  const stage = document.querySelector(".folio-stage,.doc-object");
  let aim = () => {};
  if (stage) {
    let frame = 0;
    const toggle = document.querySelector("#motion-toggle");
    const canMove = () => !reduced.matches && !saveData && !stage.classList.contains("paused");
    const clear = () => {
      cancelAnimationFrame(frame);
      aim(0, 0);
      for (const key of ["--rx", "--ry", "--drift-x", "--drift-y"]) stage.style.removeProperty(key);
    };
    const sync = () => {
      clear();
      if (toggle) toggle.hidden = reduced.matches || saveData || mobile.matches;
      stage.classList.toggle("rest", reduced.matches || saveData || mobile.matches);
    };
    toggle?.addEventListener("click", () => {
      const paused = stage.classList.toggle("paused");
      toggle.title = paused ? "Resume animation" : "Pause animation";
      toggle.setAttribute("aria-label", toggle.title);
      clear();
    });
    const surface = stage.closest(".scene,.doc-head");
    surface.addEventListener("pointermove", (e) => {
      if (!pointer.matches || !canMove() || mobile.matches || e.pointerType === "touch") return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const rect = stage.getBoundingClientRect();
        const axis = (n) => Math.max(-1, Math.min(1, n * 2 - 1));
        const x = axis((e.clientX - rect.left) / rect.width);
        const y = axis((e.clientY - rect.top) / rect.height);
        aim(x, y);
        stage.style.setProperty("--rx", -y * 5 + "deg");
        stage.style.setProperty("--ry", x * 5 + "deg");
        stage.style.setProperty("--drift-x", x * 14 + "px");
        stage.style.setProperty("--drift-y", y * 11 + "px");
      });
    });
    surface.addEventListener("pointerleave", clear);
    reduced.addEventListener("change", sync);
    mobile.addEventListener("change", sync);
    new IntersectionObserver(([entry]) => {
      stage.classList.toggle("offstage", !entry.isIntersecting);
      if (!entry.isIntersecting) clear();
    }).observe(stage);
    sync();
  }
  const pulse = document.querySelector(".pulse");
  if (pulse) {
    const run = () => {
      if (reduced.matches || stage.matches(".paused,.rest")) return;
      pulse.getAnimations().forEach((effect) => effect.cancel());
      pulse.animate(
        [
          { offsetDistance: "0%", opacity: 0 },
          { opacity: 1, offset: 0.15 },
          { opacity: 1, offset: 0.85 },
          { offsetDistance: "100%", opacity: 0 }
        ],
        { duration: 920, easing: "cubic-bezier(.25,.7,.35,1)" }
      );
    };
    new MutationObserver(run).observe(stage, { attributes: true, attributeFilter: ["data-step"] });
    lens.addEventListener("click", run);
  }
  const sections = document.getElementById("section-links");
  if (sections) {
    const updateIndicator = () => {
      const current = sections.querySelector("[aria-current]");
      if (!current) return;
      sections.style.setProperty("--offset", current.offsetTop + "px");
      sections.style.setProperty("--height", current.offsetHeight + "px");
    };
    new MutationObserver(updateIndicator).observe(sections, {
      attributes: true,
      subtree: true,
      attributeFilter: ["aria-current"]
    });
    new ResizeObserver(updateIndicator).observe(sections);
    updateIndicator();
  }

  // Defer the 3D libraries until the document has painted. There is no
  // permanent render loop. GSAP only asks for frames while a value changes.
  const allowed = () => !saveData && !mobile.matches && !reduced.matches && pointer.matches;
  if (
    !allowed() ||
    navigator.hardwareConcurrency < 4 ||
    navigator.deviceMemory < 4 ||
    /2g|3g/.test(navigator.connection?.effectiveType)
  )
    return;
  const load = new IntersectionObserver(
    (entries) => {
      for (const entry of entries)
        if (entry.intersectionRatio >= 0.24 && allowed()) {
          load.unobserve(entry.target);
          animate(entry.target).catch((e) => console.warn("Using the static folio.", e.message));
        }
    },
    { threshold: 0.24 }
  );
  function start() {
    document.querySelectorAll(".model[data-model]").forEach((el) => load.observe(el));
  }
  window.addEventListener(
    "load",
    () =>
      setTimeout(() => {
        if ("requestIdleCallback" in window) requestIdleCallback(start, { timeout: 1800 });
        else start();
      }, 650),
    { once: true }
  );

  // These vendored UMD builds expect the classic script global.
  const libraries = new Map();
  function library(name) {
    if (!libraries.has(name))
      libraries.set(
        name,
        new Promise((resolve, reject) => {
          const el = document.createElement("script");
          el.src = "/vendor/" + name + ".min.js";
          el.onload = resolve;
          el.onerror = () => reject(new Error("Could not load " + name));
          document.head.append(el);
        })
      );
    return libraries.get(name);
  }
  async function animate(model) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      powerPreference: "low-power",
      failIfMajorPerformanceCaveat: true
    });
    if (!context) return;
    const [{ createFolio }] = await Promise.all([import("./folio.js?v=11"), library("gsap")]);
    const folio = await createFolio(model, context);
    const binder = model.dataset.model === "binder";
    const state = { x: 0, y: 0, reveal: binder ? 0 : 1, shine: -0.3 };
    let visible = false,
      frame = 0;
    const active = () =>
      visible && allowed() && !document.hidden && (binder || !stage.classList.contains("paused"));
    const render = () => {
      if (frame || !active()) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (active()) folio.draw(state);
      });
    };
    const sync = () => {
      if (!allowed()) {
        model.classList.remove("rendered");
        return;
      }
      if (active()) {
        folio.size();
        folio.draw(state);
        model.classList.add("rendered");
      }
    };
    if (binder) {
      await library("ScrollTrigger");
      gsap.registerPlugin(ScrollTrigger);
      gsap.to(state, {
        reveal: 1,
        shine: 1.8,
        ease: "none",
        onUpdate: render,
        scrollTrigger: { trigger: model.parentElement, start: "top 95%", end: "center 55%", scrub: 0.8 }
      });
    } else {
      const xTo = gsap.quickTo(state, "x", { duration: 0.56, ease: "power2.out", onUpdate: render });
      const yTo = gsap.quickTo(state, "y", { duration: 0.56, ease: "power2.out", onUpdate: render });
      aim = (x, y) => {
        xTo(x);
        yTo(y);
      };
      const polish = () =>
        gsap.fromTo(
          state,
          { shine: -0.3 },
          { shine: 1.7, duration: 1.55, ease: "power1.inOut", overwrite: "auto", onUpdate: render }
        );
      polish();
      lens?.addEventListener("click", polish);
      new MutationObserver(polish).observe(stage, { attributes: true, attributeFilter: ["data-step"] });
      document.getElementById("motion-toggle")?.addEventListener("click", sync);
      if (sections) {
        await library("ScrollTrigger");
        gsap.registerPlugin(ScrollTrigger);
        gsap.to(state, {
          reveal: 0.24,
          onUpdate: render,
          ease: "none",
          scrollTrigger: {
            trigger: stage.closest(".doc-head"),
            start: "top 15%",
            end: "bottom 5%",
            scrub: 0.8
          }
        });
      }
    }
    new ResizeObserver(sync).observe(model);
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(model);
    for (const query of [reduced, mobile, pointer]) query.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
  }
})();
