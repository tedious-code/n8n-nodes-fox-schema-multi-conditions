#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const pkg = require(path.join(root, 'package.json'));

const failures = [];
const ok = (cond, msg) => {
	if (!cond) failures.push(msg);
	else console.log(`OK  ${msg}`);
};

ok(typeof pkg.name === 'string' && /^(?:@[^/]+\/)?n8n-nodes-/.test(pkg.name), 'package name is n8n-nodes-*');
ok(Array.isArray(pkg.keywords) && pkg.keywords.includes('n8n-community-node-package'), 'has n8n-community-node-package keyword');
ok(pkg.n8n && typeof pkg.n8n === 'object', 'has n8n object');
ok(Number.isInteger(pkg.n8n?.n8nNodesApiVersion) && pkg.n8n.n8nNodesApiVersion > 0, 'n8nNodesApiVersion is positive integer');
ok(Array.isArray(pkg.n8n?.nodes) && pkg.n8n.nodes.length > 0, 'n8n.nodes is non-empty array');
ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'no runtime dependencies');
ok(
	pkg.peerDependencies &&
		Object.keys(pkg.peerDependencies).length === 1 &&
		pkg.peerDependencies['n8n-workflow'] === '*',
	'peerDependencies is only n8n-workflow: *',
);
ok(Array.isArray(pkg.files) && pkg.files.includes('dist'), 'files includes dist');

for (const p of pkg.n8n?.nodes ?? []) {
	ok(typeof p === 'string' && p.startsWith('dist/'), `node path starts with dist/: ${p}`);
	ok(fs.existsSync(path.join(root, p)), `node file exists: ${p}`);
	ok(p.endsWith('.node.js'), `node path ends with .node.js: ${p}`);
	const jsonPath = p.replace(/\.js$/, '.json');
	ok(fs.existsSync(path.join(root, jsonPath)), `codex json exists: ${jsonPath}`);
	const base = path.dirname(path.join(root, p));
	const js = fs.readFileSync(path.join(root, p), 'utf8');
	const iconFiles = [...js.matchAll(/file:([^'"]+\.svg)/g)].map((m) => m[1]);
	for (const iconFile of iconFiles) {
		ok(fs.existsSync(path.join(base, iconFile)), `icon exists next to node: ${iconFile}`);
	}

	try {
		const mod = require(path.join(root, p));
		const exported =
			mod.FoxSchemaMultiConditions ||
			Object.values(mod).find((v) => typeof v === 'function');
		ok(typeof exported === 'function', `exports a node class from ${p}`);
		if (typeof exported === 'function') {
			const instance = new exported();
			ok(!!instance.description?.name, 'node description.name present');
			ok(!!instance.description?.displayName, 'node description.displayName present');
			ok(
				typeof instance.description?.outputs === 'string' &&
					instance.description.outputs.startsWith('={{'),
				'node uses dynamic outputs expression',
			);
			ok(typeof mod.configuredOutputs === 'function', 'exports configuredOutputs helper');
			if (typeof mod.configuredOutputs === 'function') {
				const defaultOuts = mod.configuredOutputs({});
				ok(
					JSON.stringify(defaultOuts) ===
						JSON.stringify([
							{ type: 'main', displayName: 'Yes' },
							{ type: 'main', displayName: 'No' },
							{ type: 'main', displayName: 'Unknown' },
							{ type: 'main', displayName: 'Failure' },
						]),
					'default outputs are Yes, No, Unknown, Failure',
				);
				const customOuts = mod.configuredOutputs({
					outputLabels: {
						yesLabel: 'Approved',
						noLabel: 'Rejected',
						unknownLabel: 'Pending',
						failureLabel: 'Error',
					},
				});
				ok(
					JSON.stringify(customOuts) ===
						JSON.stringify([
							{ type: 'main', displayName: 'Approved' },
							{ type: 'main', displayName: 'Rejected' },
							{ type: 'main', displayName: 'Pending' },
							{ type: 'main', displayName: 'Error' },
						]),
					'custom outputLabels dynamically rename outputs',
				);
			}
			ok(typeof instance.execute === 'function', 'node has execute method');
		}
	} catch (e) {
		failures.push(`failed to require ${p}: ${e.message}`);
	}
}

if (failures.length) {
	console.error('\nFAIL');
	for (const f of failures) console.error(` - ${f}`);
	process.exit(1);
}

console.log('\nPackage format looks installable into n8n.');
