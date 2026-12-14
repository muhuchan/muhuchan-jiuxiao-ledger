const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Menu,
  clipboard,
  protocol
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { LedgerStore, Settings, TABLES, SCHEMA_VERSION } = require('./store');

const APP_TITLE = '社区个人工作资料管理';

// 默认数据目录：不写死盘符。首次启动会弹窗让用户自己选，这里只负责给选择框
// 一个合理的初始位置，以及用户点「取消」时的兜底。跟着当前登录用户走，
// 别人克隆源码或换台电脑跑，不会指向一个不存在的路径。
// 注意：已装过的机器配置里存着 dataDir，走的是配置，不受这里影响。
function defaultDataDir() {
  try {
    return path.join(app.getPath('documents'), '社区台账');
  } catch (e) {
    return path.join(app.getPath('userData'), '社区台账数据');
  }
}

// 照片专用协议。直接用 file:// 会被 Electron 拦掉（图片显示不出来），
// 自定义协议还能顺便做目录穿越校验，只允许读 photos 目录里的文件。
const PHOTO_SCHEME = 'ledger-photo';
const PHOTO_HOST = 'p';
const PHOTO_BASE = `${PHOTO_SCHEME}://${PHOTO_HOST}/`;

protocol.registerSchemesAsPrivileged([
  {
    scheme: PHOTO_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true }
  }
]);

// 配置目录固定为英文名，保证开发版与安装版共用同一份设置（数据目录、密码提示等）
// 必须在 app ready 之前设置，否则不生效
try {
  if (process.env.LEDGER_USER_DATA) {
    // 仅供调试/自动化测试隔离使用
    app.setPath('userData', process.env.LEDGER_USER_DATA);
  } else if (app.isPackaged) {
    app.setPath('userData', path.join(app.getPath('appData'), 'jiuxiao-ledger'));
  }
} catch (e) {
  // 极端情况下设置失败也不影响启动，走 Electron 默认目录
}

let win = null;
let store = null;
let settings = null;
let config = { dataDir: '' };
let bootError = '';

/** 注册照片协议：ledger-photo://p/2026-11/xxx.jpg → 数据目录\photos\2026-11\xxx.jpg */
function registerPhotoProtocol() {
  let photoLogs = 0;
  const MIME = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };
  protocol.handle(PHOTO_SCHEME, async (request) => {
    try {
      const u = new URL(request.url);
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
      if (!rel) return new Response('bad request', { status: 400 });
      const rootDir = path.resolve(store.photoDir);
      const full = path.resolve(path.join(rootDir, rel));
      // 只允许读 photos 目录内的文件，防止 ../ 穿越
      if (full !== rootDir && !full.startsWith(rootDir + path.sep)) {
        logLine('photo', '拒绝越权访问 ' + request.url);
        return new Response('forbidden', { status: 403 });
      }
      if (!fs.existsSync(full)) {
        logLine('photo', '文件不存在 ' + full);
        return new Response('not found', { status: 404 });
      }
      // 不用 net.fetch 读 file://：返回的响应头不对，img 解码不出来。
      // 自己读文件、自己给 Content-Type 最稳。
      const buf = fs.readFileSync(full);
      const ext = path.extname(full).toLowerCase();
      if (photoLogs < 5) {
        photoLogs += 1;
        logLine('photo', `返回 ${rel} ${buf.length} 字节 ${MIME[ext] || '?'}`);
      }
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': MIME[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        }
      });
    } catch (e) {
      logLine('photo', '读取异常 ' + request.url + ' → ' + (e && e.message));
      return new Response('error', { status: 500 });
    }
  });
}

/** 是否有 v1 格式的内嵌照片 / 旧版数据结构，需要迁移 */
function detectMigration(s) {
  const hasInline = (arr) =>
    arr.some((it) => Array.isArray(it.photos) && it.photos.some((v) => /^data:image\//i.test(String(v))));
  const photos = hasInline(s.list('places')) || hasInline(s.list('records')) || hasInline(s.list('visits'));
  const schemaOld = ['data.json', 'population.json', 'worklogs.json', 'todos.json'].some((f) => {
    const doc = s.docs[f];
    return doc && (Number(doc.version) || 1) < SCHEMA_VERSION;
  });
  return { photos, schemaOld };
}

/* ---------- 密码 ---------- */

let authFails = 0;
let lockUntil = 0;

function hashPassword(pwd, salt) {
  return crypto.scryptSync(String(pwd), salt, 64).toString('hex');
}

function setPassword(pwd) {
  if (!pwd || String(pwd).length < 6) throw new Error('密码至少 6 位');
  const salt = crypto.randomBytes(16).toString('hex');
  settings.set('passwordSalt', salt);
  settings.set('passwordHash', hashPassword(pwd, salt));
  return true;
}

function checkPassword(pwd) {
  if (!settings.hasPassword()) return true;
  const now = Date.now();
  if (now < lockUntil) {
    throw new Error(`密码错误次数过多，请 ${Math.ceil((lockUntil - now) / 1000)} 秒后再试`);
  }
  const okFlag = hashPassword(pwd, settings.get('passwordSalt')) === settings.get('passwordHash');
  if (!okFlag) {
    authFails += 1;
    if (authFails >= 5) {
      lockUntil = Date.now() + 60 * 1000;
      authFails = 0;
      throw new Error('密码错误次数过多，已锁定 1 分钟');
    }
    throw new Error(`密码不对，还可再试 ${5 - authFails} 次`);
  }
  authFails = 0;
  return true;
}

/* ---------- 配置 ---------- */

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readConfig() {
  try {
    const p = configPath();
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    /* 配置损坏则重新生成 */
  }
  return { dataDir: '' };
}

function writeConfig(cfg) {
  const p = configPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf8');
  config = cfg;
}

/* ---------- 启动流程 ---------- */

async function ensureDataDir() {
  // 1. 配置里有且目录可用，直接用
  if (config.dataDir) {
    try {
      fs.mkdirSync(config.dataDir, { recursive: true });
      fs.accessSync(config.dataDir, fs.constants.W_OK);
      return config.dataDir;
    } catch (e) {
      /* 目录不可用，继续往下问 */
    }
  }

  // 2. 首次启动：让用户选
  const res = await dialog.showOpenDialog({
    title: '选择数据存放位置（建议放在空间较大、方便备份的位置）',
    defaultPath: defaultDataDir(),
    properties: ['openDirectory', 'createDirectory'],
    buttonLabel: '就放这里'
  });

  let dir = res.canceled || !res.filePaths.length ? defaultDataDir() : res.filePaths[0];

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
  } catch (e) {
    // 3. 选的位置不可写，退回用户目录
    dir = path.join(app.getPath('userData'), 'data');
    fs.mkdirSync(dir, { recursive: true });
  }

  writeConfig({ dataDir: dir });
  return dir;
}

async function bootstrap() {
  config = readConfig();
  logLine('boot', '配置数据目录：' + (config.dataDir || '（未设置，将弹窗询问）'));
  const dataDir = await ensureDataDir();
  logLine('boot', '使用数据目录：' + dataDir);

  try {
    store = new LedgerStore(dataDir).init();
    settings = new Settings(dataDir);
    registerPhotoProtocol();
    bootError = store.lastError || '';

    if (store.readOnly) {
      // 数据来自更新版本的软件：一个字都不写，只让用户看
      bootError = store.versionError;
      logLine('boot', '进入只读模式：' + store.versionError);
    } else {
      const need = detectMigration(store);
      if (need.photos || need.schemaOld) {
        // 迁移前先按原样存一份（含 base64 照片），出问题能退回去
        try {
          const snap = store.backupNow();
          logLine('migrate', '迁移前快照：' + snap.name);
        } catch (e) {
          logLine('migrate', '迁移前备份失败：' + e.message);
        }
        const up = store.upgradeSchema();
        const mp = store.migratePhotos();
        if (mp.moved) logLine('migrate', '照片搬到独立文件：' + mp.moved + ' 张');
        if (up.changed) {
          logLine('migrate', '数据结构升级到 v' + SCHEMA_VERSION + '：' + up.changed + ' 个文件');
        }
        if (mp.moved || up.changed) {
          try {
            store.backupNow();
          } catch (e) {
            /* 迁移后备份失败不影响使用 */
          }
        }
      }
      store.backupOnStart();
    }
    logLine('boot', '数据就绪：' + JSON.stringify(store.counts()));
  } catch (e) {
    bootError = '数据文件初始化失败：' + e.message;
    logLine('boot', '数据初始化出错：' + e.message);
    store = new LedgerStore(dataDir);
    settings = new Settings(dataDir);
  }

  createWindow();
}

/* ---------- 启动日志 ---------- */

function logLine(tag, msg) {
  try {
    const p = path.join(app.getPath('userData'), 'startup.log');
    const line = new Date().toISOString() + ' [' + tag + '] ' + msg + '\n';
    fs.appendFileSync(p, line, 'utf8');
  } catch (e) {
    /* 日志失败不影响使用 */
  }
}

/* ---------- 窗口 ---------- */

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1000,
    minHeight: 620,
    title: APP_TITLE,
    backgroundColor: '#f5f6f8',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // 显示窗口：ready-to-show 可能因为渲染异常永不触发，必须加兜底，否则会出现「进程在跑但看不到窗口」
  let shown = false;
  const doShow = (why) => {
    if (shown || !win || win.isDestroyed()) return;
    shown = true;
    win.show();
    win.focus();
    logLine('window', '窗口已显示（' + why + '）');
  };

  win.once('ready-to-show', () => {
    logLine('window', 'ready-to-show');
    doShow('ready-to-show');
    if (process.argv.includes('--dev')) win.webContents.openDevTools();
  });

  // 兜底：无论渲染是否完成，2.5 秒后一定把窗口显示出来
  setTimeout(() => doShow('兜底定时器'), 2500);

  win.webContents.on('did-finish-load', () => logLine('page', '页面加载完成'));
  win.webContents.on('did-fail-load', (e, code, desc, url) => {
    logLine('page', '加载失败 code=' + code + ' ' + desc + ' ' + url);
    doShow('加载失败兜底');
    dialog.showErrorBox('界面加载失败', '错误代码：' + code + '\n' + desc + '\n路径：' + url);
  });
  win.webContents.on('render-process-gone', (e, details) => {
    logLine('crash', '渲染进程退出：' + JSON.stringify(details));
  });
  win.webContents.on('console-message', (e, level, message, line, source) => {
    if (level >= 2) logLine('console', message + ' @' + (source || '') + ':' + line);
  });
  win.webContents.on('preload-error', (e, p, err) => {
    logLine('preload', p + ' 出错：' + (err && err.message));
  });

  // F12 开发者工具，F5 刷新
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools();
      e.preventDefault();
    }
    if (input.type === 'keyDown' && input.key === 'F5') {
      win.webContents.reload();
      e.preventDefault();
    }
  });

  // 调试辅助：设置了 SHOT_PATH 时，界面加载完自动截图并退出（正常使用不会触发）
  if (process.env.SHOT_PATH) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (process.env.SHOT_JS_FILE && fs.existsSync(process.env.SHOT_JS_FILE)) {
            await win.webContents.executeJavaScript(fs.readFileSync(process.env.SHOT_JS_FILE, 'utf8'));
          }
          await new Promise((r) => setTimeout(r, 600));
          const img = await win.webContents.capturePage();
          fs.writeFileSync(process.env.SHOT_PATH, img.toPNG());
        } catch (e) {
          console.error('截图失败', e);
        }
        app.quit();
      }, 2000);
    });
  }

  // 外部链接用系统浏览器打开，绝不在应用内跳转
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('closed', () => {
    win = null;
  });
}

/* ---------- 单实例 ---------- */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    logLine('boot', '启动，版本 ' + app.getVersion());
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: '文件',
          submenu: [
            { label: '打开数据目录', click: () => store && shell.openPath(store.dataDir) },
            { label: '立即备份', click: () => store && store.backupNow() },
            { type: 'separator' },
            { label: '退出', role: 'quit' }
          ]
        },
        {
          label: '视图',
          submenu: [
            { label: '刷新', role: 'reload' },
            { label: '开发者工具', role: 'toggleDevTools' },
            { type: 'separator' },
            { label: '实际大小', role: 'resetZoom' },
            { label: '放大', role: 'zoomIn' },
            { label: '缩小', role: 'zoomOut' }
          ]
        }
      ])
    );
    bootstrap().catch((err) => {
      dialog.showErrorBox('启动失败', (err && err.message) || String(err));
      app.quit();
    });
  });

  app.on('window-all-closed', () => {
    if (store) {
      try {
        store.flush();
      } catch (e) {
        /* 退出时尽力保存 */
      }
    }
    app.quit();
  });
}

/* ---------- IPC ---------- */

function ok(data) {
  return { ok: true, data };
}
function fail(e) {
  return { ok: false, error: e && e.message ? e.message : String(e) };
}

function guard(fn) {
  return async (event, ...args) => {
    try {
      return ok(await fn(...args));
    } catch (e) {
      console.error(e);
      return fail(e);
    }
  };
}

// 应用信息
ipcMain.handle(
  'app:info',
  guard(async () => ({
    mode: 'desktop',
    title: APP_TITLE,
    dataDir: store ? store.dataDir : '',
    counts: store ? store.counts() : { places: 0, records: 0, people: 0, logs: 0, todos: 0, visits: 0 },
    needsPassword: settings ? settings.hasPassword() : false,
    bootError,
    version: app.getVersion(),
    schemaVersion: SCHEMA_VERSION,
    readOnly: store ? store.readOnly : false,
    versionError: store ? store.versionError : '',
    photoBase: PHOTO_BASE,
    photoStats: store ? store.photoStats() : { count: 0, bytes: 0, orphans: 0, orphanBytes: 0 },
    backups: store ? store.listBackups().map((b) => ({ name: b.name, stamp: b.stamp, size: b.size })) : []
  }))
);

// 密码
ipcMain.handle('auth:status', guard(async () => ({ hasPassword: settings.hasPassword() })));
ipcMain.handle('auth:setup', guard(async (pwd) => ({ ok: setPassword(pwd) })));
ipcMain.handle('auth:verify', guard(async (pwd) => ({ ok: checkPassword(pwd) })));
ipcMain.handle(
  'auth:change',
  guard(async (oldPwd, newPwd) => {
    if (settings.hasPassword()) checkPassword(oldPwd);
    return { ok: setPassword(newPwd) };
  })
);
ipcMain.handle(
  'auth:remove',
  guard(async (pwd) => {
    if (settings.hasPassword()) checkPassword(pwd);
    settings.set('passwordHash', '');
    settings.set('passwordSalt', '');
    return { ok: true };
  })
);

// 数据读写
ipcMain.handle('store:getAll', guard(async (name) => store.getAll(name)));
ipcMain.handle('store:put', guard(async (name, obj) => store.put(name, obj)));
ipcMain.handle('store:putMany', guard(async (name, arr) => store.putMany(name, arr)));
ipcMain.handle('store:remove', guard(async (name, id) => store.remove(name, id)));
ipcMain.handle('store:removeMany', guard(async (name, ids) => store.removeMany(name, ids)));
ipcMain.handle('store:clear', guard(async (name) => store.clear(name)));
ipcMain.handle('store:replaceTable', guard(async (name, arr) => store.replaceTable(name, arr)));

// 照片：落盘成 photos/年-月/xxx.jpg，JSON 里只留相对路径
ipcMain.handle('photo:save', guard(async (dataUrl) => ({ rel: store.savePhoto(dataUrl) })));
ipcMain.handle('photo:stats', guard(async () => store.photoStats()));
ipcMain.handle('photo:clean', guard(async () => store.cleanOrphans()));
ipcMain.handle(
  'photo:openDir',
  guard(async () => {
    fs.mkdirSync(store.photoDir, { recursive: true });
    return shell.openPath(store.photoDir);
  })
);

// 完整备份（数据文件 + 照片目录整体复制），存到用户选的文件夹
ipcMain.handle(
  'app:exportFull',
  guard(async () => {
    const res = await dialog.showOpenDialog({
      title: '选择完整备份放到哪（U 盘、网盘同步文件夹都行）',
      defaultPath: app.getPath('desktop'),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '备份到这个文件夹'
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    return Object.assign({ canceled: false }, store.exportFull(res.filePaths[0]));
  })
);

// 目录与备份
ipcMain.handle('app:openDataDir', guard(async () => shell.openPath(store.dataDir)));

ipcMain.handle(
  'app:chooseDataDir',
  guard(async () => {
    const res = await dialog.showOpenDialog({
      title: '选择数据存放位置（改位置不会自动搬数据，请先备份）',
      defaultPath: store.dataDir,
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: '使用此目录'
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const dir = res.filePaths[0];
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
    } catch (e) {
      throw new Error('这个目录不能写入，换一个试试');
    }
    writeConfig(Object.assign({}, config, { dataDir: dir }));
    return { canceled: false, dir };
  })
);

ipcMain.handle('app:backupNow', guard(async () => store.backupNow()));

ipcMain.handle(
  'app:restoreFrom',
  guard(async (file) => {
    let target = file;
    if (!target) {
      const res = await dialog.showOpenDialog({
        title: '选择要恢复的备份文件',
        defaultPath: store.backupDir,
        filters: [
          { name: '备份文件', extensions: ['gz', 'json'] },
          { name: '全部文件', extensions: ['*'] }
        ],
        properties: ['openFile']
      });
      if (res.canceled || !res.filePaths.length) return { canceled: true };
      target = res.filePaths[0];
    }
    const payload = store.readBackup(target);
    // 恢复前先留一手：把当前数据另存一份
    store.backupNow();
    const counts = store.restore(payload);
    store.upgradeSchema();
    const mp = store.migratePhotos();
    return { canceled: false, counts, file: path.basename(target), photosMoved: mp.moved };
  })
);

// 保存文本文件（导出 CSV / 备份 JSON 用），让用户自己选保存位置
ipcMain.handle(
  'app:saveText',
  guard(async (filename, content) => {
    const res = await dialog.showSaveDialog({
      title: '保存文件',
      defaultPath: path.join(app.getPath('desktop'), filename),
      filters: [
        { name: 'CSV 表格', extensions: ['csv'] },
        { name: 'JSON 备份', extensions: ['json'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, content, 'utf8');
    return { canceled: false, file: res.filePath };
  })
);

// 保存二进制文件（导出真正的 .xlsx 用），收到 base64 后解码写盘
ipcMain.handle(
  'app:saveBinary',
  guard(async (filename, base64) => {
    const isXlsx = /\.xlsx$/i.test(filename);
    const res = await dialog.showSaveDialog({
      title: '保存表格',
      defaultPath: path.join(app.getPath('desktop'), filename),
      filters: isXlsx
        ? [{ name: 'Excel 表格', extensions: ['xlsx'] }, { name: '全部文件', extensions: ['*'] }]
        : [{ name: '全部文件', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    fs.writeFileSync(res.filePath, Buffer.from(String(base64), 'base64'));
    return { canceled: false, file: res.filePath };
  })
);

// 复制文本到剪贴板（工作记录「复制给 AI」用）
ipcMain.handle(
  'app:copyText',
  guard(async (text) => {
    clipboard.writeText(String(text == null ? '' : text));
    return true;
  })
);

// 从浏览器版导出的 JSON 迁移
ipcMain.handle(
  'app:importJSON',
  guard(async () => {
    const res = await dialog.showOpenDialog({
      title: '选择浏览器版导出的完整备份 JSON',
      defaultPath: app.getPath('downloads'),
      filters: [{ name: 'JSON 备份', extensions: ['json'] }],
      properties: ['openFile']
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true };
    const payload = store.readBackup(res.filePaths[0]);
    store.backupNow();
    const counts = store.restore(payload);
    store.upgradeSchema();
    const mp = store.migratePhotos();
    return { canceled: false, counts, file: path.basename(res.filePaths[0]), photosMoved: mp.moved };
  })
);
