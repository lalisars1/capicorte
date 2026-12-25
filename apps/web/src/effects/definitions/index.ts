import { effectsRegistry } from "../registry";
import { blurEffectDefinition } from "./blur";
import { canvasEffectDefinitions } from "./canvas";

const defaultEffects = [...canvasEffectDefinitions, blurEffectDefinition];

export function registerDefaultEffects(): void {
	for (const definition of defaultEffects) {
		if (effectsRegistry.has(definition.type)) {
			continue;
		}
		effectsRegistry.register({
			key: definition.type,
			definition,
		});
	}
}
