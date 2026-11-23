import {
	type FilterValue,
	type IDataObject,
	type IExecuteFunctions,
	type INodeExecutionData,
	type INodeOutputConfiguration,
	type INodeParameters,
	type INodeType,
	type INodeTypeDescription,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';

import {
	BRANCH_INDEX,
	checkJsonErrorField,
	type ConditionBranch,
	type ConditionMode,
	DEFAULT_FAILURE_TOKENS,
	DEFAULT_NO_TOKENS,
	DEFAULT_UNKNOWN_TOKENS,
	DEFAULT_YES_TOKENS,
	evaluateClassifyMode,
	evaluateIfFourWayMode,
	evaluateRulesMode,
	evaluateSchemaMode,
	type EvaluationOrder,
	type EvaluationResult,
	type ExpectedFieldType,
	type SchemaFieldRule,
} from './conditionEngine';

const DEFAULT_FILTER_VALUE: FilterValue = {
	options: {
		caseSensitive: true,
		leftValue: '',
		typeValidation: 'loose',
		version: 2,
	},
	conditions: [],
	combinator: 'and',
};

export function configuredOutputs(parameters: INodeParameters): INodeOutputConfiguration[] {
	const labels = (parameters.outputLabels ?? {}) as Record<string, unknown>;
	const pick = (key: string, fallback: string): string =>
		typeof labels[key] === 'string' && labels[key].trim() ? labels[key].trim() : fallback;
	return [
		{ type: 'main', displayName: pick('yesLabel', 'Yes') },
		{ type: 'main', displayName: pick('noLabel', 'No') },
		{ type: 'main', displayName: pick('unknownLabel', 'Unknown') },
		{ type: 'main', displayName: pick('failureLabel', 'Failure') },
	];
}

function createFilterProperty(
	displayName: string,
	name: string,
	description: string,
	modes: ConditionMode[],
): INodeTypeDescription['properties'][number] {
	return {
		displayName,
		name,
		type: 'filter',
		default: DEFAULT_FILTER_VALUE,
		description,
		displayOptions: {
			show: {
				mode: modes,
			},
		},
		typeOptions: {
			filter: {
				caseSensitive: '={{!$parameter.options?.ignoreCase}}',
				typeValidation: '={{$parameter.options?.looseTypeValidation ? "loose" : "strict"}}',
				version: 2,
			},
		},
	};
}

export class FoxSchemaMultiConditions implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Fox Schema Multi Conditions',
		name: 'foxSchemaMultiConditions',
		icon: {
			light: 'file:foxMultiConditions.svg',
			dark: 'file:foxMultiConditions.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["mode"]}}',
		description:
			'Route items across four outputs (Yes, No, Unknown, Failure) using visual rules, value classification, or schema checks',
		documentationUrl: 'https://github.com/tedious-code/n8n-nodes-fox-schema-multi-conditions',
		defaults: {
			name: 'Fox Schema Multi Conditions',
		},
		codex: {
			categories: ['Development', 'Utility'],
			resources: {
				primaryDocumentation: [
					{
						url: 'https://github.com/tedious-code/n8n-nodes-fox-schema-multi-conditions',
					},
				],
			},
			alias: ['if', 'switch', 'condition', 'conditions', 'yes no unknown failure', 'foxschema'],
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: `={{(${configuredOutputs})($parameter)}}`,
		properties: [
			{
				displayName: 'Mode',
				name: 'mode',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'If (4-Way Single Condition)',
						value: 'ifFourWay',
						description: 'Evaluate one condition block and auto-route into Yes, No, Unknown (null/missing), and Failure (errors)',
					},
					{
						name: 'Multi-Condition Rules (Switch-Style)',
						value: 'rules',
						description: 'Evaluate dedicated visual condition builders for Yes, No, Unknown, and Failure',
					},
					{
						name: 'Schema & Field Check',
						value: 'schema',
						description: 'Validate required JSON fields and types before routing to Yes, No, Unknown, or Failure',
					},
					{
						name: 'Value / Status Classification',
						value: 'classify',
						description: 'Classify a single field or expression into Yes, No, Unknown, or Failure',
					},
				],
				default: 'ifFourWay',
				description: 'How items are evaluated into the four output branches',
			},

			// --- Mode: ifFourWay ---
			createFilterProperty(
				'Conditions',
				'conditions',
				'Evaluate one condition block like the If node: true -> Yes, false -> No, null/missing/unknown -> Unknown, errors/failure -> Failure',
				['ifFourWay'],
			),

			// --- Mode: rules ---
			createFilterProperty(
				'Yes Conditions',
				'yesConditions',
				'Items matching these conditions are routed to the Yes output',
				['rules'],
			),
			createFilterProperty(
				'No Conditions',
				'noConditions',
				'Optional conditions for routing items to the No output (if empty, use Unmatched Item Route)',
				['rules'],
			),
			createFilterProperty(
				'Unknown Conditions',
				'unknownConditions',
				'Optional conditions for routing indeterminate or missing items to the Unknown output',
				['rules'],
			),
			createFilterProperty(
				'Failure Conditions',
				'failureConditions',
				'Optional conditions for routing errored or invalid items to the Failure output',
				['rules'],
			),
			{
				displayName: 'Unmatched Item Route',
				name: 'fallbackBranch',
				type: 'options',
				displayOptions: {
					show: {
						mode: ['rules'],
					},
				},
				options: [
					{
						name: 'Failure',
						value: 'failure',
					},
					{
						name: 'No',
						value: 'no',
					},
					{
						name: 'Unknown',
						value: 'unknown',
					},
				],
				default: 'unknown',
				description: 'Where to route items when none of the configured condition groups match',
			},

			// --- Mode: classify ---
			{
				displayName: 'Value Source',
				name: 'valueSource',
				type: 'options',
				displayOptions: {
					show: {
						mode: ['classify'],
					},
				},
				options: [
					{
						name: 'Expression or Direct Value',
						value: 'expression',
						description: 'Evaluate an n8n expression or direct input value',
					},
					{
						name: 'JSON Field Path',
						value: 'fieldPath',
						description: 'Look up a dot/bracket path in the incoming JSON (e.g. data.result.status)',
					},
				],
				default: 'expression',
			},
			{
				displayName: 'Input Value',
				name: 'inputValue',
				type: 'string',
				default: '={{ $json.status }}',
				placeholder: '={{ $json.status }}',
				description: 'Value or expression to classify into Yes, No, Unknown, or Failure',
				displayOptions: {
					show: {
						mode: ['classify'],
						valueSource: ['expression'],
					},
				},
			},
			{
				displayName: 'Field Path',
				name: 'fieldPath',
				type: 'string',
				default: 'status',
				placeholder: 'data.status',
				description: 'Dot/bracket path in the incoming JSON item; missing paths route to Unknown',
				displayOptions: {
					show: {
						mode: ['classify'],
						valueSource: ['fieldPath'],
					},
				},
			},
			{
				displayName: 'Unrecognized Value Route',
				name: 'unmatchedClassifyRoute',
				type: 'options',
				displayOptions: {
					show: {
						mode: ['classify'],
					},
				},
				options: [
					{
						name: 'Failure',
						value: 'failure',
					},
					{
						name: 'No',
						value: 'no',
					},
					{
						name: 'Unknown',
						value: 'unknown',
					},
				],
				default: 'unknown',
				description: 'Where to route non-empty values that do not match any configured token list',
			},
			{
				displayName: 'Classification Keywords',
				name: 'classificationValues',
				type: 'collection',
				placeholder: 'Customize Keywords',
				default: {},
				displayOptions: {
					show: {
						mode: ['classify'],
					},
				},
				options: [
					{
						displayName: 'Failure Values',
						name: 'failureValues',
						type: 'string',
						default: DEFAULT_FAILURE_TOKENS,
						description: 'Comma-separated values classified as Failure',
					},
					{
						displayName: 'No Values',
						name: 'noValues',
						type: 'string',
						default: DEFAULT_NO_TOKENS,
						description: 'Comma-separated values classified as No',
					},
					{
						displayName: 'Unknown Values',
						name: 'unknownValues',
						type: 'string',
						default: DEFAULT_UNKNOWN_TOKENS,
						description: 'Comma-separated values classified as Unknown',
					},
					{
						displayName: 'Yes Values',
						name: 'yesValues',
						type: 'string',
						default: DEFAULT_YES_TOKENS,
						description: 'Comma-separated values classified as Yes',
					},
				],
			},

			// --- Mode: schema ---
			{
				displayName: 'Required Fields',
				name: 'requiredFields',
				type: 'fixedCollection',
				typeOptions: {
					multipleValues: true,
				},
				placeholder: 'Add Field Rule',
				default: {
					fields: [],
				},
				displayOptions: {
					show: {
						mode: ['schema'],
					},
				},
				options: [
					{
						displayName: 'Field',
						name: 'fields',
						values: [
							{
								displayName: 'Allow Empty',
								name: 'allowEmpty',
								type: 'boolean',
								default: false,
								description: 'Whether empty strings, arrays, or objects satisfy the presence check',
							},
							{
								displayName: 'Expected Type',
								name: 'expectedType',
								type: 'options',
								options: [
									{ name: 'Any', value: 'any' },
									{ name: 'Array', value: 'array' },
									{ name: 'Boolean', value: 'boolean' },
									{ name: 'Number', value: 'number' },
									{ name: 'Object', value: 'object' },
									{ name: 'String', value: 'string' },
								],
								default: 'any',
								description: 'Expected JSON value type for this field',
							},
							{
								displayName: 'Field Path',
								name: 'fieldPath',
								type: 'string',
								default: '',
								placeholder: 'user.email',
								description: 'Dot/bracket path in the incoming JSON item to validate',
							},
							{
								displayName: 'On Missing / Empty',
								name: 'missingBehavior',
								type: 'options',
								options: [
									{ name: 'Route to Failure', value: 'failure' },
									{ name: 'Route to Unknown', value: 'unknown' },
								],
								default: 'unknown',
								description: 'Branch to route to when the field is missing, null, or empty',
							},
							{
								displayName: 'On Type Mismatch',
								name: 'typeMismatchBehavior',
								type: 'options',
								options: [
									{ name: 'Route to Failure', value: 'failure' },
									{ name: 'Route to Unknown', value: 'unknown' },
								],
								default: 'failure',
								description: 'Branch to route to when the field type does not match Expected Type',
							},
						],
					},
				],
			},
			createFilterProperty(
				'Pass Conditions (Optional)',
				'schemaPassConditions',
				'Optional conditions evaluated after required fields pass: match routes to Yes, non-match routes to No',
				['schema'],
			),

			// --- Shared Output Labels ---
			{
				displayName: 'Output Labels',
				name: 'outputLabels',
				type: 'collection',
				placeholder: 'Rename Outputs (Yes / No / Unknown / Failure)',
				default: {},
				description: 'Customize the four output branch labels (for example: Approved, Rejected, Pending, Error)',
				options: [
					{
						displayName: 'Failure Output Label',
						name: 'failureLabel',
						type: 'string',
						default: 'Failure',
						placeholder: 'Error',
						description: 'Custom display name for the Failure output branch (index 3)',
					},
					{
						displayName: 'No Output Label',
						name: 'noLabel',
						type: 'string',
						default: 'No',
						placeholder: 'Rejected',
						description: 'Custom display name for the No output branch (index 1)',
					},
					{
						displayName: 'Unknown Output Label',
						name: 'unknownLabel',
						type: 'string',
						default: 'Unknown',
						placeholder: 'Pending',
						description: 'Custom display name for the Unknown output branch (index 2)',
					},
					{
						displayName: 'Yes Output Label',
						name: 'yesLabel',
						type: 'string',
						default: 'Yes',
						placeholder: 'Approved',
						description: 'Custom display name for the Yes output branch (index 0)',
					},
				],
			},

			// --- Shared Options ---
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Case Sensitive Values',
						name: 'caseSensitiveValues',
						type: 'boolean',
						default: false,
						description: 'Whether value matching in Value Classification mode is case-sensitive',
					},
					{
						displayName: 'Classify HTTP Status Codes',
						name: 'classifyHttpStatus',
						type: 'boolean',
						default: false,
						description: 'Whether 2xx status numbers route to Yes and 4xx/5xx route to Failure in Classification mode',
					},
					{
						displayName: 'Detect Failure Keywords (If 4-Way)',
						name: 'detectFailureValues',
						type: 'boolean',
						default: true,
						description: 'Whether failure keywords (e.g. error, failed, timeout) or Error objects on the checked value route to Failure in If 4-Way mode',
					},
					{
						displayName: 'Error Field Path',
						name: 'errorFieldPath',
						type: 'string',
						default: 'error',
						description: 'Dot/bracket path checked when "Treat Error Field as Failure" is enabled',
					},
					{
						displayName: 'Evaluation Priority',
						name: 'evaluationOrder',
						type: 'options',
						options: [
							{
								name: 'Failure -> Unknown -> Yes -> No',
								value: 'failure_unknown_yes_no',
							},
							{
								name: 'Failure -> Yes -> No -> Unknown',
								value: 'failure_yes_no_unknown',
							},
							{
								name: 'Yes -> No -> Unknown -> Failure',
								value: 'yes_no_unknown_failure',
							},
						],
						default: 'failure_unknown_yes_no',
						description: 'Order in which branch rules or tokens are checked when multiple could match',
					},
					{
						displayName: 'Failure Keywords (If 4-Way)',
						name: 'failureValuesOverride',
						type: 'string',
						default: DEFAULT_FAILURE_TOKENS,
						description: 'Comma-separated values treated as Failure in If 4-Way mode',
					},
					{
						displayName: 'Ignore Case (Filter Rules)',
						name: 'ignoreCase',
						type: 'boolean',
						default: false,
						description: 'Whether string comparisons in Filter builders ignore letter case',
					},
					{
						displayName: 'Include Evaluation Metadata',
						name: 'includeEvaluationMeta',
						type: 'boolean',
						default: false,
						description: 'Whether to attach branch and reason metadata to each output item',
					},
					{
						displayName: 'Loose Type Validation',
						name: 'looseTypeValidation',
						type: 'boolean',
						default: true,
						description: 'Whether Filter builders convert types automatically when comparing values',
					},
					{
						displayName: 'Metadata Property Name',
						name: 'metaPropertyName',
						type: 'string',
						default: '_condition',
						description: 'Property name used when Include Evaluation Metadata is enabled',
					},
					{
						displayName: 'Route Evaluation Errors to Failure',
						name: 'routeErrorsToFailure',
						type: 'boolean',
						default: true,
						description: 'Whether runtime expression or filter errors route the item to Failure instead of failing the workflow',
					},
					{
						displayName: 'Treat Empty String as Unknown (If 4-Way)',
						name: 'treatEmptyStringAsUnknown',
						type: 'boolean',
						default: true,
						description: 'Whether empty strings in the checked value route to Unknown in If 4-Way mode',
					},
					{
						displayName: 'Treat Empty/Null as Unknown',
						name: 'treatEmptyAsUnknown',
						type: 'boolean',
						default: true,
						description: 'Whether null, undefined, or empty values route to Unknown in Value Classification mode',
					},
					{
						displayName: 'Treat Error Field as Failure',
						name: 'detectErrorField',
						type: 'boolean',
						default: false,
						description: 'Whether a truthy error field on the incoming JSON routes the item immediately to Failure',
					},
					{
						displayName: 'Treat Missing/Null as Unknown (If 4-Way)',
						name: 'unknownOnNullOrEmpty',
						type: 'boolean',
						default: true,
						description: 'Whether null, undefined, NaN, or unknown keywords on the checked value route to Unknown in If 4-Way mode',
					},
					{
						displayName: 'Unknown Keywords (If 4-Way)',
						name: 'unknownValuesOverride',
						type: 'string',
						default: DEFAULT_UNKNOWN_TOKENS,
						description: 'Comma-separated values treated as Unknown in If 4-Way mode',
					},
				],
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const outputs: [
			INodeExecutionData[],
			INodeExecutionData[],
			INodeExecutionData[],
			INodeExecutionData[],
		] = [[], [], [], []];

		for (let i = 0; i < items.length; i++) {
			const item = items[i];
			const mode = this.getNodeParameter('mode', i, 'ifFourWay') as ConditionMode;
			const options = (this.getNodeParameter('options', i, {}) ?? {}) as IDataObject;

			const routeErrorsToFailure = options.routeErrorsToFailure !== false;
			const detectErrorField = options.detectErrorField === true;
			const errorFieldPath =
				typeof options.errorFieldPath === 'string' && options.errorFieldPath.trim()
					? options.errorFieldPath
					: 'error';
			const evaluationOrder = (options.evaluationOrder as EvaluationOrder) || 'failure_unknown_yes_no';
			const includeEvaluationMeta = options.includeEvaluationMeta === true;
			const metaPropertyName =
				typeof options.metaPropertyName === 'string' && options.metaPropertyName.trim()
					? options.metaPropertyName.trim()
					: '_condition';

			let result: EvaluationResult;

			try {
				if (detectErrorField) {
					const errorCheck = checkJsonErrorField(item.json, errorFieldPath);
					if (errorCheck.hasError) {
						result = {
							branch: 'failure',
							matchedRule: 'jsonErrorField',
							reason: `Error field "${errorFieldPath}" is present`,
							error: errorCheck.errorMessage,
						};
					} else {
						result = evaluateForMode.call(this, mode, i, item.json, options, evaluationOrder, routeErrorsToFailure);
					}
				} else {
					result = evaluateForMode.call(this, mode, i, item.json, options, evaluationOrder, routeErrorsToFailure);
				}
			} catch (error) {
				if (!routeErrorsToFailure) {
					throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				}
				const message = error instanceof Error ? error.message : String(error);
				result = {
					branch: 'failure',
					matchedRule: 'runtimeError',
					reason: `Evaluation error: ${message}`,
					error: message,
				};
			}

			const outJson: IDataObject = includeEvaluationMeta
				? (() => {
						const labels = (this.getNodeParameter('outputLabels', i, {}) ?? {}) as IDataObject;
						const labelKeyMap: Record<ConditionBranch, [string, string]> = {
							yes: ['yesLabel', 'Yes'],
							no: ['noLabel', 'No'],
							unknown: ['unknownLabel', 'Unknown'],
							failure: ['failureLabel', 'Failure'],
						};
						const [labelKey, defaultLabel] = labelKeyMap[result.branch];
						const rawLabel = labels[labelKey];
						const label =
							typeof rawLabel === 'string' && rawLabel.trim() ? rawLabel.trim() : defaultLabel;
						return {
							...item.json,
							[metaPropertyName]: {
								branch: result.branch,
								label,
								mode,
								reason: result.reason,
								...(result.matchedRule ? { matchedRule: result.matchedRule } : {}),
								...(result.error ? { error: result.error } : {}),
							},
						};
					})()
				: item.json;

			const outItem: INodeExecutionData = {
				json: outJson,
				pairedItem: { item: i },
			};
			if (item.binary !== undefined) {
				outItem.binary = item.binary;
			}

			outputs[BRANCH_INDEX[result.branch]].push(outItem);
		}

		return outputs;
	}
}

function evaluateForMode(
	this: IExecuteFunctions,
	mode: ConditionMode,
	itemIndex: number,
	json: IDataObject,
	options: IDataObject,
	evaluationOrder: EvaluationOrder,
	routeErrorsToFailure: boolean,
): EvaluationResult {
	if (mode === 'ifFourWay') {
		const conditions = this.getNodeParameter('conditions', itemIndex, undefined) as
			| FilterValue
			| undefined;
		return evaluateIfFourWayMode({
			itemIndex,
			conditions,
			unknownOnNullOrEmpty: options.unknownOnNullOrEmpty !== false,
			treatEmptyStringAsUnknown: options.treatEmptyStringAsUnknown !== false,
			detectFailureValues: options.detectFailureValues !== false,
			routeErrorsToFailure,
			unknownValues:
				typeof options.unknownValuesOverride === 'string'
					? options.unknownValuesOverride
					: DEFAULT_UNKNOWN_TOKENS,
			failureValues:
				typeof options.failureValuesOverride === 'string'
					? options.failureValuesOverride
					: DEFAULT_FAILURE_TOKENS,
		});
	}

	if (mode === 'rules') {
		const fallbackBranch = this.getNodeParameter('fallbackBranch', itemIndex, 'unknown') as Exclude<
			ConditionBranch,
			'yes'
		>;
		const yesConditions = this.getNodeParameter('yesConditions', itemIndex, undefined) as
			| FilterValue
			| undefined;
		const noConditions = this.getNodeParameter('noConditions', itemIndex, undefined) as
			| FilterValue
			| undefined;
		const unknownConditions = this.getNodeParameter('unknownConditions', itemIndex, undefined) as
			| FilterValue
			| undefined;
		const failureConditions = this.getNodeParameter('failureConditions', itemIndex, undefined) as
			| FilterValue
			| undefined;

		return evaluateRulesMode({
			itemIndex,
			evaluationOrder,
			fallbackBranch,
			yesConditions,
			noConditions,
			unknownConditions,
			failureConditions,
		});
	}

	if (mode === 'classify') {
		const valueSource = this.getNodeParameter('valueSource', itemIndex, 'expression') as
			| 'expression'
			| 'fieldPath';
		const inputValue =
			valueSource === 'expression'
				? this.getNodeParameter('inputValue', itemIndex, undefined)
				: undefined;
		const fieldPath =
			valueSource === 'fieldPath'
				? (this.getNodeParameter('fieldPath', itemIndex, '') as string)
				: '';
		const unmatchedRoute = this.getNodeParameter(
			'unmatchedClassifyRoute',
			itemIndex,
			'unknown',
		) as Exclude<ConditionBranch, 'yes'>;
		const customValues = (this.getNodeParameter('classificationValues', itemIndex, {}) ??
			{}) as IDataObject;

		return evaluateClassifyMode({
			json,
			valueSource,
			inputValue,
			fieldPath,
			caseSensitive: options.caseSensitiveValues === true,
			treatEmptyAsUnknown: options.treatEmptyAsUnknown !== false,
			classifyHttpStatus: options.classifyHttpStatus === true,
			evaluationOrder,
			unmatchedRoute,
			tokens: {
				yes:
					typeof customValues.yesValues === 'string'
						? customValues.yesValues
						: DEFAULT_YES_TOKENS,
				no:
					typeof customValues.noValues === 'string'
						? customValues.noValues
						: DEFAULT_NO_TOKENS,
				unknown:
					typeof customValues.unknownValues === 'string'
						? customValues.unknownValues
						: DEFAULT_UNKNOWN_TOKENS,
				failure:
					typeof customValues.failureValues === 'string'
						? customValues.failureValues
						: DEFAULT_FAILURE_TOKENS,
			},
		});
	}

	const requiredFieldsParam = (this.getNodeParameter('requiredFields', itemIndex, {}) ??
		{}) as { fields?: Array<Partial<SchemaFieldRule>> };
	const requiredFields: SchemaFieldRule[] = (requiredFieldsParam.fields ?? []).map((rule) => ({
		fieldPath: typeof rule.fieldPath === 'string' ? rule.fieldPath : '',
		expectedType: (rule.expectedType as ExpectedFieldType) ?? 'any',
		allowEmpty: rule.allowEmpty === true,
		missingBehavior: rule.missingBehavior === 'failure' ? 'failure' : 'unknown',
		typeMismatchBehavior: rule.typeMismatchBehavior === 'unknown' ? 'unknown' : 'failure',
	}));
	const schemaPassConditions = this.getNodeParameter(
		'schemaPassConditions',
		itemIndex,
		undefined,
	) as FilterValue | undefined;

	return evaluateSchemaMode({
		json,
		itemIndex,
		requiredFields,
		schemaPassConditions,
	});
}
