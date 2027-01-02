"use client";

import { Cloud } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DriveDialog } from "./drive-dialog";

export function DriveButton() {
	const [isOpen, setIsOpen] = useState(false);
	return (
		<>
			<Button variant="outline" size="lg" onClick={() => setIsOpen(true)}>
				<Cloud />
				Google Drive
			</Button>
			<DriveDialog isOpen={isOpen} onOpenChange={setIsOpen} />
		</>
	);
}
