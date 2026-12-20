import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const generator = fileURLToPath(new URL('../generate-navigation.mjs', import.meta.url));

async function withFixture(pages, tabs, check) {
  const root = await mkdtemp(path.join(tmpdir(), 'xpert-navigation-'));
  try {
    for (const [relative, content] of Object.entries(pages)) {
      const file = path.join(root, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    const configPath = path.join(root, 'docs.json');
    await writeFile(configPath, JSON.stringify({
      navigation: { languages: [{ language: 'en', products: [{ product: 'AI', tabs }] }] }
    }));
    const generate = async () => {
      await run(process.execPath, [generator, '--docs', configPath, '--content-root', root, '--languages', 'en']);
      return JSON.parse(await readFile(configPath, 'utf8'));
    };
    await check(generate);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const aiTabs = config => config.navigation.languages[0].products.find(product => product.product === 'AI').tabs;

test('tutorial groups keep manual links without reviving moved or hidden pages', async () => {
  const home = 'en/ai/tutorial/tutorial';
  const coding = 'en/ai/tutorial/develop-with-bosi';
  const hidden = 'en/ai/tutorial/archived';
  const guide = 'en/ai/bosi/quickstart';
  const related = { group: 'Related', icon: 'book', pages: ['en/ai/projects/overview'] };
  await withFixture({
    [`${home}.mdx`]: '---\ntitle: Tutorials\n---\n',
    [`${coding}.mdx`]: '---\ntitle: Coding\n---\n',
    [`${hidden}.mdx`]: '---\ntitle: Archive\nsidebar_hidden: true\n---\n',
  }, [{
    tab: 'Tutorial',
    groups: [
      { group: 'Getting started', icon: 'star', pages: [guide, coding, hidden, home] },
      { group: 'Getting Started', pages: [guide, { ...related, pages: [home, ...related.pages] }] },
    ],
  }], async generate => {
    const config = await generate();
    assert.deepEqual(aiTabs(config)[0].groups, [
      { group: 'Getting started', icon: 'star', pages: [home, guide, related] },
      { group: 'AI-assisted coding', pages: [coding] },
    ]);
    assert.deepEqual(await generate(), config);
  });
});

test('Knowledge imports existing library URLs and nested pipeline pages without duplicate tabs', async () => {
  const library = 'en/ai/knowledge-base/index';
  const pipeline = 'en/ai/knowledge-base/create-knowledge-base-via-pipeline/step-1';
  const overview = 'en/ai/knowledge/overview/index';
  const spaces = 'en/ai/knowledge/spaces/index';
  await withFixture(Object.fromEntries([library, pipeline, overview, spaces].map(page => [
    `${page}.mdx`, '---\ntitle: Guide\n---\nContent\n'
  ])), [{ tab: 'Knowledge Base', groups: [
    { group: 'Default', pages: [library] },
    { group: 'Create Knowledge Base Via Pipeline', pages: [pipeline] }
  ] }], async generate => {
    const config = await generate();
    const tabs = aiTabs(config);
    assert.deepEqual(tabs.map(tab => tab.tab), ['Knowledge']);
    const groups = tabs[0].groups;
    assert.deepEqual(groups.map(group => group.group), ['Overview', 'Knowledge Base', 'Spaces']);
    assert.equal(groups[1].pages[0], library);
    assert.deepEqual(groups[1].pages[1].pages, [pipeline]);
    assert.deepEqual(groups[2].pages, [spaces]);
    assert.deepEqual(await generate(), config);
  });
});

test('SDK group aliases merge once and retain manual metadata', async () => {
  const page = 'en/ai/chatkit/sdk/integration';
  await withFixture({ [`${page}.md`]: '---\ntitle: Integration\n---\nGuide\n' }, [{
    tab: 'Chatkit', groups: [
      { group: 'Sdk', pages: [page] },
      { group: 'SDK', icon: 'code', pages: [page] }
    ]
  }], async generate => {
    const config = await generate();
    const groups = aiTabs(config).find(tab => tab.tab === 'Chatkit').groups;
    assert.equal(groups.length, 1);
    assert.equal(groups[0].group, 'SDK');
    assert.equal(groups[0].icon, 'code');
    assert.deepEqual(groups[0].pages, [page]);
    assert.deepEqual(await generate(), config);
  });
});

test('independent SDK navigation survives regeneration without ChatKit duplicates', async () => {
  const guide = 'en/ai/agent/development-api';
  const reference = { group: 'HTTP API Reference', openapi: { source: 'api/openapi.sdk.json', directory: 'en/sdk-api' } };
  await withFixture({
    'en/ai/chatkit/index.md': '---\ntitle: ChatKit\n---\nChatKit\n',
    'en/ai/chatkit/sdk/integration.md': '---\ntitle: Historical integration\nsidebar_hidden: true\n---\nHistory\n',
    [`${guide}.mdx`]: '---\ntitle: Development SDK\nsidebar_hidden: true\n---\nSDK\n'
  }, [
    { tab: 'Chatkit', groups: [{ group: 'Default', pages: ['en/ai/chatkit/index'] }] },
    { tab: 'SDK', groups: [{ group: 'Standalone Integration', pages: [guide] }, reference] }
  ], async generate => {
    const config = await generate();
    const tabs = aiTabs(config);
    const sdk = tabs.filter(tab => tab.tab === 'SDK');
    assert.equal(sdk.length, 1);
    assert.equal(sdk[0].groups.length, 2);
    assert.deepEqual(sdk[0].groups[0].pages, [guide]);
    assert.deepEqual(sdk[0].groups[1], reference);
    const chatkit = tabs.find(tab => tab.tab === 'Chatkit');
    assert.ok(chatkit.groups.every(group => !/sdk/i.test(group.group)));
    assert.deepEqual(await generate(), config);
  });
});
