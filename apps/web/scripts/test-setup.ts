import { mock } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Bun does not load the bundler build of the wasm package, so this does it
const folder = dirname(Bun.resolveSync("opencut-wasm", import.meta.dir));
const bindings = await import(join(folder, "opencut_wasm_bg.js"));
const { instance } = await WebAssembly.instantiate(
	readFileSync(join(folder, "opencut_wasm_bg.wasm")),
	{ "./opencut_wasm_bg.js": bindings },
);
bindings.__wbg_set_wasm(instance.exports);
(instance.exports.__wbindgen_start as () => void)();

mock.module("opencut-wasm", () => ({ ...bindings }));
