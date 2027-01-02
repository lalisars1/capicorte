import { SYSTEM_FONTS } from "@/fonts/system-fonts";

export interface InstalledFont {
	name: string;
	/** False for fonts of symbols, which cannot show their own name. */
	hasLetters: boolean;
	/** A style listed as a font of its own, such as "Arial Black". */
	isVariant: boolean;
}

const BASIC_FONTS: InstalledFont[] = [...SYSTEM_FONTS].map((name) => ({
	name,
	hasLetters: true,
	isVariant: false,
}));

const drawable = new Map<string, boolean>();

/** The browser does not know every variant, and would draw another font. */
function canDraw({ name, isVariant }: InstalledFont): boolean {
	if (!isVariant) return true;
	const known = drawable.get(name);
	if (known !== undefined) return known;
	const context = new OffscreenCanvas(1, 1).getContext("2d");
	if (!context) return true;
	const measure = (family: string) => {
		context.font = `40px ${family}`;
		return context.measureText("mmWWii 0123 ~aAbB").width;
	};
	const canDrawIt = ["serif", "sans-serif", "monospace"].some(
		(other) => measure(`"${name}", ${other}`) !== measure(other),
	);
	drawable.set(name, canDrawIt);
	return canDrawIt;
}

let installed: InstalledFont[] = BASIC_FONTS;
let byName = new Map<string, InstalledFont>();
let reading: Promise<InstalledFont[]> | null = null;

function setInstalled(fonts: InstalledFont[]) {
	installed = fonts;
	byName = new Map(fonts.map((font) => [font.name.toLowerCase(), font]));
}
setInstalled(BASIC_FONTS);

/** What the last reading found; a few basic ones until then. */
export function getInstalledFonts(): InstalledFont[] {
	return installed;
}

/** Reads them again, as fonts can be installed while the app is open. */
export function readInstalledFonts(): Promise<InstalledFont[]> {
	const core = window.__TAURI__?.core;
	if (!core) return Promise.resolve(installed);
	reading ??= core
		.invoke<InstalledFont[]>("installed_fonts")
		.then((fonts) => {
			if (fonts.length > 0) setInstalled(fonts.filter(canDraw));
		})
		.catch((error) => console.warn("Could not read the fonts:", error))
		.then(() => {
			reading = null;
			return installed;
		});
	return reading;
}

export function findInstalledFont({
	family,
}: {
	family: string;
}): InstalledFont | undefined {
	return byName.get(family.toLowerCase());
}

/** Needs no download: on the computer, or a name every system understands. */
export function isLocalFont({ family }: { family: string }): boolean {
	return SYSTEM_FONTS.has(family) || findInstalledFont({ family }) !== undefined;
}
