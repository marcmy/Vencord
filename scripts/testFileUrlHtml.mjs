/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { build } from "esbuild";

import { fileUrlPlugin } from "./build/common.mjs";

// Exercise the actual esbuild importer, not a duplicate implementation. The
// generated module exports only a string. None of the HTML is executed.
async function importAsset(path, query = "") {
    const { outputFiles } = await build({
        stdin: {
            contents: `export { default } from ${JSON.stringify(`file://${basename(path)}${query}`)};`,
            resolveDir: dirname(resolve(path)),
            loader: "js"
        },
        bundle: true,
        format: "esm",
        write: false,
        plugins: [fileUrlPlugin]
    });
    const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString("base64")}`;
    return (await import(moduleUrl)).default;
}

// These are the repository's two real static HTML assets and their actual
// historical imports. Retain placeholders, inline styles, scripts, and all
// whitespace exactly; callers may substitute fields after loading.
for (const path of ["src/main/about.html", "browser/monacoWin.html"]) {
    const source = await readFile(path, "utf8");
    assert.equal(await importAsset(path, "?minify"), source, path);
    assert.deepEqual(
        Buffer.from(await importAsset(path, "?minify&base64"), "base64"),
        await readFile(path),
        path
    );
}

const synthetic = await mkdtemp(join(tmpdir(), "vencord-html-import-"));
try {
    const path = join(synthetic, "fixture.html");
    const markup = [
        "<!doctype html>",
        "<!-- comment must remain -->",
        "<p title=\"&lt;% sample %&gt;\">héllo {{VERSION}}</p>",
        "<script>const sample = \"two  spaces\";</script>",
        "<style>p::before { content: 'two  spaces'; }</style>",
        ""
    ].join("\n");
    await writeFile(path, markup);
    assert.equal(await importAsset(path, "?minify"), markup);
    assert.equal(await importAsset(path, "?minify&base64"), Buffer.from(markup).toString("base64"));
    assert.equal(await importAsset(path, "?trim=false"), markup);
    assert.equal(await importAsset(path), markup.trimEnd());

    // Other supported transformations remain in service.
    const svg = join(synthetic, "fixture.svg");
    await writeFile(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><!-- fixture --><rect width="10" height="10"/></svg>\n');
    const optimized = await importAsset(svg, "?minify");
    assert.ok(optimized.startsWith("<svg"));
    assert.ok(!optimized.includes("<!-- fixture -->"));
    const encodedSvg = await importAsset(svg, "?minify&base64");
    assert.ok(encodedSvg.startsWith("data:image/svg+xml;base64,"));
    assert.equal(Buffer.from(encodedSvg.split(",")[1], "base64").toString("utf8"), optimized);

    const js = join(synthetic, "fixture.js");
    const jsSource = "// fixture comment\nexport default function () { return 42; }\n";
    await writeFile(js, jsSource);
    const optimizedJs = await importAsset(js, "?minify");
    assert.ok(!optimizedJs.includes("fixture comment"));
    assert.ok(optimizedJs.length < jsSource.length);
    assert.equal(await importAsset(js, "?minify&base64"), Buffer.from(optimizedJs).toString("base64"));
} finally {
    await rm(synthetic, { recursive: true, force: true });
}
console.log("Static HTML byte preservation, base64, trim, SVG and JavaScript imports verified.");
