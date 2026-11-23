import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { IExecuteFunctions, INode, INodeExecutionData } from 'n8n-workflow';
import type { FoxSchemaMultiConditions as FoxSchemaMultiConditionsType } from '../nodes/FoxSchemaMultiConditions/FoxSchemaMultiConditions.node';

const require = createRequire(import.meta.url);
const { FoxSchemaMultiConditions, configuredOutputs } = require(
	'../dist/nodes/FoxSchemaMultiConditions/FoxSchemaMultiConditions.node.js',
) as {
	FoxSchemaMultiConditions: typeof FoxSchemaMultiConditionsType;
	configuredOutputs: (params: Record<string, unknown>) => Array<{ type: string; displayName: string }>;
};

function createMockExecuteContext(
	items: INodeExecutionData[],
	getParam: (name: string, itemIndex: number, fallback?: unknown) => unknown,
): IExecuteFunctions {
	const node: INode = {
		id: 'node-1',
		name: 'Fox Schema Multi Conditions',
		type: 'n8n-nodes-fox-schema-multi-conditions.foxSchemaMultiConditions',
		typeVersion: 1,
		position: [0, 0],
		parameters: {},
	};

	return {
		getInputData: () => items,
		getNode: () => node,
		getNodeParameter: (name: string, itemIndex: number, fallback?: unknown) => {
			const val = getParam(name, itemIndex, fallback);
			return val === undefined ? fallback : val;
		},
	} as unknown as IExecuteFunctions;
}

describe('FoxSchemaMultiConditions.execute', () => {
	it('splits a multi-item batch across Yes, No, Unknown, and Failure outputs with pairedItem', async () => {
		const node = new FoxSchemaMultiConditions();
		const items: INodeExecutionData[] = [
			{ json: { status: 'yes' }, binary: { file: { data: 'abc', mimeType: 'text/plain' } } },
			{ json: { status: 'false' } },
			{ json: { status: 'unknow' } },
			{ json: { status: 'failed' } },
		];

		const ctx = createMockExecuteContext(items, (name, idx) => {
			if (name === 'mode') return 'classify';
			if (name === 'valueSource') return 'fieldPath';
			if (name === 'fieldPath') return 'status';
			if (name === 'unmatchedClassifyRoute') return 'unknown';
			if (name === 'options') return { includeEvaluationMeta: true };
			if (idx < 0) return undefined;
			return undefined;
		});

		const [yesOut, noOut, unknownOut, failureOut] = await node.execute.call(ctx);

		assert.equal(yesOut.length, 1);
		assert.equal(noOut.length, 1);
		assert.equal(unknownOut.length, 1);
		assert.equal(failureOut.length, 1);

		assert.deepEqual(yesOut[0].pairedItem, { item: 0 });
		assert.ok(yesOut[0].binary?.file);
		assert.equal((yesOut[0].json._condition as { branch: string }).branch, 'yes');
		// Input json should remain unmutated
		assert.equal(items[0].json._condition, undefined);

		assert.deepEqual(noOut[0].pairedItem, { item: 1 });
		assert.deepEqual(unknownOut[0].pairedItem, { item: 2 });
		assert.deepEqual(failureOut[0].pairedItem, { item: 3 });
	});

	it('routes runtime evaluation errors to Failure when routeErrorsToFailure is true, and throws when false', async () => {
		const node = new FoxSchemaMultiConditions();
		const items: INodeExecutionData[] = [{ json: { status: 'ok' } }];

		const ctxCatch = createMockExecuteContext(items, (name) => {
			if (name === 'mode') return 'classify';
			if (name === 'valueSource') return 'expression';
			if (name === 'inputValue') {
				throw new Error('Expression evaluation exploded');
			}
			if (name === 'options') {
				return { routeErrorsToFailure: true, includeEvaluationMeta: true };
			}
			return undefined;
		});

		const [yesOut, noOut, unknownOut, failureOut] = await node.execute.call(ctxCatch);
		assert.equal(yesOut.length, 0);
		assert.equal(noOut.length, 0);
		assert.equal(unknownOut.length, 0);
		assert.equal(failureOut.length, 1);
		assert.equal(
			(failureOut[0].json._condition as { error: string }).error,
			'Expression evaluation exploded',
		);

		const ctxThrow = createMockExecuteContext(items, (name) => {
			if (name === 'mode') return 'classify';
			if (name === 'valueSource') return 'expression';
			if (name === 'inputValue') {
				throw new Error('Expression evaluation exploded');
			}
			if (name === 'options') {
				return { routeErrorsToFailure: false };
			}
			return undefined;
		});

		await assert.rejects(() => node.execute.call(ctxThrow), /Expression evaluation exploded/);
	});

	it('routes items with truthy error field to Failure when detectErrorField is enabled', async () => {
		const node = new FoxSchemaMultiConditions();
		const items: INodeExecutionData[] = [{ json: { status: 'yes', error: 'Upstream HTTP 500' } }];

		const ctx = createMockExecuteContext(items, (name) => {
			if (name === 'mode') return 'classify';
			if (name === 'valueSource') return 'fieldPath';
			if (name === 'fieldPath') return 'status';
			if (name === 'options') return { detectErrorField: true };
			return undefined;
		});

		const [yesOut, , , failureOut] = await node.execute.call(ctx);
		assert.equal(yesOut.length, 0);
		assert.equal(failureOut.length, 1);
	});

	it('defaults to ifFourWay mode and routes a single condition across Yes, No, Unknown, and Failure', async () => {
		const node = new FoxSchemaMultiConditions();
		const items: INodeExecutionData[] = [
			{ json: { status: 'approved' } },
			{ json: { status: 'rejected' } },
			{ json: { status: null } },
			{ json: { status: 'timeout' } },
		];

		const ctx = createMockExecuteContext(items, (name, idx) => {
			if (name === 'mode') return 'ifFourWay';
			if (name === 'conditions') {
				return {
					options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
					combinator: 'and',
					conditions: [
						{
							id: 'c-if',
							leftValue: items[idx].json.status,
							operator: { type: 'string', operation: 'equals' },
							rightValue: 'approved',
						},
					],
				};
			}
			return undefined;
		});

		const [yesOut, noOut, unknownOut, failureOut] = await node.execute.call(ctx);
		assert.equal(yesOut.length, 1);
		assert.equal(noOut.length, 1);
		assert.equal(unknownOut.length, 1);
		assert.equal(failureOut.length, 1);
		assert.deepEqual(yesOut[0].pairedItem, { item: 0 });
		assert.deepEqual(noOut[0].pairedItem, { item: 1 });
		assert.deepEqual(unknownOut[0].pairedItem, { item: 2 });
		assert.deepEqual(failureOut[0].pairedItem, { item: 3 });
	});

	it('supports dynamic outputLabels and custom unknown/failure keyword overrides', async () => {
		assert.deepEqual(configuredOutputs({}), [
			{ type: 'main', displayName: 'Yes' },
			{ type: 'main', displayName: 'No' },
			{ type: 'main', displayName: 'Unknown' },
			{ type: 'main', displayName: 'Failure' },
		]);

		assert.deepEqual(
			configuredOutputs({
				outputLabels: {
					yesLabel: 'Approved',
					noLabel: 'Rejected',
					unknownLabel: 'Pending',
					failureLabel: 'Error',
				},
			}),
			[
				{ type: 'main', displayName: 'Approved' },
				{ type: 'main', displayName: 'Rejected' },
				{ type: 'main', displayName: 'Pending' },
				{ type: 'main', displayName: 'Error' },
			],
		);

		const node = new FoxSchemaMultiConditions();
		const items: INodeExecutionData[] = [
			{ json: { state: 'go' } },
			{ json: { state: 'halt' } },
			{ json: { state: 'awaiting_review' } },
			{ json: { state: 'crashed_hard' } },
		];

		const ctx = createMockExecuteContext(items, (name, idx) => {
			if (name === 'mode') return 'ifFourWay';
			if (name === 'outputLabels') {
				return {
					yesLabel: 'Proceed',
					noLabel: 'Stop',
					unknownLabel: 'Review',
					failureLabel: 'DLQ',
				};
			}
			if (name === 'options') {
				return {
					includeEvaluationMeta: true,
					unknownValuesOverride: 'awaiting_review',
					failureValuesOverride: 'crashed_hard',
				};
			}
			if (name === 'conditions') {
				return {
					options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
					combinator: 'and',
					conditions: [
						{
							id: 'c-dyn',
							leftValue: items[idx].json.state,
							operator: { type: 'string', operation: 'equals' },
							rightValue: 'go',
						},
					],
				};
			}
			return undefined;
		});

		const [yesOut, noOut, unknownOut, failureOut] = await node.execute.call(ctx);
		assert.equal((yesOut[0].json._condition as { label: string }).label, 'Proceed');
		assert.equal((noOut[0].json._condition as { label: string }).label, 'Stop');
		assert.equal((unknownOut[0].json._condition as { label: string }).label, 'Review');
		assert.equal((failureOut[0].json._condition as { label: string }).label, 'DLQ');
	});
});
