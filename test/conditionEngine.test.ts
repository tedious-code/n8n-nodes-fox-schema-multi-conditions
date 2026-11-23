import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FilterValue } from 'n8n-workflow';

import {
	BRANCH_INDEX,
	checkJsonErrorField,
	DEFAULT_FAILURE_TOKENS,
	DEFAULT_NO_TOKENS,
	DEFAULT_UNKNOWN_TOKENS,
	DEFAULT_YES_TOKENS,
	evaluateClassifyMode,
	evaluateFilterValue,
	evaluateIfFourWayMode,
	evaluateRulesMode,
	evaluateSchemaMode,
	getByPath,
} from '../nodes/FoxSchemaMultiConditions/conditionEngine';

function makeFilter(
	leftValue: string | number | boolean,
	operation: string,
	rightValue: string | number | boolean,
	type: 'string' | 'number' | 'boolean' = 'string',
	combinator: 'and' | 'or' = 'and',
): FilterValue {
	return {
		options: {
			caseSensitive: true,
			leftValue: '',
			typeValidation: 'loose',
			version: 2,
		},
		combinator,
		conditions: [
			{
				id: 'cond-1',
				leftValue,
				operator: { type, operation },
				rightValue,
			},
		],
	};
}

function emptyFilter(): FilterValue {
	return {
		options: {
			caseSensitive: true,
			leftValue: '',
			typeValidation: 'loose',
			version: 2,
		},
		combinator: 'and',
		conditions: [],
	};
}

describe('getByPath', () => {
	it('resolves nested dot and array bracket paths', () => {
		const obj = { data: { items: [{ status: 'yes' }] } };
		assert.deepEqual(getByPath(obj, 'data.items[0].status'), { found: true, value: 'yes' });
		assert.deepEqual(getByPath(obj, 'data.items[2].status'), { found: false, value: undefined });
		assert.deepEqual(getByPath(obj, 'data.missing'), { found: false, value: undefined });
	});
});

describe('evaluateFilterValue', () => {
	it('returns null when conditions array is empty (avoids [].every() returning true)', () => {
		assert.equal(evaluateFilterValue(emptyFilter(), 0), null);
		assert.equal(evaluateFilterValue(undefined, 0), null);
	});

	it('evaluates real FilterValue conditions via n8n-workflow executeFilter', () => {
		assert.equal(evaluateFilterValue(makeFilter('approved', 'equals', 'approved'), 0), true);
		assert.equal(evaluateFilterValue(makeFilter('denied', 'equals', 'approved'), 0), false);
	});
});

describe('evaluateRulesMode', () => {
	it('routes to yes, no, unknown, failure based on priority and matching filter', () => {
		const yesFilter = makeFilter('yes', 'equals', 'yes');
		const noFilter = makeFilter('yes', 'equals', 'no');
		const unknownFilter = makeFilter('yes', 'equals', 'unknown');
		const failureFilter = makeFilter('yes', 'equals', 'fail');

		assert.equal(
			evaluateRulesMode({
				itemIndex: 0,
				evaluationOrder: 'failure_unknown_yes_no',
				fallbackBranch: 'unknown',
				yesConditions: yesFilter,
				noConditions: noFilter,
				unknownConditions: unknownFilter,
				failureConditions: failureFilter,
			}).branch,
			'yes',
		);

		assert.equal(
			evaluateRulesMode({
				itemIndex: 0,
				evaluationOrder: 'failure_unknown_yes_no',
				fallbackBranch: 'unknown',
				yesConditions: yesFilter,
				failureConditions: makeFilter('err', 'equals', 'err'),
			}).branch,
			'failure',
		);

		assert.equal(
			evaluateRulesMode({
				itemIndex: 0,
				evaluationOrder: 'yes_no_unknown_failure',
				fallbackBranch: 'unknown',
				yesConditions: yesFilter,
				failureConditions: makeFilter('err', 'equals', 'err'),
			}).branch,
			'yes',
		);
	});

	it('falls back to configured branch when no filters match or filters are empty', () => {
		const result = evaluateRulesMode({
			itemIndex: 0,
			evaluationOrder: 'failure_unknown_yes_no',
			fallbackBranch: 'no',
			yesConditions: makeFilter('maybe', 'equals', 'yes'),
			noConditions: emptyFilter(),
			unknownConditions: emptyFilter(),
			failureConditions: emptyFilter(),
		});
		assert.equal(result.branch, 'no');
		assert.equal(result.matchedRule, 'fallback');
	});
});

describe('evaluateClassifyMode', () => {
	const baseTokens = {
		yes: DEFAULT_YES_TOKENS,
		no: DEFAULT_NO_TOKENS,
		unknown: DEFAULT_UNKNOWN_TOKENS,
		failure: DEFAULT_FAILURE_TOKENS,
	};

	it('classifies booleans, yes/no/unknown/unknow/failure tokens accurately', () => {
		const cases: Array<[unknown, string]> = [
			[true, 'yes'],
			['YES', 'yes'],
			[1, 'yes'],
			[false, 'no'],
			['No', 'no'],
			['rejected', 'no'],
			['unknown', 'unknown'],
			['unknow', 'unknown'],
			['N/A', 'unknown'],
			[null, 'unknown'],
			[undefined, 'unknown'],
			['', 'unknown'],
			['failed', 'failure'],
			['ERROR', 'failure'],
			['timeout', 'failure'],
			[new Error('boom'), 'failure'],
			[{ error: 'bad gateway' }, 'failure'],
		];

		for (const [inputValue, expectedBranch] of cases) {
			const res = evaluateClassifyMode({
				json: {},
				valueSource: 'expression',
				inputValue,
				fieldPath: '',
				caseSensitive: false,
				treatEmptyAsUnknown: true,
				classifyHttpStatus: false,
				evaluationOrder: 'failure_unknown_yes_no',
				unmatchedRoute: 'unknown',
				tokens: baseTokens,
			});
			assert.equal(res.branch, expectedBranch, `Failed for input: ${String(inputValue)}`);
		}
	});

	it('supports fieldPath lookup and treats missing paths as unknown', () => {
		const resFound = evaluateClassifyMode({
			json: { result: { state: 'approved' } },
			valueSource: 'fieldPath',
			inputValue: undefined,
			fieldPath: 'result.state',
			caseSensitive: false,
			treatEmptyAsUnknown: true,
			classifyHttpStatus: false,
			evaluationOrder: 'failure_unknown_yes_no',
			unmatchedRoute: 'no',
			tokens: baseTokens,
		});
		assert.equal(resFound.branch, 'yes');

		const resMissing = evaluateClassifyMode({
			json: { result: {} },
			valueSource: 'fieldPath',
			inputValue: undefined,
			fieldPath: 'result.state',
			caseSensitive: false,
			treatEmptyAsUnknown: true,
			classifyHttpStatus: false,
			evaluationOrder: 'failure_unknown_yes_no',
			unmatchedRoute: 'no',
			tokens: baseTokens,
		});
		assert.equal(resMissing.branch, 'unknown');
		assert.equal(resMissing.matchedRule, 'missingField');
	});

	it('classifies HTTP status codes when enabled', () => {
		const okRes = evaluateClassifyMode({
			json: {},
			valueSource: 'expression',
			inputValue: 201,
			fieldPath: '',
			caseSensitive: false,
			treatEmptyAsUnknown: true,
			classifyHttpStatus: true,
			evaluationOrder: 'failure_unknown_yes_no',
			unmatchedRoute: 'unknown',
			tokens: baseTokens,
		});
		assert.equal(okRes.branch, 'yes');

		const errRes = evaluateClassifyMode({
			json: {},
			valueSource: 'expression',
			inputValue: 503,
			fieldPath: '',
			caseSensitive: false,
			treatEmptyAsUnknown: true,
			classifyHttpStatus: true,
			evaluationOrder: 'failure_unknown_yes_no',
			unmatchedRoute: 'unknown',
			tokens: baseTokens,
		});
		assert.equal(errRes.branch, 'failure');
	});
});

describe('evaluateSchemaMode', () => {
	it('routes valid schema + matching pass condition to yes, non-matching to no', () => {
		const yesRes = evaluateSchemaMode({
			json: { user: { email: 'a@b.com' }, score: 90, tags: ['pro'] },
			itemIndex: 0,
			requiredFields: [
				{
					fieldPath: 'user.email',
					expectedType: 'string',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
				{
					fieldPath: 'score',
					expectedType: 'number',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
				{
					fieldPath: 'tags',
					expectedType: 'array',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
			],
			schemaPassConditions: makeFilter(90, 'gte', 80, 'number'),
		});
		assert.equal(yesRes.branch, 'yes');

		const noRes = evaluateSchemaMode({
			json: { user: { email: 'a@b.com' }, score: 50, tags: ['pro'] },
			itemIndex: 0,
			requiredFields: [
				{
					fieldPath: 'user.email',
					expectedType: 'string',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
			],
			schemaPassConditions: makeFilter(50, 'gte', 80, 'number'),
		});
		assert.equal(noRes.branch, 'no');
	});

	it('routes missing fields to unknown and type mismatches to failure', () => {
		const missingRes = evaluateSchemaMode({
			json: { user: {} },
			itemIndex: 0,
			requiredFields: [
				{
					fieldPath: 'user.email',
					expectedType: 'string',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
			],
		});
		assert.equal(missingRes.branch, 'unknown');

		const mismatchRes = evaluateSchemaMode({
			json: { count: 'not-a-number' },
			itemIndex: 0,
			requiredFields: [
				{
					fieldPath: 'count',
					expectedType: 'number',
					allowEmpty: false,
					missingBehavior: 'unknown',
					typeMismatchBehavior: 'failure',
				},
			],
		});
		assert.equal(mismatchRes.branch, 'failure');
	});
});

describe('checkJsonErrorField and BRANCH_INDEX', () => {
	it('maps branches to 0..3 and detects truthy error fields', () => {
		assert.deepEqual(BRANCH_INDEX, { yes: 0, no: 1, unknown: 2, failure: 3 });
		assert.equal(checkJsonErrorField({ error: null }, 'error').hasError, false);
		assert.equal(checkJsonErrorField({ error: 'failed' }, 'error').hasError, true);
	});
});

describe('evaluateIfFourWayMode', () => {
	const baseOpts = {
		itemIndex: 0,
		unknownOnNullOrEmpty: true,
		treatEmptyStringAsUnknown: true,
		detectFailureValues: true,
		routeErrorsToFailure: true,
		unknownValues: DEFAULT_UNKNOWN_TOKENS,
		failureValues: DEFAULT_FAILURE_TOKENS,
	};

	it('routes true -> yes, false -> no, null/empty/unknow -> unknown, failure token / strict type error -> failure', () => {
		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('active', 'equals', 'active'),
			}).branch,
			'yes',
		);

		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('inactive', 'equals', 'active'),
			}).branch,
			'no',
		);

		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter(null as unknown as string, 'equals', 'active'),
			}).branch,
			'unknown',
		);

		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('', 'equals', 'active'),
			}).branch,
			'unknown',
		);

		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('unknow', 'equals', 'active'),
			}).branch,
			'unknown',
		);

		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('failed', 'equals', 'active'),
			}).branch,
			'failure',
		);

		// Strict FilterError (non-numeric string compared as number) routes to failure
		const strictNumberFilter: FilterValue = {
			options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
			combinator: 'and',
			conditions: [
				{
					id: 'c-strict',
					leftValue: 'not-a-number',
					operator: { type: 'number', operation: 'gte' },
					rightValue: 10,
				},
			],
		};
		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: strictNumberFilter,
			}).branch,
			'failure',
		);
	});

	it('respects explicit comparison against failure/unknown tokens and existence operators', () => {
		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: makeFilter('error', 'equals', 'error'),
			}).branch,
			'yes',
		);

		const existsFilter: FilterValue = {
			options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
			combinator: 'and',
			conditions: [
				{
					id: 'c-exists',
					leftValue: null as unknown as string,
					operator: { type: 'any', operation: 'notExists', singleValue: true },
					rightValue: '',
				},
			],
		};
		assert.equal(
			evaluateIfFourWayMode({
				...baseOpts,
				conditions: existsFilter,
			}).branch,
			'yes',
		);
	});

	it('applies Kleene AND/OR logic with unknown values', () => {
		const andFalseAndUnknown: FilterValue = {
			options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
			combinator: 'and',
			conditions: [
				{
					id: 'c1',
					leftValue: 'inactive',
					operator: { type: 'string', operation: 'equals' },
					rightValue: 'active',
				},
				{
					id: 'c2',
					leftValue: null as unknown as string,
					operator: { type: 'string', operation: 'equals' },
					rightValue: 'ok',
				},
			],
		};
		assert.equal(evaluateIfFourWayMode({ ...baseOpts, conditions: andFalseAndUnknown }).branch, 'no');

		const orTrueAndUnknown: FilterValue = {
			...andFalseAndUnknown,
			combinator: 'or',
			conditions: [
				{
					id: 'c1',
					leftValue: 'active',
					operator: { type: 'string', operation: 'equals' },
					rightValue: 'active',
				},
				andFalseAndUnknown.conditions[1],
			],
		};
		assert.equal(evaluateIfFourWayMode({ ...baseOpts, conditions: orTrueAndUnknown }).branch, 'yes');
	});
});
