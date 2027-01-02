import { expect, test } from "bun:test";
import {
	isBeingReplaced,
	replaceProject,
	waitForReplacement,
} from "../replacing";

test("holds only the project that is being replaced", async () => {
	let finish = () => {};
	const work = replaceProject({
		projectId: "a",
		run: () => new Promise<void>((resolve) => {
			finish = resolve;
		}),
	});
	let isOpen = false;
	const opening = waitForReplacement({ projectId: "a" }).then(() => {
		isOpen = true;
	});
	await waitForReplacement({ projectId: "b" });
	expect(isBeingReplaced({ projectId: "a" })).toBe(true);
	expect(isBeingReplaced({ projectId: "b" })).toBe(false);
	expect(isOpen).toBe(false);
	finish();
	await Promise.all([work, opening]);
	expect(isOpen).toBe(true);
	expect(isBeingReplaced({ projectId: "a" })).toBe(false);
});

test("lets go of it after a failure", async () => {
	const work = replaceProject({
		projectId: "a",
		run: () => Promise.reject(new Error("network")),
	});
	const waiting = waitForReplacement({ projectId: "a" });
	await expect(work).rejects.toThrow("network");
	await waiting;
	expect(isBeingReplaced({ projectId: "a" })).toBe(false);
});
