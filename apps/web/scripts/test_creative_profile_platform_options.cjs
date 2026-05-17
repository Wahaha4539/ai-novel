const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const componentPath = path.join(__dirname, '..', 'components', 'CreativeProfilePanel.tsx');
const appPath = path.join(__dirname, '..', 'app', 'page.tsx');
const sidebarPath = path.join(__dirname, '..', 'components', 'WorkspaceSidebar.tsx');
const source = fs.readFileSync(componentPath, 'utf8');
const appSource = fs.readFileSync(appPath, 'utf8');
const sidebarSource = fs.readFileSync(sidebarPath, 'utf8');

const requiredKeys = [
  'generic_longform',
  'fanqie_like',
  'qidian_like',
  'jinjiang_like',
  'qimao_like',
  'feilu_like',
  'zongheng_like',
  'hongxiu_xiaoxiang_like',
  'zhihu_story_like',
  'published_literary',
  'custom',
];

for (const key of requiredKeys) {
  assert.match(source, new RegExp(`key: '${key}'`), `missing platform planning profile option ${key}`);
}

const summaryCount = source.match(/summary: '/g)?.length ?? 0;
assert.equal(summaryCount, requiredKeys.length, 'each platform planning profile option should expose one summary');
assert.match(source, /function PlatformProfileSelect/);
assert.match(source, /画像重点：\{selectedOption\.summary\}/);
assert.doesNotMatch(source, /TextField label="平台定位" value=\{form\.platformTarget\}/);
assert.match(source, /项目内部创作画像，不代表任何平台官方标准。/);
assert.match(appSource, /CreativeProfilePanel/);
assert.match(appSource, /activeView === 'creative-profile'/);
assert.match(sidebarSource, /view: 'creative-profile'/);

console.log('creative profile platform options: ok');
