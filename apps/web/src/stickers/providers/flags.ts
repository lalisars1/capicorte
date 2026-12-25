import { buildStickerId, parseStickerId } from "../sticker-id";
import type {
	StickerBrowseResult,
	StickerItem,
	StickerProvider,
	StickerSearchResult,
} from "../types";
import { foldText } from "@/utils/string";
import { REGIONS, REGION_GROUPS } from "./countries-data";
import type { CountryRecord, RegionId } from "./countries-data";

const FLAGS_PROVIDER_ID = "flags";
const DEFAULT_SEARCH_LIMIT = 100;
const DEFAULT_FLAGS_BASE_URL = "/flags";

const REGION_LABELS: Record<RegionId, string> = {
	"Western Europe": "Europa Ocidental",
	"Eastern Europe": "Leste Europeu",
	"Northern Europe": "Norte da Europa",
	"Southern Europe": "Sul da Europa",
	"South Asia": "Sul da Ásia",
	"Southeast Asia": "Sudeste Asiático",
	"East Asia": "Leste Asiático",
	"Central Asia": "Ásia Central",
	"Middle East": "Oriente Médio",
	"North Africa": "Norte da África",
	"Sub-Saharan Africa": "África Subsaariana",
	"North America": "América do Norte",
	"South America": "América do Sul",
	"Central America": "América Central",
	Caribbean: "Caribe",
	Oceania: "Oceania",
	Antarctica: "Antártida",
	"Atlantic Ocean": "Oceano Atlântico",
	"North Atlantic": "Atlântico Norte",
};

const REGION_GROUP_LABELS: Partial<Record<string, string>> = {
	europe: "Europa",
	europa: "Europa",
	asia: "Ásia",
	africa: "África",
	america: "América",
};

/** Not countries of their own, so the browser has no names for them. */
const SUBDIVISION_NAMES: Partial<Record<string, string>> = {
	"GB-ENG": "Inglaterra",
	"GB-NIR": "Irlanda do Norte",
	"GB-SCT": "Escócia",
	"GB-WLS": "País de Gales",
};

const countryNames = new Intl.DisplayNames(["pt-BR"], { type: "region" });

function getCountryName({ country }: { country: CountryRecord }): string {
	const code = country.code.toUpperCase();
	return SUBDIVISION_NAMES[code] ?? countryNames.of(code) ?? country.name;
}

let countriesPromise: Promise<CountryRecord[]> | null = null;

function getFlagsBaseUrl(): string {
	return DEFAULT_FLAGS_BASE_URL.replace(/\/$/, "");
}

function buildFlagUrl({ code }: { code: string }): string {
	const normalizedCode = code.toLowerCase();
	return `${getFlagsBaseUrl()}/${encodeURIComponent(normalizedCode)}.svg`;
}

async function loadCountries(): Promise<CountryRecord[]> {
	if (countriesPromise) {
		return countriesPromise;
	}

	countriesPromise = import("./countries-data")
		.then((m) => m.COUNTRIES)
		.catch((error) => {
			console.error("Failed to load countries dataset:", error);
			return [];
		});

	return countriesPromise;
}

function toStickerItem({ country }: { country: CountryRecord }): StickerItem {
	const normalizedCode = country.code.toUpperCase();
	return {
		id: buildStickerId({
			providerId: FLAGS_PROVIDER_ID,
			providerValue: normalizedCode,
		}),
		provider: FLAGS_PROVIDER_ID,
		name: getCountryName({ country }),
		previewUrl: buildFlagUrl({ code: normalizedCode }),
		metadata: {
			code: normalizedCode,
			region: country.region ?? null,
			languages: country.languages ?? [],
			flagColors: country.flag_colors ?? [],
		},
	};
}

function normalizeQuery({ query }: { query: string }): string {
	return foldText({ string: query });
}

function findMatchingRegions({
	query,
}: {
	query: string;
}): (typeof REGIONS)[number][] {
	return REGIONS.filter(
		(r) =>
			r.id.toLowerCase() === query ||
			foldText({ string: REGION_LABELS[r.id] }) === query ||
			r.aliases.some((alias) => alias === query),
	);
}

export function resolveQueryToRegions({
	query,
}: {
	query: string;
}): Set<RegionId> | null {
	const normalizedQuery = normalizeQuery({ query });
	const group = REGION_GROUPS[normalizedQuery];
	if (group) {
		return new Set(group);
	}

	const matched = findMatchingRegions({ query: normalizedQuery });
	return matched.length > 0 ? new Set(matched.map((r) => r.id)) : null;
}

export function getRegionLabel({ query }: { query: string }): string {
	const normalizedQuery = normalizeQuery({ query });
	const groupLabel = REGION_GROUP_LABELS[normalizedQuery];
	if (groupLabel) return groupLabel;

	const [region] = findMatchingRegions({ query: normalizedQuery });
	return region ? REGION_LABELS[region.id] : query;
}

function filterCountriesByQuery({
	countries,
	query,
}: {
	countries: CountryRecord[];
	query: string;
}): CountryRecord[] {
	if (!query) {
		return countries;
	}

	const regionIds = resolveQueryToRegions({ query });

	if (regionIds) {
		return countries.filter((country) => country.region && regionIds.has(country.region));
	}

	return countries.filter((country) => {
		const normalizedName = foldText({
			string: `${getCountryName({ country })} ${country.name}`,
		});
		const normalizedCode = country.code.toLowerCase();
		return normalizedName.includes(query) || normalizedCode.includes(query);
	});
}

function paginateCountries({
	countries,
	options,
}: {
	countries: CountryRecord[];
	options?: { page?: number; limit?: number };
}): { items: CountryRecord[]; hasMore: boolean; total: number } {
	if (options?.limit === undefined) {
		return { items: countries, hasMore: false, total: countries.length };
	}
	const page = Math.max(1, options.page ?? 1);
	const limit = Math.max(1, options.limit);
	const startIndex = (page - 1) * limit;
	const endIndex = startIndex + limit;
	return {
		items: countries.slice(startIndex, endIndex),
		hasMore: endIndex < countries.length,
		total: countries.length,
	};
}

export const flagsProvider: StickerProvider = {
	id: FLAGS_PROVIDER_ID,
	async search({
		query,
		options,
	}: {
		query: string;
		options?: { limit?: number };
	}): Promise<StickerSearchResult> {
		const countries = await loadCountries();
		const normalizedQuery = normalizeQuery({ query });
		const filteredCountries = filterCountriesByQuery({
			countries,
			query: normalizedQuery,
		});
		const paged = paginateCountries({
			countries: filteredCountries,
			options: {
				page: 1,
				limit: options?.limit ?? DEFAULT_SEARCH_LIMIT,
			},
		});
		return {
			items: paged.items.map((country) => toStickerItem({ country })),
			total: paged.total,
			hasMore: paged.hasMore,
		};
	},
	async browse({
		options,
	}: {
		options?: { page?: number; limit?: number };
	}): Promise<StickerBrowseResult> {
		const countries = await loadCountries();
		const paged = paginateCountries({ countries, options });
		return {
			sections: [
				{
					id: "all",
					items: paged.items.map((country) => toStickerItem({ country })),
					hasMore: paged.hasMore,
					layout: "grid",
				},
			],
		};
	},
	resolveUrl({
		stickerId,
	}: {
		stickerId: string;
		options?: { width?: number; height?: number };
	}): string {
		const { providerValue } = parseStickerId({ stickerId });
		return buildFlagUrl({ code: providerValue });
	},
};
