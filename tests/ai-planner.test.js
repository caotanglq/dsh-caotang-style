import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, explicitImageRows } from '../host.js';

const catalog = {
  style:[{id:'FA-001',name:'绘本风格'},{id:'FB-002',name:'扁平插画'}],
  color:[{id:'C-01',name:'暖色系'}],
  layout:[{id:'SC-001',name:'封面排版'}],
  pose:[],face:[],clothes:[],
};
const list = async kind => catalog[kind] ?? [];
const base = {theme:'一只猫在阳光下喝茶',count:1};
const validPlan = {
  concept:'暖色绘本风格，主体清晰，适当留白',mode:'single',platform:'square',
  style:'FA-001',color:'C-01',
  pages:[{role:'single',title:'猫咪下午茶',brief:'茶杯在前，猫咪坐在窗台，暖色阳光，三分构图',
    layout:'SC-001',people:false,promptMode:'pure-image',
    direction:{tone:'T-01',mood:'温暖',whitespace:'moderate',audience:'亲子',scenario:'绘本封面',ratio:'1:1'}}],
};
async function withPlan(plan, run) {
  const previous=globalThis.fetch;
  globalThis.fetch=async () => Response.json({choices:[{message:{content:JSON.stringify(plan)}}]});
  try { return await run(); } finally { globalThis.fetch=previous; }
}
const planRequest=() => createPlan(base,{key:'mock-secret-key',baseUrl:'http://127.0.0.1:38650/v1'},list,new AbortController().signal);

test('missing or invalid AI style is recovered from the real catalog', async () => {
  for(const badStyle of [null,'FA-999']){
    const plan=await withPlan({...validPlan,style:badStyle},planRequest);
    assert.ok(catalog.style.some(x=>x.id===plan.style));
    assert.equal(plan.styleSource,'fallback');
  }
});

test('AI can return the exact catalog style name rather than an ID', async () => {
  const plan=await withPlan({...validPlan,style:'绘本风格'},planRequest);
  assert.equal(plan.style,'FA-001');
  assert.equal(plan.styleSource,'ai');
});

test('AI plan returns validated style, assets and rendering parameters', async () => {
  const plan=await withPlan(validPlan,planRequest);
  assert.equal(plan.style,'FA-001');
  assert.equal(plan.color,'C-01');
  assert.equal(plan.pages[0].layout,'SC-001');
  assert.equal(plan.pages[0].direction.tone,'T-01');
  assert.equal(plan.pages[0].direction.whitespace,'moderate');
  assert.equal(plan.pages[0].direction.ratio,'1:1');
  assert.equal(plan.pages[0].promptMode,'pure-image');
});

test('invalid parameter choices are safely dropped', async () => {
  const plan=await withPlan({...validPlan,pages:[{...validPlan.pages[0],layout:'SC-999',promptMode:'unknown',
    direction:{tone:'T-999',whitespace:'unknown',ratio:'invalid'}}]},planRequest);
  assert.equal(plan.pages[0].layout,undefined);
  assert.equal(plan.pages[0].promptMode,'pure-image');
  assert.equal(plan.pages[0].direction.tone,undefined);
  assert.equal(plan.pages[0].direction.whitespace,'auto');
  assert.equal(plan.pages[0].direction.ratio,undefined);
});

const suiteText = [
  '主题：小红书',
  '画幅比例：3:4',
  '画面要求：主题：小红书',
  '画面要求：| 1 | **封面四宫格** | 3:4竖版，四宫格拼图，同一位年轻中国女生展示4套韩系简约穿搭，高清细节，不要文字不要水印 |',
  '| 2 | **正文单穿搭①** | 3:4竖版，全身照，同一女生穿米白针织开衫，窗边自然光，高清真实摄影，不要文字水印 |',
  '| 3 | **正文单穿搭②** | 3:4竖版，全身照，同一女生穿白衬衫配风衣，晨光逆光，高清细节，不要文字水印 |',
  '| 4 | **细节特写** | 3:4竖版，上半身特写，领口叠穿细节，背景虚化，高清，不要文字水印 |',
  '负面提示词：不要文字，不要水印，不要模糊',
].join('\n');

test('逐张表格要求被拆成独立页面，封面四宫格不污染其他页', () => {
  const rows = explicitImageRows(suiteText);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(r => r.title), ['封面四宫格', '正文单穿搭①', '正文单穿搭②', '细节特写']);
  assert.ok(rows[0].brief.includes('四宫格'));
  for (const row of rows.slice(1)) assert.ok(!row.brief.includes('四宫格'), row.title);
  assert.ok(rows.every(r => r.brief.includes('负面提示词：不要文字，不要水印，不要模糊')));
});

test('带前缀和转义竖线的表格行也能解析', () => {
  const rows = explicitImageRows('画面要求：| 1 | **封面** | A 图 \\\n\\| 2 | **正文** | B 图 \\\n负面提示词：不要水印');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].brief.split('\n')[0], 'A 图');
  assert.equal(rows[1].brief.split('\n')[0], 'B 图');
});

test('整套计划按行覆盖 AI 输出：每页独立要求、纯图、比例 3:4、主题不带整套原文', async () => {
  const polluted = {
    subject: suiteText, concept: '韩系穿搭系列', mode: 'carousel', platform: 'xhs',
    style: 'FA-001', color: 'C-01',
    pages: [{ role: 'cover', title: '整套', body: '', brief: suiteText, layout: 'SC-001',
      people: false, promptMode: 'graphic-text', direction: { whitespace: 'auto', ratio: '9:16' } }],
  };
  const plan = await withPlan(polluted, () => createPlan(
    { theme: suiteText, count: 0 },
    { key: 'mock-secret-key', baseUrl: 'http://127.0.0.1:38650/v1' },
    list, new AbortController().signal));
  assert.equal(plan.pages.length, 4);
  assert.equal(new Set(plan.pages.map(p => p.brief)).size, 4);
  assert.ok(plan.pages.every(p => !p.brief.includes('主题：小红书')));
  assert.ok(!/四宫格/.test(plan.pages[1].brief));
  assert.ok(plan.pages.every(p => p.layout === undefined && p.promptMode === 'pure-image'));
  assert.ok(plan.pages.every(p => p.direction.ratio === '3:4'));
  assert.ok(plan.subject.length <= 60 && !plan.subject.includes('|'));
});
