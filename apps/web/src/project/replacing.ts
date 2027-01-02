/** Projects whose files something is changing, which nobody may open now. */
const replacing = new Map<string, Promise<unknown>>();

export const isBeingReplaced = ({ projectId }: { projectId: string }) =>
	replacing.has(projectId);

export async function replaceProject<T>({
	projectId,
	run,
}: {
	projectId: string;
	run: () => Promise<T>;
}): Promise<T> {
	const work = run();
	replacing.set(projectId, work);
	try {
		return await work;
	} finally {
		replacing.delete(projectId);
	}
}

/** Also when it fails, as the project that was there is still whole. */
export async function waitForReplacement({
	projectId,
}: {
	projectId: string;
}): Promise<void> {
	await replacing.get(projectId)?.catch(() => {});
}
