import { coerceParamValue, type ParamDefinition, type ParamValues } from "@/params";

/** Its message is written for the AI, which passes it on or tries again. */
export class ToolError extends Error {}

/** Reads what an AI sent, which may be anything. */
export class ToolInput {
	private readonly values: Record<string, unknown>;

	constructor(values: unknown) {
		if (typeof values !== "object" || values === null || Array.isArray(values)) {
			throw new ToolError("Os argumentos precisam ser um objeto.");
		}
		this.values = values as Record<string, unknown>;
	}

	has(key: string): boolean {
		return this.values[key] !== undefined && this.values[key] !== null;
	}

	optionalText(key: string): string | undefined {
		if (!this.has(key)) return undefined;
		const value = this.values[key];
		if (typeof value !== "string") throw new ToolError(`${key} precisa ser um texto.`);
		return value;
	}

	text(key: string): string {
		const value = this.optionalText(key);
		if (!value?.trim()) throw new ToolError(`Falta ${key}.`);
		return value;
	}

	optionalNumber(
		key: string,
		{ min = -1_000_000, max = 1_000_000 }: { min?: number; max?: number } = {},
	): number | undefined {
		if (!this.has(key)) return undefined;
		const value = this.values[key];
		if (typeof value !== "number" || !Number.isFinite(value)) {
			throw new ToolError(`${key} precisa ser um número.`);
		}
		if (value < min || value > max) {
			throw new ToolError(`${key} precisa ficar entre ${min} e ${max}.`);
		}
		return value;
	}

	number(key: string, limits?: { min?: number; max?: number }): number {
		const value = this.optionalNumber(key, limits);
		if (value === undefined) throw new ToolError(`Falta ${key}.`);
		return value;
	}

	flag(key: string): boolean {
		if (!this.has(key)) return false;
		const value = this.values[key];
		if (typeof value !== "boolean") {
			throw new ToolError(`${key} precisa ser true ou false.`);
		}
		return value;
	}

	list(key: string): unknown[] {
		const value = this.values[key];
		if (!Array.isArray(value) || value.length === 0) {
			throw new ToolError(`${key} precisa ser uma lista com pelo menos um item.`);
		}
		return value;
	}

	object(key: string): ToolInput {
		if (!this.has(key)) throw new ToolError(`Falta ${key}.`);
		return new ToolInput(this.values[key]);
	}

	entries(): [string, unknown][] {
		return Object.entries(this.values);
	}
}

/** Only keys and values that the panels of the app would accept. */
export function readParamValues({
	input,
	params,
}: {
	input: ToolInput;
	params: readonly ParamDefinition[];
}): ParamValues {
	const values: ParamValues = {};
	for (const [key, raw] of input.entries()) {
		const param = params.find((item) => item.key === key);
		if (!param) {
			const known = params.map((item) => item.key).join(", ");
			throw new ToolError(
				`"${key}" não existe aqui. ${known ? `Os valores aceitos são: ${known}.` : "Não há valores para mudar."}`,
			);
		}
		const value = coerceParamValue({ param, value: raw });
		const isBadColor =
			param.type === "color" &&
			typeof value === "string" &&
			!CSS.supports("color", value);
		if (value === null || isBadColor || Number.isNaN(value)) {
			throw new ToolError(
				`"${key}" não aceita ${JSON.stringify(raw)}. ${describeExpected({ param })}`,
			);
		}
		values[key] = value;
	}
	return values;
}

function describeExpected({ param }: { param: ParamDefinition }): string {
	switch (param.type) {
		case "number":
			return "Precisa ser um número.";
		case "boolean":
			return "Precisa ser true ou false.";
		case "color":
			return "Precisa ser uma cor, como #ffcc00.";
		case "select":
			return `Escolha um destes: ${param.options.map(({ value }) => value).join(", ")}.`;
		default:
			return "Precisa ser um texto.";
	}
}
