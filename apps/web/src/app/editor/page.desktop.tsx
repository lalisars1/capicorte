import { Suspense } from "react";
import Editor from "./[project_id]/page";

export default function DesktopEditorPage() {
	return (
		<Suspense>
			<Editor />
		</Suspense>
	);
}
