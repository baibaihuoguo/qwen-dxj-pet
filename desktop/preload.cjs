'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const meta = new URLSearchParams(location.search);
const petId = Number(meta.get('id') || 0);
// 窗口类型：pet=桌宠本体，bubble=气泡，ledger=账本，entry=记一笔，settings=设置
const winKind = meta.get('w') || (meta.get('id') ? 'pet' : 'page');

const api = {
  id: petId,
  kind: winKind,

  // ---- 宠物窗口：输入上报（点击/拖拽判定全在主进程） ----
  notifyPress: (cx, cy, sx, sy) => ipcRenderer.send('pet:press', { id: petId, ox: cx, oy: cy, sx, sy }),
  notifyMove: (sx, sy) => ipcRenderer.send('pet:move', { id: petId, sx, sy }),
  notifyUp: (sx, sy) => ipcRenderer.send('pet:up', { id: petId, sx, sy }),
  notifyMenu: (sx, sy) => ipcRenderer.send('pet:menu', { id: petId, sx, sy }),
  notifyThrow: () => ipcRenderer.send('pet:throw', { id: petId }),
  notifyWheel: (dy) => ipcRenderer.send('pet:wheel', { id: petId, dy }),
  notifyClipStart: (action) => ipcRenderer.send('pet:clipstart', { id: petId, action }),

  // ---- 宠物窗口：主进程下发 ----
  onAction: (fn) => ipcRenderer.on('pet:action', (e, m) => fn(m)),
  onGeometry: (fn) => ipcRenderer.on('pet:geometry', (e, m) => fn(m)),
  onScale: (fn) => ipcRenderer.on('pet:scale', (e, m) => fn(m)),
  onVolume: (fn) => ipcRenderer.on('pet:volume', (e, m) => fn(m)),

  // ---- 气泡窗口 ----
  bubbleReady: () => ipcRenderer.send('bubble:ready'),
  bubbleSize: (w, h) => ipcRenderer.send('bubble:size', { w, h }),
  onBubbleShow: (fn) => ipcRenderer.on('bubble:show', (e, m) => fn(m)),

  // ---- 记一笔窗口 ----
  entryReady: () => ipcRenderer.send('entry:ready'),
  entrySubmit: (text) => ipcRenderer.invoke('entry:submit', { text }),
  entryCancel: () => ipcRenderer.send('entry:cancel'),
  onEntryResult: (fn) => ipcRenderer.on('entry:result', (e, m) => fn(m)),

  // ---- 账本窗口 ----
  ledgerList: () => ipcRenderer.invoke('ledger:list'),
  ledgerRemove: (id) => ipcRenderer.invoke('ledger:remove', { id }),
  ledgerSummary: () => ipcRenderer.invoke('ledger:summary'),
  onLedgerChanged: (fn) => ipcRenderer.on('ledger:changed', (e, m) => fn(m)),

  // ---- 拦截层窗口：Esc 解除 & 不听话点击抱怨 ----
  overlayReady: () => ipcRenderer.send('overlay:ready'),
  overlayEsc: () => ipcRenderer.send('overlay:esc'),
  overlayNudge: () => ipcRenderer.send('overlay:nudge'),

  // ---- 设置窗口：主进程指定要打开的标签页 ----
  onPanelTab: (fn) => ipcRenderer.on('panel:tab', (e, m) => fn(m)),

  // ---- 设置 / 应用状态 ----
  getApp: () => ipcRenderer.invoke('app:get'),
  setApp: (patch) => ipcRenderer.invoke('app:set', patch),
  resetPositions: () => ipcRenderer.invoke('app:reset-positions'),

  // ---- 天气 ----
  weather: (city) => ipcRenderer.invoke('weather:get', { city }),
  weatherTomorrow: (city) => ipcRenderer.invoke('weather:tomorrow', { city }),

  // ---- 功能测试触发（与右键菜单同一套逻辑） ----
  triggerMilktea: () => ipcRenderer.invoke('feat:milktea'),
  triggerTask: (type) => ipcRenderer.invoke('feat:task', { type }),
  triggerUmbrella: () => ipcRenderer.invoke('feat:umbrella'),
  triggerBlock: () => ipcRenderer.invoke('feat:block'),
  triggerRelease: () => ipcRenderer.invoke('feat:release'),
  openSettings: () => ipcRenderer.invoke('ui:settings'),
  openLedger: () => ipcRenderer.invoke('ui:ledger'),
  openEntry: () => ipcRenderer.invoke('ui:entry'),

  // ---- 聊天 ----
  chatSend: (text) => ipcRenderer.invoke('chat:send', { text }),
  chatHistory: () => ipcRenderer.invoke('chat:history'),
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  chatConfigure: (patch) => ipcRenderer.invoke('chat:configure', patch)
};

contextBridge.exposeInMainWorld('petAPI', api);
