import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const generator = fileURLToPath(new URL('../generate-navigation.mjs', import.meta.url));
const languages = ['en', 'zh-Hans'];

test('published AI tutorial tabs match the generator and both learning paths', async () => {
  const cwd = path.dirname(generator);
  const docs = JSON.parse(await readFile(path.join(cwd, 'docs.json'), 'utf8'));
  const preview = JSON.parse(execFileSync(process.execPath, [generator, '--dry-run'], { cwd }));
  const tutorial = (entries, locale) => entries.find(l => l.language === locale)
    .products.find(p => p.product === 'AI').tabs.find(t => t.tab === (locale === 'en' ? 'Tutorial' : '教程'));
  for (const language of languages) {
    const tab = tutorial(docs.navigation.languages, language);
    assert.deepEqual(tutorial(preview, language), tab);
    // Cross-links in the sidebar aren't steps on the tutorial landing page.
    const pages = tab.groups.flatMap(g => g.pages).filter(page =>
      typeof page === 'string' && page.startsWith(language + '/ai/tutorial/')
    );
    const home = language + '/ai/tutorial/tutorial';
    assert.equal(pages[0], home);
    assert.equal(new Set(pages).size, pages.length);
    const content = await readFile(path.join(cwd, home + '.mdx'), 'utf8');
    const titles = [...content.matchAll(/<Card\s+title="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(titles, tab.groups.map(g => g.group));
    for (const title of titles) assert.doesNotMatch(title, /^\d+\s*·/);
    const links = [...content.matchAll(/\]\(\/([^)]*\/ai\/tutorial\/[^)]+)\)/g)].map(m => m[1]);
    assert.deepEqual(links, pages.slice(1));
  }
});

test('AI tutorials follow the same learning path across locales without duplicating flat pages', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'xpert-tutorials-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const docsPath = path.join(root, 'docs.json');
  const docs = { navigation: { languages: [] } };
  for (const language of languages) {
    const base = `${language}/ai/tutorial`;
    const folder = path.join(root, base);
    await mkdir(folder, { recursive: true });
    const pages = ['bosi-desktop-user-guide', 'tutorial', 'develop-with-bosi',
      'build-agentic-chatbi-from-scratch', 'wechat-work-integration', 'new-topic'];
    for (const page of pages) {
      const hidden = page === 'wechat-work-integration' ? 'sidebar_hidden: true\n' : '';
      await writeFile(path.join(folder, page + '.mdx'), `---\ntitle: Page\n${hidden}---\n`);
    }
    docs.navigation.languages.push({ language, products: [{ product: 'AI', tabs: [{
      tab: language === 'en' ? 'Tutorial' : '教程',
      groups: [
        { group: language === 'en' ? 'Default' : '默认', pages: pages.map(p => `${base}/${p}`) },
        { group: 'Legacy', pages: [`${base}/develop-with-bosi`, `${base}/wechat-work-integration`] },
        { group: 'Manual', pages: [`${language}/ai/elsewhere/guide`] },
      ],
    }] }] });
  }
  await writeFile(docsPath, JSON.stringify(docs));
  const generate = () => execFileSync(process.execPath, [
    generator, '--docs', docsPath, '--content-root', root,
  ]);
  generate();
  const first = await readFile(docsPath, 'utf8');
  for (const { language, products } of JSON.parse(first).navigation.languages) {
    const groups = products[0].tabs[0].groups;
    assert.deepEqual(groups.map(g => g.pages.map(p => p.split('/').pop())), [
      ['tutorial', 'bosi-desktop-user-guide'],
      ['develop-with-bosi'],
      ['build-agentic-chatbi-from-scratch'],
      ['new-topic'],
      ['guide'],
    ]);
    assert.equal(groups[1].group, language === 'en' ? 'AI-assisted coding' : 'AI 编程与开发');
  }
  generate();
  assert.equal(await readFile(docsPath, 'utf8'), first);
});

test('AI Data tab and Ontology product keep distinct names after regeneration', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'xpert-navigation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const docsPath = path.join(root, 'docs.json');
  await writeFile(docsPath, JSON.stringify({ navigation: { languages: [] } }));
  for (const language of languages) {
    for (const route of ['ai/data/index', 'ai/data/sql', 'data/analytics/index']) {
      const file = path.join(root, language, `${route}.mdx`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, '---\ntitle: Guide\n---\nContent\n');
    }
  }
  const generate = () => execFileSync(process.execPath, [
    generator, '--docs', docsPath, '--content-root', root, '--languages', languages.join(','),
  ]);
  generate();
  const first = await readFile(docsPath, 'utf8');
  for (const { language, products } of JSON.parse(first).navigation.languages) {
    const ai = products.find(({ product }) => product === 'AI');
    const dataLabel = language === 'en' ? 'Data' : '数据';
    const ontologyLabel = language === 'en' ? 'Ontology' : '本体';
    assert.deepEqual(ai.tabs.map(({ tab }) => tab), [dataLabel]);
    assert.deepEqual(ai.tabs[0].groups[0].pages, [
      `${language}/ai/data/index`, `${language}/ai/data/sql`,
    ]);
    assert.ok(products.some(({ product }) => product === ontologyLabel));
  }
  generate();
  assert.equal(await readFile(docsPath, 'utf8'), first);
});

for (const names of [['Sdk'], ['SDK'], ['Sdk', 'SDK']]) {
  test(`SDK navigation merges ${names.join(' / ')} and stays stable on regeneration`, async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'xpert-navigation-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const docsPath = path.join(root, 'docs.json');
    const docs = { navigation: { languages: [] } };
    for (const language of languages) {
      const sdkPath = `${language}/ai/chatkit/sdk`;
      await mkdir(path.join(root, sdkPath), { recursive: true });
      await writeFile(path.join(root, sdkPath, 'integrate-xpertai-api.md'), '---\ntitle: API\n---\n');
      await writeFile(path.join(root, sdkPath, 'new-page.md'), '---\ntitle: New page\n---\n');
      docs.navigation.languages.push({
        language,
        products: [{
          product: 'AI',
          tabs: [{
            tab: 'Chatkit',
            groups: [
              ...names.map((group) => ({
                group,
                icon: 'code',
                expanded: true,
                pages: [`${sdkPath}/integrate-xpertai-api`],
              })),
              { group: 'Manual API', icon: 'plug', openapi: '/api/openapi.json' },
            ],
          }],
        }],
      });
    }
    await writeFile(docsPath, JSON.stringify(docs));
    const generate = () => execFileSync(process.execPath, [
      generator, '--docs', docsPath, '--content-root', root, '--languages', languages.join(','),
    ]);
    generate();
    const first = await readFile(docsPath, 'utf8');
    for (const language of JSON.parse(first).navigation.languages) {
      const groups = language.products[0].tabs[0].groups;
      assert.deepEqual(groups.map(({ group }) => group), ['SDK', 'Manual API']);
      assert.equal(groups[0].icon, 'code');
      assert.equal(groups[0].expanded, true);
      assert.deepEqual(new Set(groups[0].pages), new Set([
        `${language.language}/ai/chatkit/sdk/integrate-xpertai-api`,
        `${language.language}/ai/chatkit/sdk/new-page`,
      ]));
      assert.deepEqual(groups[1], { group: 'Manual API', icon: 'plug', openapi: '/api/openapi.json' });
    }
    generate();
    assert.equal(await readFile(docsPath, 'utf8'), first);
  });
}
