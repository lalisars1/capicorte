// Collects the licenses of the web and Rust packages used by the app.
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const web = path.dirname(__dirname);
const [, , out, target = "x86_64-pc-windows-msvc"] = process.argv;
const text = (dir) => {
	let names = [];
	try { names = fs.readdirSync(dir).filter((n) => /^(licen[sc]e|copying|notice)/i.test(n) && fs.statSync(path.join(dir, n)).isFile()); } catch {}
	return names.map((n) => fs.readFileSync(path.join(dir, n), "utf8").replaceAll("\r\n", "\n").trim()).join("\n\n");
};
const packages = new Map();
const missing = [];
const locate = (name, from) => {
	for (let dir = from; ; dir = path.dirname(dir)) {
		const p = path.join(dir, "node_modules", name);
		if (fs.existsSync(path.join(p, "package.json"))) return fs.realpathSync(p);
		if (path.dirname(dir) === dir) return null;
	}
};
const visit = (name, from, optional) => {
	const dir = locate(name, from);
	if (!dir) return void (optional || missing.push(name));
	const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
	const key = `${pkg.name} ${pkg.version}`;
	if (packages.has(key)) return;
	const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
	packages.set(key, { license: typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? pkg.licenses?.map((l) => l.type).join(" OR ") ?? "?"), url: repo ?? pkg.homepage ?? "", text: text(dir) });
	for (const d of Object.keys(pkg.dependencies ?? {})) visit(d, dir, false);
	for (const d of Object.keys(pkg.optionalDependencies ?? {})) visit(d, dir, true);
};
const root = JSON.parse(fs.readFileSync(web + "/package.json", "utf8"));
for (const d of Object.keys(root.dependencies)) visit(d, web, false);
const npm = packages.size;
const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--offline", "--filter-platform", target, "--manifest-path", web + "/src-tauri/Cargo.toml"], { maxBuffer: 1 << 28, encoding: "utf8" }));
for (const p of meta.packages) if (p.source) packages.set(`${p.name} ${p.version} (Rust)`, { license: p.license ?? "?", url: p.repository ?? "", text: text(path.dirname(p.manifest_path)) });
const copied = path.join(web, "src/transitions/gl-transitions");
packages.set("gl-transitions", { license: "MIT", url: "https://github.com/gl-transitions/gl-transitions", text: text(copied) });
const rnnoise = path.join(web, "src/media/clip-sound/rnnoise");
packages.set("RNNoise", { license: "BSD-3-Clause", url: "https://github.com/xiph/rnnoise", text: text(rnnoise) });
const byText = new Map();
let body = "LICENÇAS DE TERCEIROS\n\nComponentes de código aberto usados pelo Capicorte.\n\n";
for (const [name, p] of [...packages].sort((a, b) => a[0].localeCompare(b[0]))) {
	body += `- ${name} | ${p.license} | ${p.url}\n`;
	if (p.text) byText.set(p.text, [...(byText.get(p.text) ?? []), name]);
}
for (const [t, names] of byText) body += `\n${"=".repeat(78)}\n${names.join(", ")}\n${"=".repeat(78)}\n${t}\n`;
fs.writeFileSync(out, "\ufeff" + body.replaceAll("\n", "\r\n"));
console.log("npm", npm, "rust", packages.size - npm, "not found:", missing);
const count = {};
for (const p of packages.values()) count[p.license] = (count[p.license] ?? 0) + 1;
console.log(count);
console.log("copyleft/unknown:", [...packages].filter(([, p]) => /GPL|MPL|\?|UNLICENSED|SEE/i.test(p.license)).map(([n, p]) => `${n}: ${p.license}`));
