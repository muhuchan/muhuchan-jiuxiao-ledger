/**
 * 渲染层可用的接口白名单。
 * 只暴露这几个方法，页面拿不到 Node 的 fs / require，安全边界在这里。
 */
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res) throw new Error('无响应：' + channel);
  if (!res.ok) throw new Error(res.error || '操作失败');
  return res.data;
};

contextBridge.exposeInMainWorld('ledgerAPI', {
  // 数据
  getAll: (name) => call('store:getAll', name),
  put: (name, obj) => call('store:put', name, obj),
  putMany: (name, arr) => call('store:putMany', name, arr),
  remove: (name, id) => call('store:remove', name, id),
  removeMany: (name, ids) => call('store:removeMany', name, ids),
  clear: (name) => call('store:clear', name),
  replaceTable: (name, arr) => call('store:replaceTable', name, arr),

  // 照片
  photoSave: (dataUrl) => call('photo:save', dataUrl),
  photoStats: () => call('photo:stats'),
  photoClean: () => call('photo:clean'),
  photoOpenDir: () => call('photo:openDir'),

  // 应用
  info: () => call('app:info'),
  openDataDir: () => call('app:openDataDir'),
  chooseDataDir: () => call('app:chooseDataDir'),
  backupNow: () => call('app:backupNow'),
  exportFull: () => call('app:exportFull'),
  restoreFrom: (file) => call('app:restoreFrom', file),
  importJSON: () => call('app:importJSON'),
  saveText: (filename, content) => call('app:saveText', filename, content),
  saveBinary: (filename, base64) => call('app:saveBinary', filename, base64),
  copyText: (text) => call('app:copyText', text),

  // 密码
  authStatus: () => call('auth:status'),
  authSetup: (pwd) => call('auth:setup', pwd),
  authVerify: (pwd) => call('auth:verify', pwd),
  authChange: (oldPwd, newPwd) => call('auth:change', oldPwd, newPwd),
  authRemove: (pwd) => call('auth:remove', pwd)
});
