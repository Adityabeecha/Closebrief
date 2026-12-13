// Rebuild the static first frames and projected artwork from the mesh sources.
const { execFileSync } = require("node:child_process");
const python = process.env.PYTHON || "python";
const allScenes = ["hero", "binder", "security", "privacy", "terms", "signin", "signup"];
const requested = process.argv.slice(2);
for (const name of requested) {
  if (!allScenes.includes(name)) throw new Error("Unknown folio " + name);
}
for (const name of requested.length ? requested : allScenes) {
  const settings = name === "binder" ? ["1440", "192"] : ["1280", "160"];
  execFileSync(python, ["tools/folio/render.py", ...settings, name], { stdio: "inherit" });
}
import("./encode.mjs").catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
