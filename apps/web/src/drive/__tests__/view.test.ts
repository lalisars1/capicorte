import { describe, expect, test } from "bun:test";
import type { TProjectMetadata } from "@/project/types";
import type { DriveProject } from "../sync";
import { buildProjectRows, formatBytes, maskEmail } from "../view";

const local = (id: string, day: number): TProjectMetadata => ({
	id,
	name: `aqui ${id}`,
	duration: 0 as TProjectMetadata["duration"],
	createdAt: new Date(2027, 0, 1),
	updatedAt: new Date(2027, 0, day),
});
const drive = (projectId: string, day: number): DriveProject => ({
	projectId,
	name: `lá ${projectId}`,
	savedAt: new Date(2027, 0, day),
	folder: { id: `f-${projectId}`, name: "" },
	data: { id: `d-${projectId}`, name: "" },
});

describe("buildProjectRows", () => {
	test("shows each project once, newest first", () => {
		const rows = buildProjectRows({
			local: [local("a", 2), local("b", 5)],
			onDrive: [drive("a", 9), drive("c", 3)],
		});
		expect(
			rows.map(({ name, isHere, onDrive }) => [name, isHere, !!onDrive]),
		).toEqual([
			["aqui b", true, false],
			["lá c", false, true],
			["aqui a", true, true],
		]);
	});
});

describe("maskEmail", () => {
	test("hides most of the name", () => {
		expect(maskEmail({ email: "mariana.souza@gmail.com" })).toBe(
			"mar•••••@gmail.com",
		);
		expect(maskEmail({ email: "ana@x.com" })).toBe("a•••••@x.com");
		expect(maskEmail({ email: "a@x.com" })).toBe("a•••••@x.com");
		expect(maskEmail({ email: "" })).toBe("");
	});
});

describe("formatBytes", () => {
	test("picks a short unit", () => {
		const GB = 1024 ** 3;
		expect(formatBytes({ bytes: 4904.1 * GB })).toBe("4,8 TB");
		expect(formatBytes({ bytes: 5 * 1024 * GB })).toBe("5 TB");
		expect(formatBytes({ bytes: 14 * GB })).toBe("14 GB");
		expect(formatBytes({ bytes: 350 * 1024 ** 2 })).toBe("350 MB");
		expect(formatBytes({ bytes: 0 })).toBe("0 KB");
	});
});
