import { afterEach, expect, it } from "vitest";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

const roots = [];
afterEach(() =>
  roots
    .splice(0)
    .forEach((root) => rmSync(root, { recursive: true, force: true })),
);

function verify({
  main = "dist/Home-Assistant-Mail-And-Packages-Custom-Card.js",
  filename = "Home-Assistant-Mail-And-Packages-Custom-Card.js",
  bundle = true,
  input,
} = {}) {
  const root = mkdtempSync(resolve(tmpdir(), "card-metadata-"));
  roots.push(root);
  mkdirSync(resolve(root, "scripts"));
  mkdirSync(resolve(root, "dist"));
  copyFileSync(
    "scripts/verify-metadata.mjs",
    resolve(root, "scripts/verify-metadata.mjs"),
  );
  writeFileSync(resolve(root, "package.json"), JSON.stringify({ main }));
  writeFileSync(resolve(root, "hacs.json"), JSON.stringify({ filename }));
  if (bundle)
    writeFileSync(
      resolve(root, "dist/Home-Assistant-Mail-And-Packages-Custom-Card.js"),
      "// fixture",
    );
  return spawnSync(
    process.execPath,
    [
      resolve(root, "scripts/verify-metadata.mjs"),
      ...(input === undefined ? [] : ["--stdin"]),
    ],
    { encoding: "utf8", input },
  );
}

it("accepts the complete distribution entry point when its file exists", () => {
  expect(verify().status).toBe(0);
});
it("rejects a matching basename in the wrong directory", () => {
  expect(
    verify({ main: "missing/Home-Assistant-Mail-And-Packages-Custom-Card.js" })
      .status,
  ).toBe(1);
});
it("preserves default mismatch diagnostics with supplied values", () => {
  const main = "invalid-main";
  const filename = "invalid-filename";
  expect(verify({ main }).stderr).toBe(
    `package.json main must be dist/Home-Assistant-Mail-And-Packages-Custom-Card.js, got ${main}\n`,
  );
  expect(verify({ filename }).stderr).toBe(
    `hacs.json filename must be Home-Assistant-Mail-And-Packages-Custom-Card.js, got ${filename}\n`,
  );
});
it("rejects an absent distribution file", () => {
  const result = verify({ bundle: false });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("does not exist as a file");
});

const syntheticMetadata = {
  package: { main: "dist/Home-Assistant-Mail-And-Packages-Custom-Card.js" },
  hacs: { filename: "Home-Assistant-Mail-And-Packages-Custom-Card.js" },
};

it("accepts synthetic stdin metadata instead of the on-disk values", () => {
  const result = verify({
    main: "invalid",
    input: JSON.stringify(syntheticMetadata),
  });
  expect(result.status).toBe(0);
});

it("applies the same metadata contract to stdin", () => {
  const marker = "synthetic-marker";
  for (const metadata of [
    { ...syntheticMetadata, package: { main: marker } },
    { ...syntheticMetadata, hacs: { filename: marker } },
  ]) {
    const result = verify({ input: JSON.stringify(metadata) });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must be");
    expect(result.stderr).not.toContain(marker);
    expect(result.stdout).not.toContain(marker);
  }
});

it("still requires the fixed distribution file with stdin metadata", () => {
  const result = verify({
    bundle: false,
    input: JSON.stringify(syntheticMetadata),
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("does not exist as a file");
});

it("rejects invalid UTF-8, JSON, and metadata shapes", () => {
  for (const input of [
    Buffer.from([0xff]),
    "{",
    "null",
    "[]",
    JSON.stringify({ package: {}, hacs: {} }),
    JSON.stringify({ ...syntheticMetadata, package: [] }),
  ]) {
    expect(verify({ input }).status).toBe(1);
  }
});

it("enforces the stdin byte limit", () => {
  const input = JSON.stringify(syntheticMetadata);
  expect(verify({ input: input.padEnd(65536) }).status).toBe(0);
  const result = verify({ input: input.padEnd(65537) });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("exceeds 65536 bytes");
});
