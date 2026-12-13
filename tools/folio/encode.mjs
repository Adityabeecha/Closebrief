import sharp from "sharp";
const scenes =
  process.argv.length > 2
    ? process.argv.slice(2)
    : ["hero", "binder", "signin", "signup", "security", "terms", "privacy"];
for (const kind of scenes) {
  const dest = (["hero", "binder"].includes(kind) ? "" : "desk-") + kind + ".webp";
  const { size } = await sharp(".film/desks/" + kind + "-final.png")
    .resize(kind === "hero" ? 1000 : kind === "binder" ? 1080 : kind === "signin" ? 1120 : 880)
    .webp({ quality: 84, effort: 6 })
    .toFile("ui/web/vendor/" + dest);
  console.log(dest, size);
}
