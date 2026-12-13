(() => {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const fine = matchMedia("(hover: hover) and (pointer: fine)");
  for (const scene of document.querySelectorAll(".scene,.doc-head,#login-gate .lg-left")) {
    let frame;
    function reset() {
      cancelAnimationFrame(frame);
      scene.style.removeProperty("--pitch");
      scene.style.removeProperty("--yaw");
    }
    scene.addEventListener("pointerleave", reset);
    reduced.addEventListener("change", reset);
    scene.addEventListener("pointermove", event => {
      if (reduced.matches || !fine.matches) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = scene.getBoundingClientRect();
        const span = scene.matches(".doc-head") ? 24 : 3;
        scene.style.setProperty("--yaw", ((event.clientX-box.left)/box.width-.5)*span+"deg");
        scene.style.setProperty("--pitch", (.5-(event.clientY-box.top)/box.height)*span+"deg");
      });
    });
  }
  if (!("IntersectionObserver" in window)) return;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      if (!reduced.matches) entry.target.animate([
        {transform:"perspective(1200px) translateY(18px) rotateX(7deg)",opacity:.5},
        {transform:"none",opacity:1}
      ], {duration:520,easing:"cubic-bezier(.2,.8,.25,1)"});
    }
  });
  document.querySelectorAll(".v4-report-sec,.v4-tour-sec,.v4-pricing,.v4-faq").forEach(el=>observer.observe(el));
})();
