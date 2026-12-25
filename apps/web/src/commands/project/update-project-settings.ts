import { rescaleScenes } from "@/canvas/rescale-scenes";
import { Command, type CommandResult } from "@/commands/base-command";
import { EditorCore } from "@/core";
import type { TProject, TProjectSettings } from "@/project/types";
import type { TScene } from "@/timeline/types";

export class UpdateProjectSettingsCommand extends Command {
	private savedSettings: TProjectSettings | null = null;
	private savedUpdatedAt: Date | null = null;
	private savedScenes: TScene[] | null = null;

	constructor(private updates: Partial<TProjectSettings>) {
		super();
	}

	execute(): CommandResult | undefined {
		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActive();
		if (!activeProject) return;

		this.savedSettings = activeProject.settings;
		this.savedUpdatedAt = activeProject.metadata.updatedAt;

		const updatedProject: TProject = {
			...activeProject,
			settings: { ...activeProject.settings, ...this.updates },
			metadata: { ...activeProject.metadata, updatedAt: new Date() },
		};

		editor.project.setActiveProject({ project: updatedProject });

		const from = this.savedSettings.canvasSize;
		const to = updatedProject.settings.canvasSize;
		const scenes = editor.scenes.getScenes();
		if (
			scenes.length > 0 &&
			(from.width !== to.width || from.height !== to.height)
		) {
			this.savedScenes = scenes;
			editor.timeline.discardPreview();
			editor.scenes.setScenes({ scenes: rescaleScenes({ scenes, from, to }) });
		}
		editor.save.markDirty();
	}

	undo(): void {
		if (!this.savedSettings || !this.savedUpdatedAt) return;
		const editor = EditorCore.getInstance();
		const activeProject = editor.project.getActive();
		if (!activeProject) return;

		const updatedProject: TProject = {
			...activeProject,
			settings: this.savedSettings,
			metadata: { ...activeProject.metadata, updatedAt: this.savedUpdatedAt },
		};

		editor.project.setActiveProject({ project: updatedProject });
		if (this.savedScenes) {
			editor.scenes.setScenes({ scenes: this.savedScenes });
			this.savedScenes = null;
		}
		editor.save.markDirty();
	}
}
