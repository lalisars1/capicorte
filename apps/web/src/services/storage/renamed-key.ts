/** Keeps what was saved under a name that the app no longer uses. */
export function adoptRenamedKey({
	from,
	to,
}: {
	from: string;
	to: string;
}): void {
	if (typeof localStorage === "undefined") return;
	const value = localStorage.getItem(from);
	if (value === null) return;
	if (localStorage.getItem(to) === null) localStorage.setItem(to, value);
	localStorage.removeItem(from);
}
