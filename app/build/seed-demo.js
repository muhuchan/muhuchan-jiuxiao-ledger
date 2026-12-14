/**
 * 示例数据播种脚本（一次性工具，不随程序发布）
 *
 * 用途：清空正式数据目录里的旧数据，给每个模块写入 5 条示例，方便使用者
 *      一眼看出每个模块能记录哪些内容、能筛出哪些状态。
 *
 * 用法：node build/seed-demo.js "D:/社区台账"
 *
 * 走 LedgerStore 的 replaceTable 写盘，JSON 结构、版本号、.bak 规则都由
 * 存储层自己负责，脚本不手写文件格式。
 *
 * 【日期一律相对运行当天推算】不写死年月日，隔多久跑都能得到完整的
 * 状态覆盖（正常 / 逾期 / 即将到期 / 未巡查 / 不提醒）。原因见文件末尾注释。
 */
const path = require('path');
const { LedgerStore } = require('../store.js');

const DATA_DIR = process.argv[2] || 'D:\\社区台账';

/* ---------- 身份证校验位（GB 11643-1999），保证示例号校验通过 ---------- */
const ID_W = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_C = '10X98765432';
function idCard(base17) {
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(base17[i]) * ID_W[i];
  return base17 + ID_C[sum % 11];
}

/* ---------- 日期工具：全部基于运行当天的本地日期，不使用 UTC 取值 ---------- */
const NOW = new Date();
const TODAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
const pad2 = (n) => String(n).padStart(2, '0');

function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}

// 与渲染层 addMonthsClamp 同口径：目标月天数不够时压到月末
function addMonths(d, n) {
  const y = d.getFullYear();
  const m = d.getMonth() + n;
  const dayOfMonth = d.getDate();
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(dayOfMonth, last));
}

const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// 本地日期 + 时分 → ISO 串（createdAt/updatedAt 这类元数据，与程序写入格式一致）
function stamp(d, hh, mm) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm, 0, 0).toISOString();
}

// 巡查记录的 time 字段是「本地日期T时分」，不带时区
const timeAt = (d, hh, mm) => `${ymd(d)}T${pad2(hh)}:${pad2(mm)}`;

/**
 * 反推「上次巡查日」：已知想让它哪天到期（due），再按 cycle 往前推。
 *
 * 直接做一次「减 months」在月末会被 clamp 影响（比如 3-31 减 2 月得 1-31，
 * 再 +2 月又变 3-31 没问题；但 1-31 减 2 月得 11-30，再 +2 月只得 1-30，
 * 差一天就会从「今天到期」掉成「逾期 1 天」）。这里用几次微调把它钉准。
 */
function baseForDue(due, months) {
  let base = addMonths(due, -months);
  for (let i = 0; i < 6 && addMonths(base, months).getTime() < due.getTime(); i += 1) {
    base = addDays(base, 1);
  }
  for (let i = 0; i < 6 && addMonths(base, months).getTime() > due.getTime(); i += 1) {
    base = addDays(base, -1);
  }
  return base;
}

const nDaysAgo = (n) => addDays(TODAY, -n);
const nDaysLater = (n) => addDays(TODAY, n);

/* ---------- 到期三种时间点：正常(+20 天) / 逾期(-10 天) / 即将到期(今天) ---------- */
const DUE_OK = nDaysLater(20);   // cycle=1 每月，落在 7 天之外 → 正常
const DUE_OVER = nDaysAgo(10);   // cycle=3 季度，已过 10 天 → 逾期

/**
 * 「即将到期」这个锚点：理想是今天到期，但月末 clamp 会把某几天跳过去，
 * 精确反推不出来。比如 cycle=2、今天 4-29，两个月前是 2 月，只有 28 天，
 * 无论上次巡查写 2-28 还是 3-1，加两个月都只能落到 4-28 或 5-1，
 * 4-29 / 4-30 够不着。这时退到「N 天后到期」，状态仍是 7 天内的即将到期。
 *
 * 做法：在 0~7 天里从小到大试，第一个能精确反推的就用。
 * 7 天内一定有解（缺口最多连 3 天，如 4-29、4-30 → 5-1）。
 */
function soonAnchor(months) {
  for (let off = 0; off <= 7; off += 1) {
    const due = nDaysLater(off);
    const base = baseForDue(due, months);
    if (addMonths(base, months).getTime() === due.getTime()) return { base: base, due: due };
  }
  // 理论上到不了这里，兜底保证仍是 soon
  const due = nDaysLater(1);
  return { base: baseForDue(due, months), due: due };
}

const SOON = soonAnchor(2);                // cycle=2 双月
const DUE_SOON = SOON.due;
const LAST_P3 = SOON.base;                 // 约 2 个月前

const LAST_P1 = baseForDue(DUE_OK, 1);     // 约 1 个月前
const LAST_P2 = baseForDue(DUE_OVER, 3);   // 约 3 个月前

/* ---------- 1. 场所台账：5 家，覆盖 正常 / 逾期 / 即将到期 / 未巡查 / 不提醒 ---------- */
const PLACES = [
  {
    id: 'demo-place-01',
    name: '老陈家常菜馆',
    address: '槐荫里小区 1 栋 3 号门市（育才路 26 号）',
    licenseName: '重庆老陈家常菜馆',
    licenseAddress: '重庆市江城区云台街道育才路 26 号',
    legalPerson: '陈立群',
    phone: '13800000001',
    type: '小餐饮',
    cycle: 1,
    remark: '从业人员 4 人，主营家常炒菜，食品经营许可证在有效期内。',
    photos: [],
    createdAt: stamp(nDaysAgo(200), 9, 20),
    updatedAt: stamp(LAST_P1, 10, 20)
  },
  {
    id: 'demo-place-02',
    name: '清溪便利店',
    address: '清溪园 5 栋 1-2 号门市',
    licenseName: '重庆清溪商贸有限公司',
    licenseAddress: '重庆市江城区云台街道育才路 18 号附 12 号',
    legalPerson: '何永强',
    phone: '13800000002',
    type: '小食品店',
    cycle: 3,
    remark: '兼营快递代收，日均客流约 200 人，有预包装食品销售。',
    photos: [],
    createdAt: stamp(nDaysAgo(250), 14, 0),
    updatedAt: stamp(LAST_P2, 15, 40)
  },
  {
    id: 'demo-place-03',
    name: '小吴美容美发店',
    address: '槐荫里小区 2 栋 6 号门市',
    licenseName: '小吴美容美发店',
    licenseAddress: '重庆市江城区云台街道槐荫里小区 2 栋 6 号',
    legalPerson: '吴小梅',
    phone: '13800000003',
    type: '小美容美发',
    cycle: 2,
    remark: '经营染发、烫发项目，使用化妆品需索取供货商资质。',
    photos: [],
    createdAt: stamp(nDaysAgo(180), 10, 30),
    updatedAt: stamp(LAST_P3, 16, 20)
  },
  {
    id: 'demo-place-04',
    name: '槐荫宾馆',
    address: '育才路 18 号 2-3 层',
    licenseName: '重庆槐荫宾馆有限公司',
    licenseAddress: '重庆市江城区云台街道育才路 18 号',
    legalPerson: '赵德海',
    phone: '023-88880000',
    type: '小旅馆',
    cycle: 6,
    remark: '客房 38 间，需落实住宿实名登记和消防通道管理。',
    photos: [],
    createdAt: stamp(nDaysAgo(40), 11, 0),
    updatedAt: stamp(nDaysAgo(40), 11, 0)
  },
  {
    id: 'demo-place-05',
    name: '育才路再生资源回收点',
    address: '育才路 7 号旁',
    licenseName: '育才路再生资源回收点',
    licenseAddress: '重庆市江城区云台街道育才路 7 号旁',
    legalPerson: '孙大山',
    phone: '13800000004',
    type: '其他',
    cycle: 0,
    remark: '街道备案的临时回收点，重点看堆放高度和消防器材。',
    photos: [],
    createdAt: stamp(nDaysAgo(300), 9, 0),
    updatedAt: stamp(nDaysAgo(130), 10, 30)
  }
];

/* ---------- 2. 巡查记录：5 条，覆盖 无问题×2 / 待整改逾期 / 已整改 / 已复查 ---------- */
const REC_P1_OLD = addDays(LAST_P1, -66);   // 老陈家常菜馆上一次巡查
const REC_P5 = nDaysAgo(150);               // 回收点那次巡查

const RECORDS = [
  {
    id: 'demo-record-01',
    placeId: 'demo-place-01',
    placeName: '老陈家常菜馆',
    address: '槐荫里小区 1 栋 3 号门市（育才路 26 号）',
    time: timeAt(REC_P1_OLD, 9, 40),
    inspector: '木狐禅',
    content: '检查证照公示、从业人员健康证、后厨环境卫生、燃气管道和灭火器配置。',
    problem: '',
    rectify: '',
    photos: [],
    createdAt: stamp(REC_P1_OLD, 9, 50),
    updatedAt: stamp(REC_P1_OLD, 9, 50)
  },
  {
    id: 'demo-record-02',
    placeId: 'demo-place-01',
    placeName: '老陈家常菜馆',
    address: '槐荫里小区 1 栋 3 号门市（育才路 26 号）',
    time: timeAt(LAST_P1, 10, 15),
    inspector: '木狐禅',
    content: '复查燃气软管更换情况，检查灭火器压力表和疏散通道，核对进货查验台账。',
    problem: '',
    rectify: '',
    photos: [],
    createdAt: stamp(LAST_P1, 10, 20),
    updatedAt: stamp(LAST_P1, 10, 20)
  },
  {
    id: 'demo-record-03',
    placeId: 'demo-place-02',
    placeName: '清溪便利店',
    address: '清溪园 5 栋 1-2 号门市',
    time: timeAt(LAST_P2, 15, 30),
    inspector: '木狐禅',
    content: '检查食品保质期、临期食品专区、消防设施和店内用电线路。',
    problem: '货架上有 3 袋临期面包未设专区标识；店内 1 具灭火器压力表指针在红区，已过期。',
    rectify: '',
    fixState: 'pending',
    fixDue: ymd(addDays(LAST_P2, 16)),
    fixAt: '',
    recheckAt: '',
    photos: [],
    createdAt: stamp(LAST_P2, 15, 40),
    updatedAt: stamp(LAST_P2, 15, 40)
  },
  {
    id: 'demo-record-04',
    placeId: 'demo-place-03',
    placeName: '小吴美容美发店',
    address: '槐荫里小区 2 栋 6 号门市',
    time: timeAt(LAST_P3, 16, 10),
    inspector: '木狐禅',
    content: '检查染发烫发产品进货台账、化妆品标签、用电线路和消防通道。',
    problem: '烫染产品未建立进货查验台账；二楼插座私拉接线板。',
    rectify: '已补建进货台账并留存供货商资质；拆除私拉接线板，改由固定插座供电。',
    fixState: 'done',
    fixDue: ymd(addDays(LAST_P3, 17)),
    fixAt: ymd(addDays(LAST_P3, 12)),
    recheckAt: '',
    photos: [],
    createdAt: stamp(LAST_P3, 16, 20),
    updatedAt: stamp(addDays(LAST_P3, 12), 9, 30)
  },
  {
    id: 'demo-record-05',
    placeId: 'demo-place-05',
    placeName: '育才路再生资源回收点',
    address: '育才路 7 号旁',
    time: timeAt(REC_P5, 10, 0),
    inspector: '木狐禅',
    content: '检查废品堆放高度、消防器材配置、是否存在占道经营。',
    problem: '废纸板堆放高度超过 2 米且紧邻配电箱，存在火灾风险。',
    rectify: '已将堆放高度降至 1.5 米以下，配电箱周边 1 米内清空，增设 2 具灭火器。',
    fixState: 'recheck',
    fixDue: ymd(addDays(REC_P5, 15)),
    fixAt: ymd(addDays(REC_P5, 8)),
    recheckAt: ymd(addDays(REC_P5, 20)),
    photos: [],
    createdAt: stamp(REC_P5, 10, 10),
    updatedAt: stamp(addDays(REC_P5, 20), 10, 30)
  }
];

/* ---------- 3. 人口台账：5 人，覆盖 独居老人 / 残疾人 / 低保重病 / 普通 / 留守儿童 ---------- */
const PEOPLE = [
  {
    id: 'demo-person-01',
    grid: '第一网格',
    community: '槐荫里小区',
    building: '3 栋',
    room: '2-1',
    hukouAddr: '重庆市江城区云台街道育才路 42 号 3 单元 5-2',
    name: '周素英',
    gender: '女',
    ethnicity: '汉族',
    idCard: idCard('50019919520315002'),
    phone: '023-88880001',
    ownership: '业主',
    special: ['独居老人', '低保户'],
    remark: '子女在广东务工，每月至少入户走访一次。',
    createdAt: stamp(nDaysAgo(104), 9, 0),
    updatedAt: stamp(nDaysAgo(20), 17, 0)
  },
  {
    id: 'demo-person-02',
    grid: '第一网格',
    community: '槐荫里小区',
    building: '5 栋',
    room: '1-3',
    hukouAddr: '重庆市江城区云台街道槐荫村 12 组 36 号',
    name: '冯国强',
    gender: '男',
    ethnicity: '汉族',
    idCard: idCard('50019919781102001'),
    phone: '13800000005',
    ownership: '业主',
    special: ['残疾人'],
    remark: '肢体二级残疾，靠轮椅出行，单元门口 3 级台阶待改造。',
    createdAt: stamp(nDaysAgo(104), 9, 5),
    updatedAt: stamp(nDaysAgo(24), 11, 0)
  },
  {
    id: 'demo-person-03',
    grid: '第二网格',
    community: '清溪园',
    building: '2 栋',
    room: '3-2',
    hukouAddr: '重庆市江城区双溪街道望江路 9 号 2 单元 4-1',
    name: '罗桂香',
    gender: '女',
    ethnicity: '汉族',
    idCard: idCard('50019919640721002'),
    phone: '13800000006',
    ownership: '租户',
    special: ['低保户', '重病人员'],
    remark: '高血压、糖尿病，长期服药，与老伴同住。',
    createdAt: stamp(nDaysAgo(104), 9, 10),
    updatedAt: stamp(nDaysAgo(26), 15, 30)
  },
  {
    id: 'demo-person-04',
    grid: '第二网格',
    community: '清溪园',
    building: '7 栋',
    room: '1-1',
    hukouAddr: '重庆市江城区云台街道育才路 18 号 7 栋 1-1',
    name: '邓伟',
    gender: '男',
    ethnicity: '汉族',
    idCard: idCard('50019919900509003'),
    phone: '13800000007',
    ownership: '业主',
    special: [],
    remark: '上班族，工作日白天不在家，有事晚上联系。',
    createdAt: stamp(nDaysAgo(63), 16, 20),
    updatedAt: stamp(nDaysAgo(63), 16, 20)
  },
  {
    id: 'demo-person-05',
    grid: '第三网格',
    community: '槐荫里小区',
    building: '1 栋',
    room: '4-2',
    hukouAddr: '重庆市江城区云台街道槐荫村 5 组 18 号',
    name: '杨晓雯',
    gender: '女',
    ethnicity: '汉族',
    idCard: idCard('50019920170912004'),
    phone: '13800000008',
    ownership: '家属',
    special: ['留守儿童'],
    remark: '父母在广东务工，随外婆居住，联系电话为外婆手机号。',
    createdAt: stamp(nDaysAgo(55), 10, 0),
    updatedAt: stamp(nDaysAgo(55), 10, 0)
  }
];

/* ---------- 4. 工作记录：5 条，覆盖 走访 / 巡查 / 会议 / 调解+材料 / 待办完成 ---------- */
const TODO_DONE_DAY = nDaysAgo(20);          // 已完成那条待办的日子，工作记录要与之同日

const LOGS = [
  {
    id: 'demo-log-01',
    date: ymd(nDaysAgo(20)),
    content:
      '与街道民政科一同走访槐荫里小区 3 栋独居老人周素英，了解近期身体和用药情况，代购降压药、送防滑垫，检查家中燃气软管和烟感报警器。',
    thought:
      '老人最担心的不是钱，是突发状况没人知道。留了联系卡，打算纳入每周电话问候名单。',
    createdAt: stamp(nDaysAgo(20), 17, 10),
    updatedAt: stamp(nDaysAgo(20), 17, 10)
  },
  {
    id: 'demo-log-02',
    date: ymd(nDaysAgo(19)),
    content:
      '巡查老陈家常菜馆、清溪便利店等 4 家场所，重点检查燃气、灭火器和食品安全，现场督促便利店把临期食品单独设区。',
    thought:
      '便利店问题反复出现，说明只靠巡查不够，准备在商户群里发一份临期食品管理的图文提示。',
    createdAt: stamp(nDaysAgo(19), 17, 30),
    updatedAt: stamp(nDaysAgo(19), 17, 30)
  },
  {
    id: 'demo-log-03',
    date: ymd(nDaysAgo(18)),
    content:
      '参加街道第四季度消防安全工作会议，领回《冬季火灾防控工作方案》，会后梳理辖区独居老人、群租房和“九小场所”底数。',
    thought:
      '冬季是火灾高发期，独居老人用火用电是重点，下周要联合网格员逐户排查。',
    createdAt: stamp(nDaysAgo(18), 18, 0),
    updatedAt: stamp(nDaysAgo(18), 18, 0)
  },
  {
    id: 'demo-log-04',
    date: ymd(nDaysAgo(17)),
    content:
      '上午调解清溪园 5 栋 2-3 与 3-4 的漏水纠纷，双方就维修费用分担达成一致；下午整理本月场所巡查台账，撰写工作小结。',
    thought:
      '漏水纠纷关键是先固定证据再谈钱。这次请物业现场拍照，双方都没再争。',
    createdAt: stamp(nDaysAgo(17), 18, 20),
    updatedAt: stamp(nDaysAgo(17), 18, 20)
  },
  {
    id: 'demo-log-05',
    date: ymd(TODO_DONE_DAY),
    content:
      '【待办完成】通知辖区餐饮单位参加食品安全培训：已电话通知 12 家，微信群里再发一次，确认 9 家派人参加。',
    thought: '',
    todoId: 'demo-todo-04',
    createdAt: stamp(TODO_DONE_DAY, 11, 20),
    updatedAt: stamp(TODO_DONE_DAY, 11, 20)
  }
];

/* ---------- 5. 待办：5 条，覆盖 重要本周到期 / 已逾期 / 下月 / 已完成 / 次要无期限 ---------- */
const TODOS = [
  {
    id: 'demo-todo-01',
    title: '完成槐荫里社区就业一条街基本情况书面材料',
    note: '摸清门市数量、经营业态、从业人员和遗留问题，本月底前报街道社事中心。',
    dueDate: ymd(nDaysLater(2)),
    priority: 'high',
    done: false,
    doneAt: '',
    createdAt: stamp(nDaysAgo(12), 9, 0),
    updatedAt: stamp(nDaysAgo(12), 9, 0)
  },
  {
    id: 'demo-todo-02',
    title: '联系燃气公司上门检查周素英家燃气管道',
    note: '老人反映灶具打火不畅，已留电话。',
    dueDate: ymd(nDaysAgo(24)),
    priority: 'high',
    done: false,
    doneAt: '',
    createdAt: stamp(nDaysAgo(26), 16, 0),
    updatedAt: stamp(nDaysAgo(26), 16, 0)
  },
  {
    id: 'demo-todo-03',
    title: '整理本月场所巡查台账并上报',
    note: '含巡查记录、隐患整改情况和现场照片。',
    dueDate: ymd(nDaysLater(20)),
    priority: 'normal',
    done: false,
    doneAt: '',
    createdAt: stamp(nDaysAgo(8), 9, 30),
    updatedAt: stamp(nDaysAgo(8), 9, 30)
  },
  {
    id: 'demo-todo-04',
    title: '通知辖区餐饮单位参加食品安全培训',
    note: '街道统一组织，上午 9 点，街道三楼会议室。',
    dueDate: ymd(TODO_DONE_DAY),
    priority: 'normal',
    done: true,
    doneAt: ymd(TODO_DONE_DAY),
    createdAt: stamp(nDaysAgo(23), 10, 0),
    updatedAt: stamp(TODO_DONE_DAY, 11, 20)
  },
  {
    id: 'demo-todo-05',
    title: '更新社区特殊人群台账',
    note: '补充新迁入的独居老人、残疾人信息。',
    dueDate: '',
    priority: 'low',
    done: false,
    doneAt: '',
    createdAt: stamp(nDaysAgo(7), 9, 0),
    updatedAt: stamp(nDaysAgo(7), 9, 0)
  }
];

/* ---------- 6. 走访记录：5 条，特殊人群 3 条 + 企业 2 条，4 条待跟进 1 条无需 ---------- */
const VISITS = [
  {
    id: 'demo-visit-01',
    date: ymd(nDaysAgo(20)),
    category: 'special',
    subType: '独居老人',
    target: '周素英',
    personId: 'demo-person-01',
    visitors: '木狐禅、网格员陈晓燕',
    way: '入户走访',
    situation: '老人独居，子女在广东务工，近期血压偏高，行动尚可，家中燃气软管老化。',
    need: '希望有人帮忙代购常用药，夜间起夜怕摔倒。',
    help: '代购降压药并送防滑垫，留下社区联系卡，纳入每周电话问候名单。',
    safety: '检查燃气软管、灶具和烟感报警器，现场更换软管一根。',
    publicity: '宣传冬季用火用电安全和防范养老诈骗知识。',
    followup: '两周内回访，确认防滑垫使用情况，跟进燃气软管更换。',
    photos: [],
    remark: '',
    createdAt: stamp(nDaysAgo(20), 17, 0),
    updatedAt: stamp(nDaysAgo(20), 17, 0)
  },
  {
    id: 'demo-visit-02',
    date: ymd(nDaysAgo(24)),
    category: 'special',
    subType: '残疾人',
    target: '冯国强',
    personId: 'demo-person-02',
    visitors: '木狐禅',
    way: '入户走访',
    situation: '肢体二级残疾，靠轮椅出行，单元门口有 3 级台阶，出门需要家人背。',
    need: '希望申请无障碍坡道改造。',
    help: '现场拍照测量，协助填写《残疾人家庭无障碍改造申请表》，已交街道残联。',
    safety: '检查室内电线、插座和取暖设备，未发现隐患。',
    publicity: '宣传残疾人两项补贴和辅助器具适配政策。',
    followup: '等街道残联审批结果，预计下月现场勘测。',
    photos: [],
    remark: '',
    createdAt: stamp(nDaysAgo(24), 11, 10),
    updatedAt: stamp(nDaysAgo(24), 11, 10)
  },
  {
    id: 'demo-visit-03',
    date: ymd(nDaysAgo(26)),
    category: 'special',
    subType: '低保户',
    target: '罗桂香',
    personId: 'demo-person-03',
    visitors: '木狐禅',
    way: '电话走访',
    situation: '老人因糖尿病并发症在区人民医院住院，老伴陪护，家中暂时无人。',
    need: '咨询住院费用报销和医疗救助申请流程。',
    help: '告知医保报销比例和医疗救助申请材料，约定出院后上门协助办理。',
    safety: '',
    publicity: '宣传医保政策和防范电信诈骗提醒。',
    followup: '',
    photos: [],
    remark: '电话走访，未入户。',
    createdAt: stamp(nDaysAgo(26), 15, 40),
    updatedAt: stamp(nDaysAgo(26), 15, 40)
  },
  {
    id: 'demo-visit-04',
    date: ymd(nDaysAgo(14)),
    category: 'company',
    subType: '餐饮',
    target: '老陈家常菜馆',
    personId: '',
    visitors: '木狐禅、街道应急办刘成',
    way: '现场走访',
    situation: '店内 4 名员工，主营家常菜，日均约 60 桌，近期客流回升；老板反映招工难，洗碗工缺 2 人。',
    need: '希望社区帮忙发布招工信息，咨询小微企业社保补贴政策。',
    help: '记录用工需求，已推送到社区就业服务群；告知社保补贴申领渠道。',
    safety: '检查燃气报警器、灭火器和后厨排烟，2 具灭火器压力正常，燃气软管已于上月更换。',
    publicity: '宣传食品安全“两个责任”、小微企业纾困政策和反诈知识。',
    followup: '一周内回访招工落实情况。',
    photos: [],
    remark: '',
    createdAt: stamp(nDaysAgo(14), 16, 30),
    updatedAt: stamp(nDaysAgo(14), 16, 30)
  },
  {
    id: 'demo-visit-05',
    date: ymd(nDaysAgo(13)),
    category: 'company',
    subType: '宾馆',
    target: '槐荫宾馆',
    personId: '',
    visitors: '木狐禅',
    way: '现场走访',
    situation: '客房 38 间，入住率约七成，前台反映近期有外地人员长租，登记较规范。',
    need: '希望社区协助开展一次员工消防演练。',
    help: '约定本月内联合街道应急办上门组织演练。',
    safety: '检查疏散通道、应急照明、灭火器和客房烟感，二楼东侧疏散指示牌不亮。',
    publicity: '宣传旅馆业实名登记规定、消防常识和防范非法集资。',
    followup: '两周内组织消防演练，督促更换疏散指示牌。',
    photos: [],
    remark: '',
    createdAt: stamp(nDaysAgo(13), 15, 20),
    updatedAt: stamp(nDaysAgo(13), 15, 20)
  }
];

/* ---------- 执行 ---------- */
const store = new LedgerStore(DATA_DIR).init();
if (store.readOnly) {
  console.error('数据目录处于只读模式：' + store.versionError);
  process.exit(1);
}

const tables = [
  ['places', PLACES],
  ['records', RECORDS],
  ['people', PEOPLE],
  ['logs', LOGS],
  ['todos', TODOS],
  ['visits', VISITS]
];

tables.forEach(([name, rows]) => {
  const n = store.replaceTable(name, rows);
  console.log(`  ${name.padEnd(8)} 写入 ${n} 条`);
});
store.flush();

console.log('\n完成，当前条数：', JSON.stringify(store.counts()));
console.log('数据目录：', path.resolve(DATA_DIR));
console.log('基准日期：', ymd(TODAY));
console.log(
  '到期三个锚点：正常 ' + ymd(DUE_OK) + ' / 逾期 ' + ymd(DUE_OVER) + ' / 今天 ' + ymd(DUE_SOON)
);
console.log('身份证示例（校验位已算）：', PEOPLE.map((p) => p.idCard).join(' '));

/**
 * 为什么要相对日期：
 *
 * 第一版把所有日期写死在 2026-11 月底，播完当天状态是全的；但程序里的
 * 「逾期 / 即将到期」是拿巡查日 + cycle 跟当天比出来的，过半个月再跑这份
 * 示例，本来「今天到期」的那家就变成「逾期 16 天」，五种状态只剩四种，
 * 验收脚本第 3 条必挂。
 *
 * 现在改成：只写「相对今天第几天」，到期日反过来推算上次巡查日
 * （baseForDue）。隔一个月、一年再跑，状态覆盖都一样。
 */
