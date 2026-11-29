/* 小程序端：商品实物图补全（image + imageList → images）与详情页轮播 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const config = require('../miniprogram/utils/config');

const BASE = 'https://shop.example.test';

// api.js 顶部的 request 依赖 wx，这里只喂最小桩；商品图补全不涉及网络
function bootApi() {
  const store = new Map();
  global.wx = {
    getStorageSync: k => store.get(k),
    setStorageSync: (k, v) => store.set(k, v),
    removeStorageSync: k => store.delete(k),
    request() {},
    login() {}
  };
  config.useMock = false;
  config.apiBase = BASE;
  delete require.cache[require.resolve('../miniprogram/utils/api')];
  return require('../miniprogram/utils/api');
}

test('商品图补全：相对路径补成绝对地址，主图在前并去重', () => {
  const api = bootApi();
  const g = api.withImage({
    id: 'WJ-0001', image: '/uploads/a.jpg',
    imageList: ['/uploads/b.jpg', '/uploads/a.jpg']
  });
  assert.deepEqual(g.images, [BASE + '/uploads/a.jpg', BASE + '/uploads/b.jpg']);
  assert.equal(g.image, BASE + '/uploads/a.jpg', '主图仍取第一张');
  assert.deepEqual(g.imageList, g.images, 'imageList 也补成绝对地址');
});

test('商品图补全：https 外链原样保留，无图时返回空数组', () => {
  const api = bootApi();
  const ext = 'https://cdn.example.test/goods/x.jpg';
  const g = api.withImage({ id: 'WJ-0002', image: ext, imageList: [ext] });
  assert.deepEqual(g.images, [ext], '外链不重复补域名');

  const none = api.withImage({ id: 'WJ-0003', image: '', imageList: [] });
  assert.deepEqual(none.images, [], '无图时 images 为空数组');
  assert.equal(none.image, '', '无图时保持原样');
});

test('商品图补全：老数据只有 image 没有 imageList 时也能轮播', () => {
  const api = bootApi();
  const g = api.withImage({ id: 'WJ-0004', image: '/uploads/only.jpg' });
  assert.deepEqual(g.images, [BASE + '/uploads/only.jpg']);
  assert.deepEqual(g.imageList, [BASE + '/uploads/only.jpg']);
});

test('商品图补全：列表与详情共用同一补全，订单条目也带图', () => {
  const api = bootApi();
  const list = api.withImage({ id: 'WJ-0005', image: '/uploads/c.jpg', imageList: [] });
  assert.equal(list.image, BASE + '/uploads/c.jpg');

  const order = api.withOrderImages({ id: 'O1', items: [{ id: 'WJ-0005', image: '/uploads/c.jpg', imageList: [] }] });
  assert.equal(order.items[0].image, BASE + '/uploads/c.jpg');
  assert.deepEqual(order.items[0].images, [BASE + '/uploads/c.jpg']);
});
