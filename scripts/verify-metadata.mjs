import { readFileSync, readSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

let packageJson;
let hacsJson;
const stdinMode = process.argv[2] === "--stdin";

if (stdinMode) {
  const maxBytes = 64 * 1024;
  const input = Buffer.alloc(maxBytes + 1);
  let length = 0;
  while (length < input.length) {
    const bytesRead = readSync(0, input, length, input.length - length, null);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  if (length > maxBytes) {
    console.error("Metadata input exceeds 65536 bytes.");
    process.exit(1);
  }
  let metadata;
  try {
    metadata = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        input.subarray(0, length),
      ),
    );
  } catch {
    console.error("Metadata input must be valid UTF-8 JSON.");
    process.exit(1);
  }
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    !metadata.package ||
    typeof metadata.package !== "object" ||
    Array.isArray(metadata.package) ||
    typeof metadata.package.main !== "string" ||
    !metadata.hacs ||
    typeof metadata.hacs !== "object" ||
    Array.isArray(metadata.hacs) ||
    typeof metadata.hacs.filename !== "string"
  ) {
    console.error(
      "Metadata input requires package.main and hacs.filename strings.",
    );
    process.exit(1);
  }
  packageJson = metadata.package;
  hacsJson = metadata.hacs;
} else {
  packageJson = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
  hacsJson = JSON.parse(readFileSync(resolve(root, "hacs.json"), "utf8"));
}

const expectedFile = "Home-Assistant-Mail-And-Packages-Custom-Card.js";
const expectedMain = `dist/${expectedFile}`;

if (hacsJson.filename !== expectedFile) {
  console.error(
    stdinMode
      ? `hacs.json filename must be ${expectedFile}`
      : `hacs.json filename must be ${expectedFile}, got ${hacsJson.filename}`,
  );
  process.exit(1);
}

if (packageJson.main !== expectedMain) {
  console.error(
    stdinMode
      ? `package.json main must be ${expectedMain}`
      : `package.json main must be ${expectedMain}, got ${packageJson.main}`,
  );
  process.exit(1);
}

if (
  !statSync(resolve(root, expectedMain), { throwIfNoEntry: false })?.isFile()
) {
  console.error(
    `Package entry point does not exist as a file: ${expectedMain}`,
  );
  process.exit(1);
}

console.log(
  "Metadata contract OK: package main and HACS filename are aligned.",
);
