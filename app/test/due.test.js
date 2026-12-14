/**
 * 巡查到期提醒的界面层验收脚本（启动真实 Electron 窗口，做完事自动退出）
 *
 * 用法：node test/due.test.js
 * 覆盖：巡查周期读取兜底、到期日算法（日历月 + 月末收缩）、四种状态展示、
 *       顶部汇总、到期筛选（下拉 + 汇总里的链接）、CSV 导出新增的三列、
 *       编辑弹窗里周期能不能真的存下来。
 *
 * 全程在系统临时目录里跑，不碰 D:\社区台账 的真实数据。
 * 每次运行自己建临时目录，跑完删掉，可以反复跑。
 *
 * 关键点：脚本在页面里把 dueTodayOverride 固定成 2026-11-24，
 * 所以夹具日期和期望文案都是写死的常量，跑到哪天结果都一样。
 * （正式使用时 dueTodayOverride 永远是空串，实际取本机今天。）
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
// 默认用开发版 electron；设了 LEDGER_BIN 就跑打包后的 exe
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

// 页面里把「今天」钉在这一天，夹具就按这一天造
const TODAY = '2026-11-24';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-due-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

/* ---------- 夹具：5 家场所 + 5 条巡查记录 ---------- */
/*
 * 期望（今天 = 2026-11-24）：
 *  p1 每季度(3)、最后巡查 2026-08-20 → 到期 2026-11-20 → 逾期 4 天
 *  p2 每月(1)、最后巡查 2026-11-10   → 到期 2026-12-10 → 还有 16 天，正常，无徽标
 *  p3 每月(1)、最后巡查 2026-10-28   → 到期 2026-11-28 → 4 天后
 *  p4 没有 cycle 字段（按 3）、从没巡查、建档 2026-11-01 → 到期 2027-02-01，未巡查
 *  p5 cycle = 0、有巡查记录 → 不提醒，列里显示 —
 */
const PLACES = [
  {
    id: 'p1', name: '一季度巡一次的店', address: '测试路 1 号', licenseName: '', licenseAddress: '',
    legalPerson: '李一', phone: '13900000001', type: '小餐饮', remark: '', photos: [],
    cycle: 3, createdAt: '2026-01-05T09:00'
  },
  {
    id: 'p2', name: '每月巡一次的店', address: '测试路 2 号', licenseName: '', licenseAddress: '',
    legalPerson: '李二', phone: '13900000002', type: '小商店', remark: '', photos: [],
    cycle: 1, createdAt: '2026-01-05T09:00'
  },
  {
    id: 'p3', name: '快到期的店', address: '测试路 3 号', licenseName: '', licenseAddress: '',
    legalPerson: '李三', phone: '13900000003', type: '小旅馆', remark: '', photos: [],
    cycle: 1, createdAt: '2026-01-05T09:00'
  },
  {
    id: 'p4', name: '从没巡查的店', address: '测试路 4 号', licenseName: '', licenseAddress: '',
    legalPerson: '李四', phone: '13900000004', type: '小网吧', remark: '', photos: [],
    createdAt: '2026-11-01T09:00'
  },
  {
    id: 'p5', name: '不提醒的店', address: '测试路 5 号', licenseName: '', licenseAddress: '',
    legalPerson: '李五', phone: '13900000005', type: '其他', remark: '', photos: [],
    cycle: 0, createdAt: '2026-01-05T09:00'
  }
];

const RECORDS = [
  // p1 有两条，取时间最大的那条（05-01 那条不该被用）
  {
    id: 'r1a', placeId: 'p1', placeName: '一季度巡一次的店', time: '2026-05-01T09:00',
    inspector: '张三', content: '消防设施完好', problem: '', rectify: '', photos: []
  },
  {
    id: 'r1b', placeId: 'p1', placeName: '一季度巡一次的店', time: '2026-08-20T09:30',
    inspector: '张三', content: '证照齐全有效', problem: '', rectify: '', photos: []
  },
  {
    id: 'r2', placeId: 'p2', placeName: '每月巡一次的店', time: '2026-11-10T10:00',
    inspector: '张三', content: '用电用气安全', problem: '', rectify: '', photos: []
  },
  {
    id: 'r3', placeId: 'p3', placeName: '快到期的店', time: '2026-10-28T15:20',
    inspector: '李四', content: '疏散通道畅通', problem: '', rectify: '', photos: []
  },
  {
    id: 'r4', placeId: 'p5', placeName: '不提醒的店', time: '2026-08-20T09:00',
    inspector: '王五', content: '经营秩序规范', problem: '', rectify: '', photos: []
  }
];

fs.writeFileSync(
  path.join(DATA, 'data.json'),
  JSON.stringify({ version: 2, createdAt: '2026-01-05T08:00', places: PLACES, records: RECORDS }, null, 2),
  'utf8'
);
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

/* ---------- 注入到页面里跑的断言 ---------- */

const INJECT = `
(async function () {
  var out = [];
  function ok(name, cond, extra) {
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: extra || '' });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function txt(el) { return (el && el.innerText ? el.innerText : '').replace(/\\u00a0/g, ' '); }
  function flat(s) { return String(s || '').replace(/\\s+/g, ''); }
  function list() { return places || []; }
  function rowOf(name) {
    var trs = document.querySelectorAll('#ledgerTable tbody tr');
    for (var i = 0; i < trs.length; i++) {
      if (txt(trs[i]).indexOf(name) > -1) return trs[i];
    }
    return null;
  }
  // 「下次应巡查」是第 12 列（0 是勾选框）
  function dueCell(name) {
    var tr = rowOf(name);
    return tr ? tr.querySelectorAll('td')[11] : null;
  }

  try {
    // 把「今天」固定住，夹具日期才对得上
    dueTodayOverride = '${TODAY}';
    view = 'ledger';
    render();
    await sleep(400);

    ok('数据已就绪（5 家场所 / 5 条巡查）',
       list().length === 5 && records.length === 5,
       'places=' + list().length + ' records=' + records.length);

    var headTxt = txt(document.getElementById('ledgerTable'));
    ok('表头新增「下次应巡查」', headTxt.indexOf('下次应巡查') > -1, headTxt.slice(0, 120));

    /* --- 1. 逾期：3 个月周期，最后巡查 2026-08-20，今天 2026-11-24 --- */
    var c1 = dueCell('一季度巡一次的店');
    ok('逾期场所显示到期日 2026-11-20', !!c1 && txt(c1).indexOf('2026-11-20') > -1,
       c1 ? txt(c1) : '没找到这一行');
    ok('逾期场所文案含「逾期 4 天」', !!c1 && txt(c1).indexOf('逾期 4 天') > -1,
       c1 ? txt(c1) : '没找到这一行');
    ok('逾期徽标用的是红色', !!(c1 && c1.querySelector('.badge.red')),
       c1 ? c1.innerHTML : '没找到这一行');

    /* --- 2. 正常：1 个月周期，最后巡查 2026-11-10 → 到期 2026-12-10，超过 7 天 --- */
    var c2 = dueCell('每月巡一次的店');
    ok('正常场所显示到期日 2026-12-10', !!c2 && txt(c2).indexOf('2026-12-10') > -1,
       c2 ? txt(c2) : '没找到这一行');
    ok('正常场所不显示任何徽标', !!c2 && !c2.querySelector('.badge'),
       c2 ? c2.innerHTML : '没找到这一行');

    /* --- 3. 7 天内：1 个月周期，最后巡查 2026-10-28 → 到期 2026-11-28，4 天后 --- */
    var c3 = dueCell('快到期的店');
    ok('7 天内显示到期日 2026-11-28', !!c3 && txt(c3).indexOf('2026-11-28') > -1,
       c3 ? txt(c3) : '没找到这一行');
    ok('7 天内文案含「4 天后」', !!c3 && txt(c3).indexOf('4 天后') > -1,
       c3 ? txt(c3) : '没找到这一行');
    ok('7 天内徽标用的是橙色 warn', !!(c3 && c3.querySelector('.badge.warn')),
       c3 ? c3.innerHTML : '没找到这一行');

    /* --- 4. 未巡查：零记录 --- */
    var c4 = dueCell('从没巡查的店');
    ok('零记录场所徽标是「未巡查」', !!c4 && txt(c4).indexOf('未巡查') > -1,
       c4 ? txt(c4) : '没找到这一行');
    ok('零记录场所用灰色徽标', !!(c4 && c4.querySelector('.badge.gray')),
       c4 ? c4.innerHTML : '没找到这一行');
    ok('零记录场所按建档日期推算到期日 2027-02-01', !!c4 && txt(c4).indexOf('2027-02-01') > -1,
       c4 ? txt(c4) : '没找到这一行');

    /* --- 5. 不提醒：cycle = 0 --- */
    var c5 = dueCell('不提醒的店');
    ok('cycle=0 的场所该列显示 —', !!c5 && flat(txt(c5)) === '—', c5 ? txt(c5) : '没找到这一行');
    ok('cycle=0 的场所不挂任何徽标', !!c5 && !c5.querySelector('.badge'),
       c5 ? c5.innerHTML : '没找到这一行');

    /* --- 汇总：逾期 1 家（不含 cycle=0、不含未巡查），7 天内 1 家 --- */
    var sum = flat(txt(document.getElementById('placeSum')));
    ok('汇总显示逾期 1 家', sum.indexOf('逾期1家') > -1, sum);
    ok('汇总显示 7 天内 1 家', sum.indexOf('7天内1家') > -1, sum);
    ok('汇总显示未巡查 1 家（cycle=0 那家不算进来）', sum.indexOf('未巡查1家') > -1, sum);
    ok('汇总仍保留「共 5 家」「当前显示 5 家」',
       sum.indexOf('共5家') > -1 && sum.indexOf('当前显示5家') > -1, sum);

    /* --- 6. 筛选：下拉选「仅逾期」只剩 1 行 --- */
    var sel = document.getElementById('dueFilter');
    ok('工具条里有到期筛选下拉', !!sel);
    sel.value = 'overdue';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(250);
    var rows = document.querySelectorAll('#ledgerTable tbody tr');
    ok('选「仅逾期」后表格只剩 1 行', rows.length === 1, 'rows=' + rows.length);
    ok('剩下的那一行就是逾期的店',
       rows.length === 1 && txt(rows[0]).indexOf('一季度巡一次的店') > -1,
       rows.length ? txt(rows[0]).slice(0, 60) : '没有行');
    var sum2 = flat(txt(document.getElementById('placeSum')));
    ok('筛选后「当前显示」跟着变（汇总仍按全部统计逾期数）',
       sum2.indexOf('当前显示1家') > -1 && sum2.indexOf('逾期1家') > -1, sum2);

    /* --- 6b. 点汇总里的「7 天内」链接也能筛选，再点一次取消 --- */
    view = 'ledger'; render(); await sleep(200);
    var linkSoon = document.querySelector('#placeSum [data-act="due-filter"][data-due="soon"]');
    ok('汇总里「7 天内」是可点的链接', !!linkSoon);
    if (linkSoon) {
      linkSoon.click();
      await sleep(250);
      var rowsSoon = document.querySelectorAll('#ledgerTable tbody tr');
      ok('点链接后只剩 7 天内的 1 家',
         rowsSoon.length === 1 && txt(rowsSoon[0]).indexOf('快到期的店') > -1,
         'rows=' + rowsSoon.length);
      var again = document.querySelector('#placeSum [data-act="due-filter"][data-due="soon"]');
      if (again) again.click();
      await sleep(250);
      ok('再点一次取消筛选，恢复 5 家',
         document.querySelectorAll('#ledgerTable tbody tr').length === 5,
         'rows=' + document.querySelectorAll('#ledgerTable tbody tr').length);
    }

    /* --- 6c. 「未巡查 K 家」也是可点筛选，再点一次取消 --- */
    var linkNone = document.querySelector('#placeSum [data-act="due-filter"][data-due="none"]');
    ok('汇总里「未巡查」是可点的链接', !!linkNone);
    if (linkNone) {
      linkNone.click();
      await sleep(250);
      var rowsNone = document.querySelectorAll('#ledgerTable tbody tr');
      ok('点「未巡查」后只剩从没巡查过的那 1 家',
         rowsNone.length === 1 && txt(rowsNone[0]).indexOf('从没巡查的店') > -1,
         'rows=' + rowsNone.length + ' ' + (rowsNone.length ? txt(rowsNone[0]).slice(0, 40) : ''));
      var againNone = document.querySelector('#placeSum [data-act="due-filter"][data-due="none"]');
      if (againNone) againNone.click();
      await sleep(250);
      ok('再点一次取消，恢复 5 家',
         document.querySelectorAll('#ledgerTable tbody tr').length === 5,
         'rows=' + document.querySelectorAll('#ledgerTable tbody tr').length);
    }

    /* --- 6d. 详情弹窗：周期 + 到期日，且到期日与表格那一列同源 --- */
    var cellP1 = dueCell('一季度巡一次的店');
    var reDate = /(\\d{4}-\\d{2}-\\d{2})/;
    var cellDate = (reDate.exec(txt(cellP1)) || [])[1] || '';

    openDetail('p1');
    await sleep(250);
    var modalTxt = txt(document.getElementById('modal'));
    ok('详情里能看到「巡查周期」和「下次应巡查」两行',
       modalTxt.indexOf('巡查周期') > -1 && modalTxt.indexOf('下次应巡查') > -1,
       modalTxt.slice(0, 160));
    ok('详情里周期显示「每季度」', modalTxt.indexOf('每季度') > -1, modalTxt.slice(0, 160));

    var mRows = document.querySelectorAll('#modal table tr');
    var detailDue = '';
    for (var mi = 0; mi < mRows.length; mi++) {
      if (txt(mRows[mi]).indexOf('下次应巡查') > -1) detailDue = txt(mRows[mi]);
    }
    var detailDate = (reDate.exec(detailDue) || [])[1] || '';
    ok('详情里的到期日和表格那一列完全一致（同一套算法，不算两遍）',
       !!cellDate && cellDate === detailDate && detailDue.indexOf('逾期 4 天') > -1,
       '表格=' + cellDate + ' 详情=' + detailDate);
    ok('详情里的状态徽标样式没被转义破坏',
       !!document.querySelector('#modal .badge.red'),
       '整段=' + detailDue.replace(/\\s+/g, ' '));
    closeModal();
    await sleep(150);

    // cycle=0 的场所在详情里应该是「不提醒 / —」
    openDetail('p5');
    await sleep(250);
    var m5Rows = document.querySelectorAll('#modal table tr');
    var m5Cycle = '';
    var m5Due = '';
    for (var nj = 0; nj < m5Rows.length; nj++) {
      var t5 = txt(m5Rows[nj]);
      if (t5.indexOf('巡查周期') > -1) m5Cycle = t5;
      if (t5.indexOf('下次应巡查') > -1) m5Due = t5;
    }
    ok('cycle=0 的详情显示「不提醒」和「—」',
       m5Cycle.indexOf('不提醒') > -1 && flat(m5Due).indexOf('—') > -1,
       '周期=' + m5Cycle.replace(/\\s+/g, ' ') + ' 到期=' + m5Due.replace(/\\s+/g, ' '));
    closeModal();
    await sleep(150);

    /* --- 6e. 批量删除弹窗的筛选描述必须说人话（不能写「未筛选」）--- */
    var selDesc = document.getElementById('dueFilter');
    selDesc.value = 'overdue';
    selDesc.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(250);
    var bulkBtn = document.querySelector('#placeSum [data-act="place-bulk-del"]');
    ok('筛选状态下能打开批量删除弹窗', !!bulkBtn, bulkBtn ? '有按钮' : '没有批量删除按钮');
    if (bulkBtn) {
      bulkBtn.click();
      await sleep(300);
      var scopeTxt = Array.prototype.map.call(
        document.querySelectorAll('#modal .batch-scope label'),
        function (l) { return (l.innerText || '').replace(/\\s+/g, ' ').trim(); }
      ).join(' || ');
      ok('删除弹窗的筛选描述含「仅逾期」且不含「未筛选」',
         scopeTxt.indexOf('仅逾期') > -1 && scopeTxt.indexOf('未筛选') === -1, scopeTxt);
      closeModal();
      await sleep(150);
    }

    /* --- 6f. 切筛选要清勾选，防止看不见的旧勾选被批量删掉 --- */
    var cbFirst = document.querySelector('#ledgerTable tbody input[data-act="place-sel"]');
    ok('筛选后表格里有可勾选的行', !!cbFirst);
    if (cbFirst) {
      cbFirst.click();
      await sleep(220);
      ok('勾选 1 家后汇总显示「已勾选」',
         /已勾选\\s*1\\s*家/.test(txt(document.getElementById('placeSum'))),
         flat(txt(document.getElementById('placeSum'))));

      var selSwitch = document.getElementById('dueFilter');
      selSwitch.value = 'none';
      selSwitch.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(250);
      var sumAfter = flat(txt(document.getElementById('placeSum')));
      ok('切到「仅未巡查」后勾选被清空（汇总里没有「已勾选」）',
         sumAfter.indexOf('已勾选') === -1 &&
           document.querySelectorAll('#ledgerTable tbody tr').length === 1,
         sumAfter + ' rows=' + document.querySelectorAll('#ledgerTable tbody tr').length);
      dueFilter = '';
      refreshPlaceTable();
      await sleep(200);
    }

    /* --- 7. 算法自检：月末收缩 + 老数据兜底（函数级） --- */
    var m1 = addMonthsClamp(dateOnly('2026-01-31'), 1);
    ok('1/31 + 1 个月 = 2026-02-28', ymd(m1) === '2026-02-28', ymd(m1));
    var m2 = addMonthsClamp(dateOnly('2028-01-31'), 1);
    ok('闰年 2028/01/31 + 1 个月 = 2028-02-29', ymd(m2) === '2028-02-29', ymd(m2));
    var m3 = addMonthsClamp(dateOnly('2026-08-31'), 3);
    ok('8/31 + 3 个月 = 2026-11-30', ymd(m3) === '2026-11-30', ymd(m3));
    var m4 = addMonthsClamp(dateOnly('2026-01-31'), 3);
    ok('1/31 + 3 个月 = 2026-04-30', ymd(m4) === '2026-04-30', ymd(m4));

    var d1 = dueInfo({ id: 'not-exist-1', cycle: 1, createdAt: '2026-01-31T08:00' });
    ok('dueInfo 对 1/31 建档 + 每月 → 到期 2026-02-28', d1.dueStr === '2026-02-28', d1.dueStr);

    ok('老数据没有 cycle 字段按 3 处理', cycleOf({ id: 'x' }) === 3 && cycleOf({ cycle: null }) === 3,
       'cycleOf({})=' + cycleOf({ id: 'x' }));
    ok('脏值兜底：空串/负数/不认识的值都按 3',
       cycleOf({ cycle: '' }) === 3 && cycleOf({ cycle: -1 }) === 3 && cycleOf({ cycle: 'abc' }) === 3,
       [cycleOf({ cycle: '' }), cycleOf({ cycle: -1 }), cycleOf({ cycle: 'abc' })].join('/'));
    ok('字符串数字能正确读成数值', cycleOf({ cycle: '2' }) === 2 && cycleOf({ cycle: '0' }) === 0,
       cycleOf({ cycle: '2' }) + '/' + cycleOf({ cycle: '0' }));

    /* --- 8. CSV：列尾追加三列，已有列顺序不动 --- */
    var csv = placesCSV().replace(/^\\uFEFF/, '');   // 去掉 toCSV 加的 BOM，才好比对表头开头
    var head = csv.split('\\r\\n')[0];
    ok('CSV 含「巡查周期」「下次应巡查」「巡查状态」三个新表头',
       head.indexOf('巡查周期') > -1 && head.indexOf('下次应巡查') > -1 && head.indexOf('巡查状态') > -1,
       head);
    ok('三个新列追加在已有列之后（备注 仍在它们前面）',
       head.indexOf('备注') > -1 && head.indexOf('备注') < head.indexOf('巡查周期'),
       head);
    ok('已有列顺序没动（前 11 列原样）',
       head.indexOf('序号,店名（招牌）,实际经营地,店名（营业执照）,营业执照注册地,法人,联系电话,场所类型,巡查次数,最近巡查时间,备注') === 0,
       head);
    var lines = csv.split('\\r\\n');
    var lineP1 = null;
    var lineP5 = null;
    lines.forEach(function (l) {
      if (l.indexOf('一季度巡一次的店') > -1) lineP1 = l;
      if (l.indexOf('不提醒的店') > -1) lineP5 = l;
    });
    ok('CSV 里周期写成中文（每季度 / 逾期 4 天）',
       !!lineP1 && lineP1.indexOf('每季度') > -1 && lineP1.indexOf('逾期 4 天') > -1,
       lineP1 || '没找到 p1 那行');
    ok('CSV 里 cycle=0 一行是「不提醒,—,不提醒」',
       !!lineP5 && lineP5.indexOf('不提醒,—,不提醒') > -1,
       lineP5 || '没找到 p5 那行');

    /* --- 9. 编辑弹窗：默认每季度、保存后真的存下来（含 0 不被当成 3） --- */
    editPlace(null);
    await sleep(200);
    var fcy = document.getElementById('f-cycle');
    ok('新增场所默认选中每季度（3）', !!fcy && fcy.value === '3', fcy ? fcy.value : '没有 f-cycle');

    document.getElementById('f-name').value = '测试新增的店';
    document.getElementById('f-cycle').value = '1';
    document.getElementById('savePlace').click();
    await sleep(700);
    var np = list().filter(function (p) { return p.name === '测试新增的店'; })[0];
    ok('保存时 cycle 按数字落库（1）', !!np && np.cycle === 1, np ? String(np.cycle) : '没存上');

    editPlace(null);
    await sleep(200);
    document.getElementById('f-name').value = '测试不提醒的店';
    document.getElementById('f-cycle').value = '0';
    document.getElementById('savePlace').click();
    await sleep(700);
    var np0 = list().filter(function (p) { return p.name === '测试不提醒的店'; })[0];
    ok('选「不提醒」保存成 0（不是被 || 兜底成 3）', !!np0 && np0.cycle === 0,
       np0 ? String(np0.cycle) : '没存上');

    /* --- 10. createdAt 是 UTC 串（程序自己写的就是这种）：必须按本地日期算 ---
       '2026-11-21T17:00:00.000Z' 在 UTC+8 是本地 2026-11-22 01:00，
       直接截前 10 位会拿到 UTC 的 11-21，到期日就整体早一天 → 这里正是复现点。 */
    var tzInstant = new Date('2026-11-21T17:00:00.000Z');
    var tzOffset = tzInstant.getTimezoneOffset();     // UTC+8 → -480
    var tzLocalYmd = tzInstant.getFullYear() + '-' + pad2(tzInstant.getMonth() + 1) + '-' + pad2(tzInstant.getDate());
    // 测试自己按日历月推一遍期望值（不复用被测函数），夹具是 22 号，不涉及月末收缩
    var tzDueDate = new Date(tzInstant.getFullYear(), tzInstant.getMonth() + 3, tzInstant.getDate());
    var tzExpDue = tzDueDate.getFullYear() + '-' + pad2(tzDueDate.getMonth() + 1) + '-' + pad2(tzDueDate.getDate());

    var utcInfo = dueInfo({ id: 'utc-case', cycle: 3, createdAt: '2026-11-21T17:00:00.000Z' });
    ok('带 Z 的 createdAt 按本地日期算（不是直接截 UTC 前 10 位）',
       utcInfo.dueStr === tzExpDue,
       'due=' + utcInfo.dueStr + ' 本地日期=' + tzLocalYmd + ' 期望=' + tzExpDue);
    ok('本机 UTC+8 时该夹具确实复现了差一天：到期 2027-02-22 而不是 2027-02-21',
       tzOffset !== -480 || (tzLocalYmd === '2026-11-22' && utcInfo.dueStr === '2027-02-22'),
       'tzOffset=' + tzOffset + ' 本地=' + tzLocalYmd + ' due=' + utcInfo.dueStr);

    // 同一个串走完整渲染链路（真实数据里的 places 就是这个形状）
    await API.put('places', {
      id: 'p-utc', name: 'UTC建档的店', address: '测试路 9 号', type: '其他',
      photos: [], cycle: 3, createdAt: '2026-11-21T17:00:00.000Z'
    });
    await load();
    dueFilter = '';
    view = 'ledger';
    render();
    await sleep(400);
    var cUtc = dueCell('UTC建档的店');
    ok('表格里这家店的到期日也是按本地日期算的（' + tzExpDue + '，不是早一天）',
       !!cUtc && txt(cUtc).indexOf(tzExpDue) > -1,
       cUtc ? txt(cUtc) : '没找到这一行');
  } catch (e) {
    out.push({ r: 'FAIL', name: '脚本异常', extra: e && e.message ? e.message : String(e) });
  }

  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;

fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

/* ---------- 启动 Electron ---------- */

function runOnce() {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
    env.LEDGER_USER_DATA = CFG;
    env.SHOT_PATH = path.join(TMP, 'shot.png');
    env.SHOT_JS_FILE = path.join(TMP, 'inject.js');

    const args = IS_PACKAGED
      ? ['--no-sandbox', '--disable-gpu', '--in-process-gpu']
      : [APP_DIR, '--no-sandbox', '--disable-gpu', '--in-process-gpu'];
    const child = spawn(ELECTRON, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });

    let stderr = '';
    child.stdout.on('data', (d) => (stderr += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch (e) {
        /* 忽略 */
      }
    }, 60000);

    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

function readResults() {
  const logPath = path.join(CFG, 'startup.log');
  if (!fs.existsSync(logPath)) return null;
  const text = fs.readFileSync(logPath, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
}

/** 每次重跑前把夹具数据恢复成初始状态，保证可以反复跑 */
function resetFixtures() {
  fs.writeFileSync(
    path.join(DATA, 'data.json'),
    JSON.stringify({ version: 2, createdAt: '2026-01-05T08:00', places: PLACES, records: RECORDS }, null, 2),
    'utf8'
  );
  fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');
}

(async function main() {
  console.log('临时目录：' + TMP);
  let results = null;
  let lastLog = '';

  for (let attempt = 1; attempt <= 3 && !results; attempt += 1) {
    console.log('\n第 ' + attempt + ' 次启动窗口…');
    resetFixtures();
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
  }

  console.log('\n===== 到期提醒断言 =====');
  let pass = 0;
  let fail = 0;
  if (!results) {
    console.log('没有拿到结果，进程输出：');
    console.log(lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-3000));
    process.exit(1);
  }

  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1;
    else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });

  console.log('\n' + '='.repeat(52));
  console.log(`结果：${pass} 通过 / ${fail} 失败`);

  if (fs.existsSync(path.join(TMP, 'shot.png'))) {
    console.log('截图：' + path.join(TMP, 'shot.png'));
  }

  if (fail) {
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch (e) {
    /* 忽略 */
  }
})();
