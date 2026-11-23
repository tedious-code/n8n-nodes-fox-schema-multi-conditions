import {
	executeFilter,
	executeFilterCondition,
	type FilterConditionValue,
	type FilterOptionsValue,
	type FilterValue,
	type IDataObject,
} from 'n8n-workflow';

export type ConditionBranch = 'yes' | 'no' | 'unknown' | 'failure';

export type ConditionMode = 'ifFourWay' | 'classify' | 'rules' | 'schema';

export type EvaluationOrder =
	| 'failure_unknown_yes_no'
	| 'failure_yes_no_unknown'
	| 'yes_no_unknown_failure';

export type ExpectedFieldType = 'any' | 'string' | 'number' | 'boolean' | 'array' | 'object';

export interface EvaluationMeta {
	branch: ConditionBranch;
	mode: ConditionMode;
	reason: string;
	matchedRule?: string;
	error?: string;
}

export interface EvaluationResult {
	branch: ConditionBranch;
	reason: string;
	matchedRule?: string;
	error?: string;
}

export interface RulesModeInput {
	itemIndex: number;
	evaluationOrder: EvaluationOrder;
	fallbackBranch: Exclude<ConditionBranch, 'yes'>;
	yesConditions?: FilterValue;
	noConditions?: FilterValue;
	unknownConditions?: FilterValue;
	failureConditions?: FilterValue;
}

export interface ClassifyTokens {
	yes: string;
	no: string;
	unknown: string;
	failure: string;
}

export interface ClassifyModeInput {
	json: IDataObject;
	valueSource: 'expression' | 'fieldPath';
	inputValue: unknown;
	fieldPath: string;
	caseSensitive: boolean;
	treatEmptyAsUnknown: boolean;
	classifyHttpStatus: boolean;
	evaluationOrder: EvaluationOrder;
	unmatchedRoute: Exclude<ConditionBranch, 'yes'>;
	tokens: ClassifyTokens;
}

export interface SchemaFieldRule {
	fieldPath: string;
	expectedType: ExpectedFieldType;
	allowEmpty: boolean;
	missingBehavior: 'unknown' | 'failure';
	typeMismatchBehavior: 'failure' | 'unknown';
}

export interface SchemaModeInput {
	json: IDataObject;
	itemIndex: number;
	requiredFields: SchemaFieldRule[];
	schemaPassConditions?: FilterValue;
}

export interface IfFourWayModeInput {
	itemIndex: number;
	conditions?: FilterValue;
	unknownOnNullOrEmpty: boolean;
	treatEmptyStringAsUnknown: boolean;
	detectFailureValues: boolean;
	routeErrorsToFailure: boolean;
	unknownValues: string;
	failureValues: string;
}

export const BRANCH_INDEX: Record<ConditionBranch, number> = {
	yes: 0,
	no: 1,
	unknown: 2,
	failure: 3,
};

export const DEFAULT_YES_TOKENS =
	'yes, y, true, 1, ok, pass, passed, success, succeeded, approved, valid, allow, allowed, enabled, on, confirm, confirmed';

export const DEFAULT_NO_TOKENS =
	'no, n, false, 0, deny, denied, reject, rejected, decline, declined, disallow, disabled, off, negative';

export const DEFAULT_UNKNOWN_TOKENS =
	'unknown, unknow, na, n/a, none, null, undefined, pending, indeterminate, maybe, tbd, ?, uncertain, unsure';

export const DEFAULT_FAILURE_TOKENS =
	'fail, failed, failure, error, err, exception, timeout, timed_out, fatal, crash, crashed, aborted, broken';

const ORDER_MAP: Record<EvaluationOrder, ConditionBranch[]> = {
	failure_unknown_yes_no: ['failure', 'unknown', 'yes', 'no'],
	failure_yes_no_unknown: ['failure', 'yes', 'no', 'unknown'],
	yes_no_unknown_failure: ['yes', 'no', 'unknown', 'failure'],
};

/**
 * Resolve a dot/bracket path (e.g. `data.user.email` or `items[0].status`) on an object.
 */
export function getByPath(
	root: unknown,
	rawPath: string,
): { found: boolean; value: unknown } {
	const path = rawPath.trim();
	if (!path) {
		return { found: false, value: undefined };
	}

	const segments = path
		.replace(/\[(\d+)\]/g, '.$1')
		.split('.')
		.filter((segment) => segment.length > 0);

	let current: unknown = root;
	for (const segment of segments) {
		if (current === null || current === undefined || typeof current !== 'object') {
			return { found: false, value: undefined };
		}
		if (Array.isArray(current)) {
			const idx = Number(segment);
			if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
				return { found: false, value: undefined };
			}
			current = current[idx];
			continue;
		}
		const record = current as Record<string, unknown>;
		if (!Object.prototype.hasOwnProperty.call(record, segment)) {
			return { found: false, value: undefined };
		}
		current = record[segment];
	}

	return { found: true, value: current };
}

export function isEmptyValue(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === 'number' && Number.isNaN(value)) return true;
	if (typeof value === 'string' && value.trim() === '') return true;
	if (Array.isArray(value) && value.length === 0) return true;
	if (
		typeof value === 'object' &&
		!(value instanceof Date) &&
		!(value instanceof Error) &&
		Object.keys(value as Record<string, unknown>).length === 0
	) {
		return true;
	}
	return false;
}

export function checkJsonErrorField(
	json: IDataObject,
	errorFieldPath: string,
): { hasError: boolean; errorMessage?: string } {
	const trimmed = errorFieldPath.trim();
	if (!trimmed) return { hasError: false };
	const { found, value } = getByPath(json, trimmed);
	if (!found || value === undefined || value === null || value === false || value === '') {
		return { hasError: false };
	}
	const errorMessage =
		value instanceof Error
			? value.message
			: typeof value === 'string'
				? value
				: JSON.stringify(value);
	return { hasError: true, errorMessage };
}

/**
 * Evaluate an n8n FilterValue safely, returning `null` when no conditions are configured
 * (since `executeFilter` uses `[].every()` which returns `true` for empty `and` filters).
 */
export function evaluateFilterValue(
	filter: FilterValue | undefined,
	itemIndex: number,
): boolean | null {
	if (!filter || !Array.isArray(filter.conditions) || filter.conditions.length === 0) {
		return null;
	}
	return executeFilter(filter, { itemIndex });
}

export function evaluateRulesMode(input: RulesModeInput): EvaluationResult {
	const filtersByBranch: Record<ConditionBranch, FilterValue | undefined> = {
		yes: input.yesConditions,
		no: input.noConditions,
		unknown: input.unknownConditions,
		failure: input.failureConditions,
	};

	const order = ORDER_MAP[input.evaluationOrder] ?? ORDER_MAP.failure_unknown_yes_no;

	for (const branch of order) {
		const matched = evaluateFilterValue(filtersByBranch[branch], input.itemIndex);
		if (matched === true) {
			return {
				branch,
				matchedRule: branch,
				reason: `Matched ${branch} conditions`,
			};
		}
	}

	return {
		branch: input.fallbackBranch,
		matchedRule: 'fallback',
		reason: `No condition matched; routed to fallback (${input.fallbackBranch})`,
	};
}

function parseTokenSet(raw: string, caseSensitive: boolean): Set<string> {
	const tokens = raw
		.split(/[\n,]+/)
		.map((token) => token.trim())
		.filter((token) => token.length > 0)
		.map((token) => (caseSensitive ? token : token.toLowerCase()));
	return new Set(tokens);
}

function toComparableToken(value: unknown, caseSensitive: boolean): string {
	let raw: string;
	if (typeof value === 'string') {
		raw = value.trim();
	} else if (typeof value === 'number' || typeof value === 'boolean') {
		raw = String(value);
	} else {
		raw = JSON.stringify(value) ?? '';
	}
	return caseSensitive ? raw : raw.toLowerCase();
}

export function evaluateClassifyMode(input: ClassifyModeInput): EvaluationResult {
	let resolvedValue: unknown;
	let fieldFound = true;

	if (input.valueSource === 'fieldPath') {
		const lookup = getByPath(input.json, input.fieldPath);
		fieldFound = lookup.found;
		resolvedValue = lookup.value;
	} else {
		resolvedValue = input.inputValue;
	}

	if (!fieldFound) {
		return {
			branch: 'unknown',
			matchedRule: 'missingField',
			reason: `Field "${input.fieldPath}" is missing`,
		};
	}

	if (resolvedValue instanceof Error) {
		return {
			branch: 'failure',
			matchedRule: 'errorInstance',
			reason: `Error object encountered: ${resolvedValue.message}`,
			error: resolvedValue.message,
		};
	}

	if (
		typeof resolvedValue === 'object' &&
		resolvedValue !== null &&
		!Array.isArray(resolvedValue) &&
		'error' in resolvedValue &&
		Boolean((resolvedValue as Record<string, unknown>).error)
	) {
		const errVal = (resolvedValue as Record<string, unknown>).error;
		return {
			branch: 'failure',
			matchedRule: 'nestedErrorObject',
			reason: 'Value object contains truthy error property',
			error: typeof errVal === 'string' ? errVal : JSON.stringify(errVal),
		};
	}

	if (input.treatEmptyAsUnknown && isEmptyValue(resolvedValue)) {
		return {
			branch: 'unknown',
			matchedRule: 'emptyOrNull',
			reason: 'Value is null, undefined, or empty',
		};
	}

	if (input.classifyHttpStatus) {
		const numeric =
			typeof resolvedValue === 'number'
				? resolvedValue
				: typeof resolvedValue === 'string' && /^\d{3}$/.test(resolvedValue.trim())
					? Number(resolvedValue.trim())
					: NaN;
		if (Number.isInteger(numeric) && numeric >= 100 && numeric <= 599) {
			if (numeric >= 200 && numeric <= 299) {
				return {
					branch: 'yes',
					matchedRule: 'httpStatus2xx',
					reason: `HTTP status ${numeric} classified as yes`,
				};
			}
			if (numeric >= 400 && numeric <= 599) {
				return {
					branch: 'failure',
					matchedRule: 'httpStatus4xx5xx',
					reason: `HTTP status ${numeric} classified as failure`,
				};
			}
		}
	}

	const token = toComparableToken(resolvedValue, input.caseSensitive);
	const sets: Record<ConditionBranch, Set<string>> = {
		yes: parseTokenSet(input.tokens.yes, input.caseSensitive),
		no: parseTokenSet(input.tokens.no, input.caseSensitive),
		unknown: parseTokenSet(input.tokens.unknown, input.caseSensitive),
		failure: parseTokenSet(input.tokens.failure, input.caseSensitive),
	};

	const order = ORDER_MAP[input.evaluationOrder] ?? ORDER_MAP.failure_unknown_yes_no;
	for (const branch of order) {
		if (sets[branch].has(token)) {
			return {
				branch,
				matchedRule: `${branch}Token`,
				reason: `Value "${token}" matched ${branch} tokens`,
			};
		}
	}

	return {
		branch: input.unmatchedRoute,
		matchedRule: 'unrecognizedValue',
		reason: `Unrecognized value "${token}"; routed to ${input.unmatchedRoute}`,
	};
}

function matchesExpectedType(value: unknown, expectedType: ExpectedFieldType): boolean {
	switch (expectedType) {
		case 'any':
			return true;
		case 'string':
			return typeof value === 'string';
		case 'number':
			return typeof value === 'number' && !Number.isNaN(value);
		case 'boolean':
			return typeof value === 'boolean';
		case 'array':
			return Array.isArray(value);
		case 'object':
			return typeof value === 'object' && value !== null && !Array.isArray(value);
	}
}

export function evaluateSchemaMode(input: SchemaModeInput): EvaluationResult {
	for (const rule of input.requiredFields) {
		const path = rule.fieldPath.trim();
		if (!path) continue;

		const { found, value } = getByPath(input.json, path);
		if (!found || value === undefined || value === null) {
			return {
				branch: rule.missingBehavior,
				matchedRule: 'missingField',
				reason: `Required field "${path}" is missing or null`,
			};
		}

		if (!rule.allowEmpty && isEmptyValue(value)) {
			return {
				branch: rule.missingBehavior,
				matchedRule: 'emptyField',
				reason: `Required field "${path}" is empty`,
			};
		}

		if (!matchesExpectedType(value, rule.expectedType)) {
			const actualType = Array.isArray(value) ? 'array' : typeof value;
			return {
				branch: rule.typeMismatchBehavior,
				matchedRule: 'typeMismatch',
				reason: `Field "${path}" expected ${rule.expectedType} but got ${actualType}`,
			};
		}
	}

	const conditionMatch = evaluateFilterValue(input.schemaPassConditions, input.itemIndex);
	if (conditionMatch === null || conditionMatch === true) {
		return {
			branch: 'yes',
			matchedRule: conditionMatch === null ? 'schemaValid' : 'schemaAndConditionValid',
			reason:
				conditionMatch === null
					? 'All schema field checks passed'
					: 'Schema checks and pass conditions matched',
		};
	}

	return {
		branch: 'no',
		matchedRule: 'schemaPassConditionFailed',
		reason: 'Schema checks passed, but pass conditions evaluated to false',
	};
}

const EXISTENCE_FILTER_OPERATIONS = new Set(['exists', 'notExists', 'empty', 'notEmpty']);

function evaluateSingleIfFourWayCondition(
	condition: FilterConditionValue,
	filterOptions: FilterOptionsValue,
	index: number,
	input: IfFourWayModeInput,
	unknownSet: Set<string>,
	failureSet: Set<string>,
): EvaluationResult {
	const op = condition.operator?.operation ?? '';
	const left = condition.leftValue as unknown;
	const right = condition.rightValue as unknown;

	if (!EXISTENCE_FILTER_OPERATIONS.has(op)) {
		const leftToken = typeof left === 'string' ? left.trim().toLowerCase() : '';
		const rightToken = typeof right === 'string' ? right.trim().toLowerCase() : '';

		if (input.detectFailureValues) {
			if (left instanceof Error) {
				return {
					branch: 'failure',
					matchedRule: 'errorInstance',
					reason: `Condition ${index} received Error: ${left.message}`,
					error: left.message,
				};
			}
			if (
				typeof left === 'object' &&
				left !== null &&
				!Array.isArray(left) &&
				'error' in left &&
				Boolean((left as Record<string, unknown>).error)
			) {
				const errVal = (left as Record<string, unknown>).error;
				return {
					branch: 'failure',
					matchedRule: 'nestedErrorObject',
					reason: `Condition ${index} received object with truthy error property`,
					error: typeof errVal === 'string' ? errVal : JSON.stringify(errVal),
				};
			}
			if (typeof left === 'string' && failureSet.has(leftToken) && rightToken !== leftToken) {
				return {
					branch: 'failure',
					matchedRule: 'failureToken',
					reason: `Condition ${index} left value "${leftToken}" indicates failure`,
				};
			}
		}

		if (input.unknownOnNullOrEmpty) {
			if (
				left === undefined ||
				left === null ||
				(typeof left === 'number' && Number.isNaN(left))
			) {
				return {
					branch: 'unknown',
					matchedRule: 'nullOrUndefined',
					reason: `Condition ${index} left value is missing or null`,
				};
			}
			if (input.treatEmptyStringAsUnknown && typeof left === 'string' && left.trim() === '') {
				return {
					branch: 'unknown',
					matchedRule: 'emptyString',
					reason: `Condition ${index} left value is empty`,
				};
			}
			if (typeof left === 'string' && unknownSet.has(leftToken) && rightToken !== leftToken) {
				return {
					branch: 'unknown',
					matchedRule: 'unknownToken',
					reason: `Condition ${index} left value "${leftToken}" indicates unknown`,
				};
			}
		}
	}

	if (!input.routeErrorsToFailure) {
		const matched = executeFilterCondition(condition, filterOptions, {
			index,
			itemIndex: input.itemIndex,
		});
		return matched
			? { branch: 'yes', matchedRule: 'conditionTrue', reason: `Condition ${index} passed` }
			: { branch: 'no', matchedRule: 'conditionFalse', reason: `Condition ${index} evaluated to false` };
	}

	try {
		const matched = executeFilterCondition(condition, filterOptions, {
			index,
			itemIndex: input.itemIndex,
		});
		return matched
			? { branch: 'yes', matchedRule: 'conditionTrue', reason: `Condition ${index} passed` }
			: { branch: 'no', matchedRule: 'conditionFalse', reason: `Condition ${index} evaluated to false` };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			branch: 'failure',
			matchedRule: 'filterError',
			reason: `Condition ${index} error: ${message}`,
			error: message,
		};
	}
}

/**
 * Evaluate a single If-style FilterValue into 4-valued logic (yes, no, unknown, failure)
 * using Kleene combinator rules extended with failure precedence.
 */
export function evaluateIfFourWayMode(input: IfFourWayModeInput): EvaluationResult {
	const filter = input.conditions;
	if (!filter || !Array.isArray(filter.conditions) || filter.conditions.length === 0) {
		return {
			branch: 'unknown',
			matchedRule: 'noConditionsConfigured',
			reason: 'No conditions configured; routed to unknown',
		};
	}

	const unknownSet = parseTokenSet(input.unknownValues, false);
	const failureSet = parseTokenSet(input.failureValues, false);
	const outcomes = filter.conditions.map((condition, idx) =>
		evaluateSingleIfFourWayCondition(
			condition,
			filter.options,
			idx,
			input,
			unknownSet,
			failureSet,
		),
	);

	const failureOutcome = outcomes.find((o) => o.branch === 'failure');
	if (failureOutcome) {
		return failureOutcome;
	}

	if (filter.combinator === 'or') {
		const yesOutcome = outcomes.find((o) => o.branch === 'yes');
		if (yesOutcome) {
			return { branch: 'yes', matchedRule: 'orMatched', reason: 'At least one condition matched (OR)' };
		}
		const unknownOutcome = outcomes.find((o) => o.branch === 'unknown');
		if (unknownOutcome) {
			return unknownOutcome;
		}
		return { branch: 'no', matchedRule: 'orAllFalse', reason: 'All conditions evaluated to false (OR)' };
	}

	// Default combinator: 'and' (Kleene 3-valued logic: false AND unknown => false)
	const noOutcome = outcomes.find((o) => o.branch === 'no');
	if (noOutcome) {
		return noOutcome;
	}
	const unknownOutcome = outcomes.find((o) => o.branch === 'unknown');
	if (unknownOutcome) {
		return unknownOutcome;
	}
	return { branch: 'yes', matchedRule: 'andAllMatched', reason: 'All conditions matched (AND)' };
}
