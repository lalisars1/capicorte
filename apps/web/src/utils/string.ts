export function capitalizeFirstLetter({ string }: { string: string }) {
	return string.charAt(0).toUpperCase() + string.slice(1);
}

/** Lowercase without accents, so that "cafe" finds "Café". */
export function foldText({ string }: { string: string }) {
	return string
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.trim();
}

export function uppercase({ string }: { string: string }) {
	return string.toUpperCase();
}
