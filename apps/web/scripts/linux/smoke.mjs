// node smoke.mjs <app>   Imports, edits and exports in the real app on Linux
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";

const app = process.argv[2];
const PORT = 4444;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
mkdirSync("smoke", { recursive: true });

execFileSync("ffmpeg", ["-loglevel", "error", "-y",
	"-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=2",
	"-f", "lavfi", "-i", "sine=frequency=440:duration=2",
	"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "smoke/clip.mp4"]);

const driver = spawn("WebKitWebDriver", [`--port=${PORT}`], {
	env: { ...process.env, TAURI_WEBVIEW_AUTOMATION: "true" },
	stdio: "inherit",
});
const call = async (method, path, body) => {
	const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
		method,
		body: body && JSON.stringify(body),
		signal: AbortSignal.timeout(180_000),
	});
	const { value } = await response.json();
	if (!response.ok) throw new Error(`${path}: ${JSON.stringify(value).slice(0, 500)}`);
	return value;
};
for (let i = 0; i < 40; i++) {
	try { await call("GET", "/status"); break; } catch { await sleep(250); }
}

const HELPERS = `
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await f(); if (v) return v; await sleep(100); } throw new Error("timeout: " + f); };
const buttons = () => [...document.querySelectorAll("button")];
const button = (text) => buttons().find((b) => b.textContent.trim() === text || b.getAttribute("aria-label") === text);
const press = (e) => { for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) e.dispatchEvent(new (t.startsWith("p") ? PointerEvent : MouseEvent)(t, { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })); };
`;
let failures = 0;
let session;
const run = async (name, code, ...args) => {
	const result = await call("POST", `/session/${session}/execute/async`, {
		script: `const done = arguments[arguments.length - 1]; const args = [...arguments];
			(async () => { ${HELPERS} ${code} })().then((value) => done({ value }), (error) => done({ error: String(error?.stack ?? error) }));`,
		args,
	});
	console.log(name, JSON.stringify(result));
	if (result.error) failures++;
	return result.value;
};
const shot = async (name) =>
	writeFileSync(`smoke/${name}.png`, Buffer.from(await call("GET", `/session/${session}/screenshot`), "base64"));

try {
	const created = await call("POST", "/session", {
		capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: app, args: [] } } },
	});
	session = created.sessionId;
	await call("POST", `/session/${session}/timeouts`, { script: 170_000 });
	await sleep(4000);
	await run("page", `return [location.href, isSecureContext, navigator.userAgent]`);
	await run("features", `
		const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
		const can = async (type, config) => { try { return (await globalThis[type].isConfigSupported(config)).supported; } catch (e) { return String(e); } };
		const video = { width: 1920, height: 1080, bitrate: 8e6, framerate: 30 };
		const sound = { sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 };
		return { webgl2: !!gl, gpu: !!navigator.gpu, tauri: !!window.__TAURI__,
			writable: "createWritable" in FileSystemFileHandle.prototype, mic: !!navigator.mediaDevices?.getUserMedia,
			h264out: await can("VideoEncoder", { codec: "avc1.640028", ...video }), vp9out: await can("VideoEncoder", { codec: "vp09.00.40.08", ...video }),
			h264in: await can("VideoDecoder", { codec: "avc1.640028" }), aacin: await can("AudioDecoder", { codec: "mp4a.40.2", ...sound }),
			aacout: await can("AudioEncoder", { codec: "mp4a.40.2", ...sound }), opusout: await can("AudioEncoder", { codec: "opus", ...sound }) };`);
	await shot("start");
	await run("new project", `
		(await until(() => button("Criar seu primeiro projeto") ?? button("Novo projeto"))).click();
		await until(() => document.querySelector("input[type=file]"));
		await sleep(1500);
		const dialog = document.querySelector("[role=dialog]");
		if (dialog) [...dialog.querySelectorAll("button")].find((b) => /Fechar/.test(b.textContent + b.ariaLabel))?.click();
		await until(() => document.querySelector('[aria-label="Linha do tempo"]'));
		return location.href;`);
	await run("import", `
		const bytes = Uint8Array.from(atob(args[0]), (c) => c.charCodeAt(0));
		const files = new DataTransfer();
		files.items.add(new File([bytes], "clip.mp4", { type: "video/mp4" }));
		const input = document.querySelector("input[type=file]");
		input.files = files.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		const card = await until(() => document.querySelector("[data-selectable-item]"), 40000);
		await sleep(1500);
		const add = [...card.closest(".group, div").querySelectorAll("button")].at(-1) ?? [...card.querySelectorAll("button")].at(-1);
		add.click();
		await until(() => /clip\\.mp4/.test(document.querySelector('[aria-label="Linha do tempo"]').textContent));
		return card.innerText;`, readFileSync("smoke/clip.mp4").toString("base64"));
	await sleep(3000);
	await shot("editor");
	await run("export", `
		press(button("Exportar"));
		const start = await until(() => { const all = buttons().filter((b) => b.textContent.trim() === "Exportar"); return all.length > 1 && all.at(-1); });
		start.click();
		return await until(() => [...document.querySelectorAll("[data-sonner-toast]")].map((e) => e.innerText).find((t) => /exportado/.test(t)) ?? (/Falha ao exportar/.test(document.body.innerText) && document.body.innerText.match(/Falha ao exportar[^]{0,300}/)[0]), 150000);`);
	await shot("exported");
} catch (error) {
	console.log("FAILED", error);
	failures++;
}
driver.kill();

const folder = `${homedir()}/Videos/Capicorte`;
const [video] = existsSync(folder) ? readdirSync(folder) : [];
if (video) {
	const probe = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,width,height,duration", "-of", "json", `${folder}/${video}`]).toString();
	const kinds = JSON.parse(probe).streams.map((stream) => stream.codec_name);
	console.log("video", video, probe);
	if (kinds.length !== 2) failures++;
} else {
	console.log("no exported video in", folder);
	failures++;
}
console.log("failures", failures);
process.exit(failures ? 1 : 0);
