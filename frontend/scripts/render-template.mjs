import { createServer } from "vite";
import React from "react";
import { renderToString } from "react-dom/server";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
  const markup = renderToString(React.createElement(App, {
    loginUrl: "/accounts/login/",
    signupUrl: "/accounts/signup/",
  }));
  const destination = fileURLToPath(new URL("../../templates/clinic_markup.html", import.meta.url));
  await writeFile(destination, `${markup}\n`);

  const cssPath = fileURLToPath(new URL("../../static/clinic/clinic.css", import.meta.url));
  const jsPath = fileURLToPath(new URL("../../static/clinic/clinic.js", import.meta.url));
  const templatePath = fileURLToPath(new URL("../../templates/clinic.html", import.meta.url));
  const hashAsset = async (path) => createHash("sha256").update(await readFile(path)).digest("hex").slice(0, 12);
  let template = await readFile(templatePath, "utf8");
  const versionedTemplate = template
    .replace(/(clinic\.css' %}\?v=)[^"]+/, `$1${await hashAsset(cssPath)}`)
    .replace(/(clinic\.js' %}\?v=)[^"]+/, `$1${await hashAsset(jsPath)}`);
  if (versionedTemplate === template) {
    throw new Error("Unable to update clinic asset cache keys in templates/clinic.html.");
  }
  await writeFile(templatePath, versionedTemplate);
} finally {
  await vite.close();
}
