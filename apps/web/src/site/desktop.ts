/** True in the static build that ships inside the Tauri desktop app. */
export const IS_DESKTOP = process.env.NEXT_PUBLIC_DESKTOP === "1";

/** Only for texts and sizes: the app itself knows its system. */
export function isLinux(): boolean {
	return typeof navigator !== "undefined" && /Linux/.test(navigator.userAgent);
}

/**
 * The desktop build is a static export, so project ids created at runtime
 * cannot be path segments there and travel in the query string instead.
 */
export function getEditorPath({ projectId }: { projectId: string }): string {
	return IS_DESKTOP
		? `/editor?id=${encodeURIComponent(projectId)}`
		: `/editor/${projectId}`;
}
