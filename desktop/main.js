/* ============================================================
   빌라매니저 — Windows 데스크톱(Electron) 메인 프로세스
   · 최신 웹앱(https://somo0617-bit.github.io/villa-manager/)을 실시간으로 불러와
     주소창 없는 전용 프로그램 창으로 실행한다.
   · 웹앱의 모든 기능(세입자·호실·건물 관리, 엑셀·표 이관, 스마트 고지서, OCR,
     클라우드 로그인, 고객센터·원격지원, 운영자 콘솔 경로 전부)은 웹앱과 동일하며
     기능 업데이트·공지가 배포되면 PC 설치판에도 즉시 반영된다.
   · 이 파일에는 어떤 운영자 계정·비밀번호도 들어 있지 않다.
   ============================================================ */
'use strict';

const { app, BrowserWindow, Menu, shell, session, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_URL = 'https://somo0617-bit.github.io/villa-manager/';
const APP_ORIGIN = 'https://somo0617-bit.github.io';
const APP_PATH_PREFIX = '/villa-manager';
const APP_TITLE = '빌라매니저 — 다가구 주택관리 솔루션';
const APP_USER_MODEL_ID = 'kr.jiuda.villamanager';
const ICON_ICO = path.join(__dirname, 'build', 'icon.ico');
const ICON_PNG = path.join(__dirname, 'build', 'icon.png');
const OFFLINE_FILE = path.join(__dirname, 'offline.html');
const STATE_FILE = () => path.join(app.getPath('userData'), 'window-state.json');

const ALLOWED_PERMISSIONS = new Set([
  'clipboard-read',
  'clipboard-sanitized-write',
  'notifications',
  'fullscreen'
]);

let mainWindow = null;

/* ---------- URL 판별 ---------- */
function isAppUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.origin !== APP_ORIGIN) return false;
    return u.pathname === APP_PATH_PREFIX || u.pathname.startsWith(APP_PATH_PREFIX + '/');
  } catch (e) {
    return false;
  }
}

function isOfflineFile(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'file:' && decodeURIComponent(u.pathname).endsWith('/offline.html');
  } catch (e) {
    return false;
  }
}

function isInternalUrl(raw) {
  return isAppUrl(raw) || isOfflineFile(raw);
}

function isSafeExternal(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:' || u.protocol === 'tel:';
  } catch (e) {
    return false;
  }
}

/* 실행 인자에 빌라매니저 주소가 있으면 그 주소(예: 같은 주소의 특정 화면)로 연다.
   예) 빌라매니저.exe "https://somo0617-bit.github.io/villa-manager/?..." */
function startUrlFromArgv(argv) {
  if (Array.isArray(argv)) {
    for (const a of argv) {
      if (typeof a === 'string' && isAppUrl(a)) return a;
    }
  }
  return APP_URL;
}

/* ---------- 창 상태 저장/복원 ---------- */
function loadWindowState() {
  try {
    const s = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8'));
    if (s && Number.isFinite(s.width) && Number.isFinite(s.height)) {
      return {
        width: Math.max(1024, Math.round(s.width)),
        height: Math.max(680, Math.round(s.height)),
        x: Number.isFinite(s.x) ? Math.round(s.x) : undefined,
        y: Number.isFinite(s.y) ? Math.round(s.y) : undefined,
        maximized: !!s.maximized
      };
    }
  } catch (e) { /* 첫 실행 */ }
  return { width: 1360, height: 860, maximized: false };
}

function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds();
    fs.writeFileSync(STATE_FILE(), JSON.stringify({
      width: b.width, height: b.height, x: b.x, y: b.y, maximized: win.isMaximized()
    }));
  } catch (e) { /* 무시 */ }
}

function webPreferences() {
  return {
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    spellcheck: false,
    safeDialogs: true,
    backgroundThrottling: false
  };
}

/* ---------- 다운로드 완료 알림 ---------- */
function notifyDownloadDone(filePath) {
  try {
    const name = path.basename(filePath || '다운로드');
    if (!Notification.isSupported()) return;
    const n = new Notification({
      title: '빌라매니저 — 저장 완료',
      body: name + ' 파일을 저장했습니다.\n클릭하면 저장 위치를 엽니다.',
      icon: ICON_PNG
    });
    n.on('click', () => {
      if (filePath) shell.showItemInFolder(filePath);
    });
    n.show();
  } catch (e) { /* 알림 실패는 무시 */ }
}

/* ---------- 공통 창 연결 ---------- */
function wireWindow(win, opts) {
  const isMain = !!(opts && opts.isMain);
  const wc = win.webContents;

  // Electron 기본 UA 토큰을 빼서 일반 Chrome과 똑같이 동작하게 한다.
  try {
    const ua = wc.getUserAgent().replace(/\s?Electron\/[^\s]+/g, '').replace(/\s?villa-manager\/[^\s]+/g, '');
    wc.setUserAgent(ua);
  } catch (e) { /* 무시 */ }

  // 메인 창 타이틀은 항상 고정 (페이지 제목이 덮어쓰지 못하게)
  win.on('page-title-updated', (e) => { if (isMain) e.preventDefault(); });

  // 새 창 / 새 탭 처리: 같은 앱 주소는 전용 자식 창으로, 외부 주소는 기본 브라우저로
  wc.setWindowOpenHandler((details) => {
    const target = details.url || '';
    if (isAppUrl(target)) {
      openChildWindow(target, win);
    } else if (isSafeExternal(target)) {
      shell.openExternal(target);
    }
    return { action: 'deny' };
  });

  // 현재 창에서의 이동 제한
  wc.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return;
    event.preventDefault();
    if (isSafeExternal(url)) shell.openExternal(url);
  });

  wc.on('will-redirect', (event, url) => {
    if (isInternalUrl(url)) return;
    // 외부로의 리다이렉트는 기본 브라우저에서
    event.preventDefault();
    if (isSafeExternal(url)) shell.openExternal(url);
  });

  // 웹뷰 첨부 금지
  wc.on('will-attach-webview', (event) => event.preventDefault());

  // 로드 실패 → 내장 오프라인 안내 화면(연결되면 자동/버튼 재시도)
  wc.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // 사용자가 이동을 취소한 경우
    if (isOfflineFile(validatedURL || '')) return;
    if (!isOfflineFile(url_(win))) {
      win.loadFile(OFFLINE_FILE);
    }
  });

  // F5 / Ctrl+R 새로고침, F11 전체 화면, Ctrl+Shift+I(개발용 환경변수 켤 때만)
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    const ctrl = input.control || input.meta;
    if (key === 'f5' || (ctrl && key === 'r')) {
      event.preventDefault();
      if (isOfflineFile(url_(win))) win.loadURL(APP_URL);
      else wc.reload();
      return;
    }
    if (key === 'f11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (ctrl && input.shift && key === 'i' && process.env.VM_DEVTOOLS === '1') {
      event.preventDefault();
      wc.toggleDevTools();
      return;
    }
    if (key === 'f12' && process.env.VM_DEVTOOLS !== '1') {
      event.preventDefault();
    }
  });

  // 우클릭 메뉴 (복사·붙여넣기·선택)
  wc.on('context-menu', (event, params) => {
    const items = [];
    if (params.isEditable) {
      if (params.editFlags.canUndo) items.push({ label: '실행 취소', role: 'undo' });
      if (params.editFlags.canRedo) items.push({ label: '다시 실행', role: 'redo' });
      items.push({ type: 'separator' });
      if (params.editFlags.canCut) items.push({ label: '잘라내기', role: 'cut' });
      if (params.editFlags.canCopy) items.push({ label: '복사', role: 'copy' });
      if (params.editFlags.canPaste) items.push({ label: '붙여넣기', role: 'paste' });
      if (params.editFlags.canSelectAll) items.push({ label: '모두 선택', role: 'selectAll' });
    } else {
      if (params.selectionText && params.selectionText.trim()) {
        items.push({ label: '복사', role: 'copy' });
      }
      if (params.linkURL && isSafeExternal(params.linkURL)) {
        items.push({
          label: '링크 주소 복사',
          click: () => { require('electron').clipboard.writeText(params.linkURL); }
        });
        if (!isAppUrl(params.linkURL)) {
          items.push({
            label: '기본 브라우저에서 열기',
            click: () => shell.openExternal(params.linkURL)
          });
        }
      }
      if (items.length && params.isEditable) items.push({ type: 'separator' });
    }
    if (items.length) {
      Menu.buildFromTemplate(items).popup({ window: win });
    }
  });

  win.on('closed', () => {
    if (isMain) mainWindow = null;
  });
}

function url_(win) {
  try {
    if (win && !win.isDestroyed()) return win.webContents.getURL();
  } catch (e) { /* 무시 */ }
  return '';
}

/* ---------- 자식 창 (스마트 고지서 링크 열기 · 매뉴얼 새 창 보기 등) ---------- */
function openChildWindow(url, parent) {
  const child = new BrowserWindow({
    width: 1100,
    height: 840,
    minWidth: 420,
    minHeight: 560,
    title: APP_TITLE,
    icon: ICON_ICO,
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    show: false,
    webPreferences: webPreferences()
  });
  child.setMenuBarVisibility(false);
  child.once('ready-to-show', () => { if (!child.isDestroyed()) child.show(); });
  wireWindow(child, { isMain: false });
  child.loadURL(url);
  return child;
}

/* ---------- 메인 창 ---------- */
function createMainWindow(initialUrl) {
  const st = loadWindowState();
  mainWindow = new BrowserWindow({
    width: st.width,
    height: st.height,
    x: st.x,
    y: st.y,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    icon: ICON_ICO,
    autoHideMenuBar: true,
    backgroundColor: '#0b1f3f',
    show: false,
    webPreferences: webPreferences()
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (st.maximized) mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.on('close', () => saveWindowState(mainWindow));
  wireWindow(mainWindow, { isMain: true });
  mainWindow.loadURL(initialUrl || APP_URL);
  return mainWindow;
}

/* ---------- 앱 준비 ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.setAppUserModelId(APP_USER_MODEL_ID);

  app.on('second-instance', (event, argv) => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow(startUrlFromArgv(argv));
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    const arg = startUrlFromArgv(argv);
    if (arg && arg !== APP_URL) mainWindow.loadURL(arg);
  });

  app.whenReady().then(() => {
    // 메뉴바 완전 숨김 (Alt 메뉴 표시도 없음)
    Menu.setApplicationMenu(null);

    const ses = session.defaultSession;

    // 권한: 클립보드·전체화면만 허용 (카메라·마이크·위치 등은 차단)
    ses.setPermissionRequestHandler((wc, permission, callback) => {
      callback(ALLOWED_PERMISSIONS.has(permission));
    });
    ses.setPermissionCheckHandler((wc, permission) => ALLOWED_PERMISSIONS.has(permission));

    // 다운로드(매뉴얼 PDF · 고지서 PNG · 백업 파일 등): 저장 대화상자 → 완료 알림
    ses.on('will-download', (event, item) => {
      try {
        const dir = app.getPath('downloads');
        const name = item.getFilename() || '빌라매니저_다운로드';
        item.setSaveDialogOptions({
          title: '저장 위치 선택',
          defaultPath: path.join(dir, name),
          buttonLabel: '저장'
        });
      } catch (e) { /* 기본 저장 대화상자 사용 */ }
      item.once('done', (e, state) => {
        if (state === 'completed') notifyDownloadDone(item.getSavePath());
      });
    });

    createMainWindow(startUrlFromArgv(process.argv));

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow(APP_URL);
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', () => {
    if (mainWindow && !mainWindow.isDestroyed()) saveWindowState(mainWindow);
  });
}
