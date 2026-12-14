/**
 * 本地文件存储层（多文件版）
 *
 * 数据按业务拆成独立文件，避免人口数据把工作记录拖慢：
 *   data.json        场所 + 巡查记录（沿用旧结构，保证兼容）
 *   population.json  人口台账
 *   worklogs.json    个人工作记录
 *   todos.json       待办事项
 *   visits.json      走访记录（特殊人群 / 企业 / 其他）
 *   settings.json    密码等设置（不参与数据备份）
 *
 * 写入策略：防抖合并 → 写 .tmp → 旧文件转 .bak → rename 覆盖
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const SAVE_DELAY = 400;
const KEEP_RECENT = 5; // 最近若干份
const KEEP_WEEKS = 12; // 每周留一份，最多留 12 周

/**
 * 数据结构版本。改字段结构 / 换存储方式时加 1。
 * v1：照片以 base64 存进 JSON
 * v2：照片落盘到 photos/ 目录，JSON 里只存相对路径
 */
const SCHEMA_VERSION = 2;

/** 表 → 文件 / 顶层键 */
const TABLES = {
  places: { file: 'data.json', key: 'places' },
  records: { file: 'data.json', key: 'records' },
  people: { file: 'population.json', key: 'people' },
  logs: { file: 'worklogs.json', key: 'logs' },
  todos: { file: 'todos.json', key: 'todos' },
  // 走访记录单独一个文件：老数据没有这个文件也能正常打开（见 init 里的按需补建）
  visits: { file: 'visits.json', key: 'visits' }
};

/**
 * 递归复制目录。
 * 不能用 fs.cpSync：它在 Windows 上碰到中文路径会按 GBK 误解码，
 * 结果是复制到一个乱码名字的目录里，源目录看起来"没复制过来"。
 */
function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  fs.readdirSync(src, { withFileTypes: true }).forEach((d) => {
    const from = path.join(src, d.name);
    const to = path.join(dest, d.name);
    if (d.isDirectory()) copyDir(from, to);
    else if (d.isFile()) fs.copyFileSync(from, to);
  });
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function nowStamp(d) {
  const t = d || new Date();
  return (
    `${t.getFullYear()}${pad2(t.getMonth() + 1)}${pad2(t.getDate())}-` +
    `${pad2(t.getHours())}${pad2(t.getMinutes())}${pad2(t.getSeconds())}`
  );
}

/** 取该日期所在周的周一，作为"周"的标识 */
function weekKey(stamp) {
  const y = Number(stamp.slice(0, 4));
  const m = Number(stamp.slice(4, 6));
  const d = Number(stamp.slice(6, 8));
  const dt = new Date(y, m - 1, d);
  const day = dt.getDay() === 0 ? 7 : dt.getDay();
  dt.setDate(dt.getDate() - day + 1);
  return `${dt.getFullYear()}${pad2(dt.getMonth() + 1)}${pad2(dt.getDate())}`;
}

class LedgerStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.backupDir = path.join(dataDir, 'backups');
    this.photoDir = path.join(dataDir, 'photos');
    this.docs = {}; // 文件名 → 解析后的对象
    this.loadedFiles = new Set();
    this.timers = {};
    this.lastError = null;
    // 数据版本高于本程序支持时置为只读，防止旧版把新版数据写坏
    this.readOnly = false;
    this.versionError = '';
    this.migratedPhotos = 0;
  }

  /* ---------- 初始化 ---------- */

  init() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });
    fs.mkdirSync(this.photoDir, { recursive: true });

    Object.values(TABLES).forEach((t) => this.loadFile(t.file));

    // data.json 必须存在（首次运行创建）
    if (!this.docs['data.json']) {
      this.docs['data.json'] = {
        version: SCHEMA_VERSION,
        createdAt: new Date().toISOString(),
        places: [],
        records: []
      };
      try {
        this.writeFile('data.json');
      } catch (e) {
        this.lastError = e.message;
      }
    }

    Object.values(TABLES).forEach((t) => {
      const doc = this.docs[t.file];
      if (doc && !Array.isArray(doc[t.key])) doc[t.key] = [];
    });

    // 走访记录是后加的独立文件：老数据目录里没有它，这里补一个空数组。
    // 不升 SCHEMA_VERSION，旧版程序读到这个文件也只会当成无关文件忽略。
    const visitFile = TABLES.visits.file;
    if (!fs.existsSync(path.join(this.dataDir, visitFile))) {
      this.ensureDoc(visitFile, TABLES.visits.key);
      if (!this.readOnly) {
        try {
          this.writeFile(visitFile);
        } catch (e) {
          this.lastError = '走访记录文件创建失败：' + e.message;
        }
      }
    }

    return this;
  }

  loadFile(file) {
    if (this.loadedFiles.has(file)) return this.docs[file];
    this.loadedFiles.add(file);

    const full = path.join(this.dataDir, file);
    const bak = full + '.bak';
    if (!fs.existsSync(full)) return null;

    try {
      this.docs[file] = JSON.parse(fs.readFileSync(full, 'utf8'));
      this.checkVersion(file, this.docs[file]);
    } catch (e) {
      if (fs.existsSync(bak)) {
        try {
          this.docs[file] = JSON.parse(fs.readFileSync(bak, 'utf8'));
          fs.copyFileSync(bak, full);
          this.lastError = `${file} 损坏，已从上一版恢复`;
          this.checkVersion(file, this.docs[file]);
        } catch (e2) {
          this.docs[file] = null;
          this.lastError = `${file} 损坏且备份不可用`;
        }
      } else {
        this.docs[file] = null;
        this.lastError = `${file} 损坏且无备份`;
      }
    }
    return this.docs[file];
  }

  /** 数据版本高于本程序支持 → 挂只读标记，后续所有写操作都会被拒绝 */
  checkVersion(file, doc) {
    if (!doc || typeof doc !== 'object') return;
    const v = Number(doc.version) || 1;
    if (v > SCHEMA_VERSION) {
      this.readOnly = true;
      if (!this.versionError) {
        this.versionError =
          `${file} 里的数据是 v${v} 格式，本程序只认到 v${SCHEMA_VERSION}。` +
          '为避免写坏数据，已切换为只读模式，请升级到新版本软件后再修改。';
      }
    }
  }

  assertWritable() {
    if (this.readOnly) {
      throw new Error(this.versionError || '数据处于只读模式，暂时不能修改');
    }
  }

  /**
   * 结构升级：老数据（v1）补齐版本号。照片迁移单独走 migratePhotos()。
   * 返回 { changed: 升级的文件数, blocked: 是否因只读被拦 }
   */
  upgradeSchema() {
    if (this.readOnly) return { changed: 0, blocked: true };
    const files = new Set();
    let changed = 0;
    Object.keys(TABLES).forEach((name) => {
      const t = TABLES[name];
      if (files.has(t.file)) return;
      files.add(t.file);
      const doc = this.ensureDoc(t.file, t.key);
      if ((Number(doc.version) || 0) < SCHEMA_VERSION) {
        doc.version = SCHEMA_VERSION;
        changed += 1;
      }
    });
    if (changed) files.forEach((f) => this.writeFile(f));
    return { changed, blocked: false };
  }

  ensureDoc(file, key) {
    if (!this.docs[file]) {
      this.docs[file] = { version: SCHEMA_VERSION, createdAt: new Date().toISOString(), [key]: [] };
      this.loadedFiles.add(file);
    }
    if (!Array.isArray(this.docs[file][key])) this.docs[file][key] = [];
    return this.docs[file];
  }

  /* ---------- 表操作 ---------- */

  metaOf(name) {
    const t = TABLES[name];
    if (!t) throw new Error('未知的数据表：' + name);
    return t;
  }

  list(name) {
    const t = this.metaOf(name);
    this.loadFile(t.file);
    const doc = this.docs[t.file];
    return doc && Array.isArray(doc[t.key]) ? doc[t.key] : [];
  }

  getAll(name) {
    return JSON.parse(JSON.stringify(this.list(name)));
  }

  put(name, obj) {
    this.assertWritable();
    const t = this.metaOf(name);
    if (!obj || typeof obj !== 'object') throw new Error('数据格式错误');
    const doc = this.ensureDoc(t.file, t.key);
    const id = obj.id || 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const item = Object.assign({}, obj, { id, updatedAt: new Date().toISOString() });
    const arr = doc[t.key];
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr[i] = item;
    else arr.push(item);
    this.scheduleSave(t.file);
    return item;
  }

  /**
   * 批量写入（批量修改用）：一次接收多条，只触发一次落盘。
   * 逐条 put 在几百人时会产生几百次 IPC + 400ms 防抖反复重置，这里合并掉。
   */
  putMany(name, arr) {
    this.assertWritable();
    const t = this.metaOf(name);
    if (!Array.isArray(arr)) throw new Error('数据格式错误');
    if (!arr.length) return 0;
    const doc = this.ensureDoc(t.file, t.key);
    const now = new Date().toISOString();
    const list = doc[t.key];
    let n = 0;
    arr.forEach((obj) => {
      if (!obj || typeof obj !== 'object') return;
      const id = obj.id || 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const item = Object.assign({}, obj, { id, updatedAt: now });
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list[i] = item;
      else list.push(item);
      n += 1;
    });
    this.scheduleSave(t.file);
    return n;
  }

  remove(name, id) {
    this.assertWritable();
    const t = this.metaOf(name);
    const doc = this.ensureDoc(t.file, t.key);
    const arr = doc[t.key];
    const i = arr.findIndex((x) => x.id === id);
    if (i >= 0) arr.splice(i, 1);
    this.scheduleSave(t.file);
    return true;
  }

  /**
   * 批量删除：一次接收多个 id，只触发一次落盘。
   * 与 putMany 同理，逐条 remove 在上百人时会反复重置防抖定时器。
   */
  removeMany(name, ids) {
    this.assertWritable();
    const t = this.metaOf(name);
    if (!Array.isArray(ids)) throw new Error('数据格式错误');
    if (!ids.length) return 0;
    const doc = this.ensureDoc(t.file, t.key);
    const arr = doc[t.key];
    const set = new Set(ids);
    let n = 0;
    for (let i = arr.length - 1; i >= 0; i -= 1) {
      if (set.has(arr[i].id)) {
        arr.splice(i, 1);
        n += 1;
      }
    }
    if (n > 0) this.scheduleSave(t.file);
    return n;
  }

  clear(name) {
    this.assertWritable();
    const t = this.metaOf(name);
    const doc = this.ensureDoc(t.file, t.key);
    doc[t.key] = [];
    this.scheduleSave(t.file);
    return true;
  }

  /** 整表替换（批量导入用） */
  replaceTable(name, arr) {
    this.assertWritable();
    const t = this.metaOf(name);
    const doc = this.ensureDoc(t.file, t.key);
    doc[t.key] = Array.isArray(arr) ? arr : [];
    this.writeFile(t.file);
    return doc[t.key].length;
  }

  counts() {
    return {
      places: this.list('places').length,
      records: this.list('records').length,
      people: this.list('people').length,
      logs: this.list('logs').length,
      todos: this.list('todos').length,
      visits: this.list('visits').length
    };
  }

  /* ---------- 照片（v2：落盘为独立文件，JSON 只存相对路径） ---------- */

  /** 把 dataURL 写成 photos/YYYY-MM/时间戳-随机.jpg，返回相对路径 */
  savePhoto(dataUrl) {
    this.assertWritable();
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,([\s\S]+)$/i.exec(String(dataUrl || ''));
    if (!m) throw new Error('照片格式无法识别');
    const kind = m[1].toLowerCase();
    const ext = kind === 'png' ? 'png' : kind === 'webp' ? 'webp' : 'jpg';
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) throw new Error('照片内容为空');
    if (buf.length > 15 * 1024 * 1024) throw new Error('单张照片超过 15MB');

    const now = new Date();
    const mon = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
    const dir = path.join(this.photoDir, mon);
    fs.mkdirSync(dir, { recursive: true });
    const name = `${nowStamp(now)}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(dir, name), buf);
    return `${mon}/${name}`;
  }

  /** 只统计真实存在于 JSON 里的照片引用 */
  referencedPhotos() {
    const set = new Set();
    ['places', 'records', 'visits'].forEach((name) => {
      this.list(name).forEach((item) => {
        const arr = item && item.photos;
        if (!Array.isArray(arr)) return;
        arr.forEach((v) => {
          if (typeof v === 'string' && v && !/^(data:|blob:|file:|https?:)/i.test(v)) {
            set.add(v.replace(/\\/g, '/'));
          }
        });
      });
    });
    return set;
  }

  /** 递归列出照片文件（跳过 _trash），rel 用 / 分隔，与 JSON 里存的值一致 */
  listPhotoFiles() {
    const out = [];
    const walk = (dir, prefix) => {
      if (!fs.existsSync(dir)) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (e) {
        return;
      }
      entries.forEach((d) => {
        if (d.name === '_trash') return;
        const rel = prefix ? prefix + '/' + d.name : d.name;
        const full = path.join(dir, d.name);
        if (d.isDirectory()) {
          walk(full, rel);
        } else {
          let size = 0;
          try {
            size = fs.statSync(full).size;
          } catch (e) {
            /* 忽略 */
          }
          out.push({ rel, full, size });
        }
      });
    };
    walk(this.photoDir, '');
    return out;
  }

  photoStats() {
    const files = this.listPhotoFiles();
    const used = this.referencedPhotos();
    let bytes = 0;
    let orphans = 0;
    let orphanBytes = 0;
    files.forEach((f) => {
      bytes += f.size;
      if (!used.has(f.rel)) {
        orphans += 1;
        orphanBytes += f.size;
      }
    });
    return { count: files.length, bytes, dir: this.photoDir, orphans, orphanBytes };
  }

  /** v1 → v2：把 JSON 里的 base64 照片搬到 photos/，返回迁移张数 */
  migratePhotos() {
    if (this.readOnly) return { moved: 0, blocked: true };
    let moved = 0;
    const dirtyFiles = new Set();
    Object.keys(TABLES).forEach((name) => {
      if (name !== 'places' && name !== 'records' && name !== 'visits') return;
      const t = TABLES[name];
      this.list(name).forEach((item) => {
        if (!item || !Array.isArray(item.photos) || !item.photos.length) return;
        let dirty = false;
        item.photos = item.photos.map((v) => {
          if (typeof v !== 'string' || !/^data:image\//i.test(v)) return v;
          try {
            const rel = this.savePhoto(v);
            moved += 1;
            dirty = true;
            return rel;
          } catch (e) {
            return v; // 单张失败就保留原值，绝不丢照片
          }
        });
        if (dirty) dirtyFiles.add(t.file);
      });
    });
    dirtyFiles.forEach((f) => {
      try {
        this.writeFile(f);
      } catch (e) {
        this.lastError = '照片迁移保存失败：' + e.message;
      }
    });
    this.migratedPhotos = moved;
    return { moved, blocked: false };
  }

  /**
   * 清理没有被告录引用的照片：移到 photos/_trash/时间戳/，不直接删除。
   * 用户确认过没问题可以自己把 _trash 整个删掉。
   */
  cleanOrphans() {
    this.assertWritable();
    const used = this.referencedPhotos();
    const trashRoot = path.join(this.photoDir, '_trash', nowStamp());
    let moved = 0;
    let bytes = 0;
    this.listPhotoFiles().forEach((f) => {
      if (used.has(f.rel)) return;
      try {
        fs.mkdirSync(trashRoot, { recursive: true });
        let target = path.join(trashRoot, path.basename(f.full));
        let i = 2;
        while (fs.existsSync(target)) {
          target = path.join(trashRoot, path.basename(f.full).replace(/(\.[^.]+)$/, `-${i}$1`));
          i += 1;
        }
        fs.renameSync(f.full, target);
        moved += 1;
        bytes += f.size;
      } catch (e) {
        /* 单个文件失败不影响其余 */
      }
    });
    return { moved, bytes, trash: trashRoot };
  }

  /* ---------- 落盘 ---------- */

  scheduleSave(file) {
    if (this.timers[file]) clearTimeout(this.timers[file]);
    this.timers[file] = setTimeout(() => {
      this.timers[file] = null;
      try {
        this.writeFile(file);
      } catch (e) {
        this.lastError = '自动保存失败：' + e.message;
        console.error(e);
      }
    }, SAVE_DELAY);
  }

  writeFile(file) {
    this.assertWritable();
    if (this.timers[file]) {
      clearTimeout(this.timers[file]);
      this.timers[file] = null;
    }
    const doc = this.docs[file];
    if (!doc) return false;

    const full = path.join(this.dataDir, file);
    const tmp = full + '.tmp';
    doc.updatedAt = new Date().toISOString();
    fs.writeFileSync(tmp, JSON.stringify(doc), 'utf8');
    if (fs.existsSync(full)) {
      try {
        fs.copyFileSync(full, full + '.bak');
      } catch (e) {
        /* 备份失败不阻断 */
      }
    }
    fs.renameSync(tmp, full);
    return true;
  }

  /** 把所有待写内容刷到磁盘（退出前调用） */
  flush() {
    Object.keys(this.docs).forEach((file) => {
      if (this.timers[file] || fs.existsSync(path.join(this.dataDir, file + '.tmp'))) {
        try {
          this.writeFile(file);
        } catch (e) {
          console.error(e);
        }
      }
    });
  }

  /* ---------- 备份 ---------- */

  backupOnStart() {
    const today = nowStamp().slice(0, 8);
    const existed = this.listBackups().some((b) => b.stamp.slice(0, 8) === today);
    if (existed) return { skipped: true };
    return this.backupNow();
  }

  /** 打包所有数据文件成一个 gz（不含 settings.json，密码不随备份走） */
  backupNow() {
    this.flush();
    const payload = {
      app: '社区个人工作资料管理',
      version: 2,
      exportedAt: new Date().toISOString(),
      tables: {}
    };
    const files = new Set(Object.values(TABLES).map((t) => t.file));
    files.forEach((file) => {
      this.loadFile(file);
      if (this.docs[file]) payload.tables[file] = this.docs[file];
    });

    const stamp = nowStamp();
    let name = `backup-${stamp}.json.gz`;
    let target = path.join(this.backupDir, name);
    let i = 1;
    while (fs.existsSync(target)) {
      name = `backup-${stamp}-${i}.json.gz`;
      target = path.join(this.backupDir, name);
      i += 1;
    }
    fs.writeFileSync(target, zlib.gzipSync(JSON.stringify(payload)));
    this.pruneBackups();
    return { file: target, name, size: fs.statSync(target).size };
  }

  listBackups() {
    if (!fs.existsSync(this.backupDir)) return [];
    return fs
      .readdirSync(this.backupDir)
      .filter((f) => /^backup-[\d-]+\.json\.gz$/.test(f))
      .map((f) => {
        const full = path.join(this.backupDir, f);
        const st = fs.statSync(full);
        return {
          name: f,
          file: full,
          stamp: f.replace(/^backup-/, '').replace(/\.json\.gz$/, ''),
          size: st.size,
          mtime: st.mtimeMs
        };
      })
      .sort((a, b) => b.stamp.localeCompare(a.stamp));
  }

  /** 保留：最近 5 份 + 每周最新一份（最多 12 周） */
  pruneBackups() {
    const list = this.listBackups();
    const keep = new Set(list.slice(0, KEEP_RECENT).map((b) => b.name));

    const weekSeen = new Set();
    let weekCount = 0;
    list.forEach((b) => {
      const wk = weekKey(b.stamp);
      if (weekSeen.has(wk)) return;
      weekSeen.add(wk);
      if (weekCount < KEEP_WEEKS) {
        keep.add(b.name);
        weekCount += 1;
      }
    });

    list.forEach((b) => {
      if (keep.has(b.name)) return;
      try {
        fs.unlinkSync(b.file);
      } catch (e) {
        /* 忽略 */
      }
    });
  }

  readBackup(file) {
    const buf = fs.readFileSync(file);
    const text = (file.endsWith('.gz') ? zlib.gunzipSync(buf) : buf).toString('utf8');
    return JSON.parse(text);
  }

  /** 从备份恢复，兼容旧版单文件格式 */
  restore(payload) {
    this.assertWritable();
    const tables = payload.tables || null;

    if (tables) {
      // 备份的格式比当前程序新 → 拒绝恢复，否则等于主动降级破坏数据
      Object.keys(tables).forEach((file) => {
        const doc = tables[file];
        const v = Number(doc && doc.version) || 1;
        if (v > SCHEMA_VERSION) {
          throw new Error(
            `这份备份是 v${v} 格式，当前程序只支持到 v${SCHEMA_VERSION}，请先升级软件再恢复`
          );
        }
      });
      Object.keys(tables).forEach((file) => {
        this.docs[file] = tables[file];
        this.loadedFiles.add(file);
        this.writeFile(file);
      });
    } else if (Array.isArray(payload.places) || Array.isArray(payload.records)) {
      // 旧格式
      const doc = this.ensureDoc('data.json', 'places');
      doc.places = payload.places || [];
      doc.records = payload.records || [];
      this.writeFile('data.json');
    }

    const result = {};
    Object.keys(TABLES).forEach((k) => {
      result[k] = this.list(k).length;
    });
    return result;
  }

  /**
   * 完整备份：数据文件 + photos 目录整体复制到用户选的文件夹（U 盘、网盘同步盘）。
   * 照片上千张后，gz 备份只含目录结构不含图片本体，靠这个兜底。
   */
  exportFull(destDir) {
    this.flush();
    const root = path.join(destDir, '社区台账完整备份-' + nowStamp());
    if (path.resolve(root).startsWith(path.resolve(this.dataDir) + path.sep)) {
      throw new Error('不能备份到数据目录里面，请选 U 盘或其它文件夹');
    }
    fs.mkdirSync(root, { recursive: true });

    let jsonFiles = 0;
    const fileSet = new Set(Object.values(TABLES).map((t) => t.file));
    fileSet.forEach((f) => {
      const src = path.join(this.dataDir, f);
      if (!fs.existsSync(src)) return;
      fs.copyFileSync(src, path.join(root, f));
      jsonFiles += 1;
    });

    let photos = 0;
    if (fs.existsSync(this.photoDir)) {
      copyDir(this.photoDir, path.join(root, 'photos'));
      photos = this.photoStats().count;
    }

    return { dir: root, jsonFiles, photos };
  }
}

/* ---------- 设置（密码） ---------- */

class Settings {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'settings.json');
    this.data = {};
    try {
      if (fs.existsSync(this.file)) this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      this.data = {};
    }
  }

  get(key, def) {
    return this.data[key] === undefined ? def : this.data[key];
  }

  set(key, value) {
    this.data[key] = value;
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    return true;
  }

  hasPassword() {
    return !!(this.data.passwordHash && this.data.passwordSalt);
  }
}

module.exports = { LedgerStore, Settings, nowStamp, weekKey, TABLES, SCHEMA_VERSION };
