import { IndexedDBAdapter } from "@/services/storage/indexeddb-adapter";
import { storageService } from "@/services/storage/service";

/** New projects that are still on their way to this computer. */
const adapter = new IndexedDBAdapter<{ id: string }>({
	dbName: "capicorte-unfinished",
	storeName: "projects",
});

const getLockName = ({ projectId }: { projectId: string }) =>
	`capicorte-unfinished-${projectId}`;

/**
 * The files of a project come before the project itself. If the app closes in
 * between, this lets the next start find files that no list shows.
 */
export async function trackNewProject<T>({
	projectId,
	run,
}: {
	projectId: string;
	run: () => Promise<T>;
}): Promise<T> {
	// Another window could be looking for what is left right now
	return navigator.locks.request(getLockName({ projectId }), async () => {
		if (await storageService.readProjectRecord({ id: projectId })) return run();
		await adapter.set({ key: projectId, value: { id: projectId } });
		const result = await run();
		await adapter.remove(projectId).catch(() => {});
		return result;
	});
}

export async function removeUnfinishedProjects(): Promise<void> {
	for (const projectId of await adapter.list()) {
		await navigator.locks.request(
			getLockName({ projectId }),
			{ ifAvailable: true },
			async (lock) => {
				if (!lock) return;
				// Never the files of a project that is there
				if (!(await storageService.readProjectRecord({ id: projectId }))) {
					await storageService.deleteProjectMedia({ projectId });
				}
				await adapter.remove(projectId);
			},
		);
	}
}
