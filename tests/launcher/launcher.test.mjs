// 起動役（launcher/launch.ps1 と2つの .bat）のテスト T40〜T55（Issue #3・#8）。
// Windows 標準の powershell.exe（5.1）で launch.ps1 を実際に動かして確かめる。
// 実行: node --test tests/launcher/launcher.test.mjs （npm test からも呼ばれる）
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rootDir } from '../helpers/load-core.mjs';

const PS = 'powershell.exe';
const launchPath = path.join(rootDir, 'launcher', 'launch.ps1');
const htmlPath = path.join(rootDir, '解読工房.html');
const icoPath = path.join(rootDir, '解読工房.ico');

function runLaunch(lp, args) {
  return spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', lp, ...args],
    { encoding: 'buffer', timeout: 60000 });
}

function runPsCommand(script, env) {
  return spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'buffer', timeout: 60000, env: { ...process.env, ...env } });
}

// URL 出力は表示できる文字（0x20〜0x7E）と CR・LF だけでできているはず。
// buf.toString('ascii') は各バイトの上位ビットを落とすため、文字に直す前にバイト列のまま確かめる（T42・T44・T55）。
function assertAsciiBytes(buf, label = '出力') {
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    const ok = (b >= 0x20 && b <= 0x7e) || b === 0x0d || b === 0x0a;
    assert.ok(ok, `${label} の ${i} バイト目に 0x20〜0x7E・CR・LF 以外のバイトがあります: 0x${b.toString(16).toUpperCase().padStart(2, '0')}`);
  }
}
const asAsciiLines = (buf) => {
  assertAsciiBytes(buf);
  return buf.toString('latin1').split(/\r\n|\n/).map((s) => s.trim()).filter(Boolean);
};
const asCp932 = (buf) => new TextDecoder('shift_jis').decode(buf);
// プロセスの標準出力は実行環境のコンソール文字コードで出る（実機は CP932、CI は UTF-8）。
// UTF-8 として読めて置換文字が無ければ UTF-8、だめなら CP932 とみなす(.bat 読解専用の asCp932 とは別)。
function decodeStdout(buf) {
  if (!buf || !buf.length) return '';
  const utf8 = new TextDecoder('utf-8').decode(buf);
  return utf8.includes('\uFFFD') ? asCp932(buf) : utf8;
}
function eqPath(a, b) {
  const norm = (p) => {
    try { return fs.realpathSync.native(p).toLowerCase(); }
    catch { return path.win32.normalize(p).toLowerCase(); }
  };
  return norm(a) === norm(b);
}

function printUrlOf(lp) {
  const r = runLaunch(lp, ['-PrintUrl']);
  assert.equal(r.status, 0, `PrintUrl 失敗: status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
  const lines = asAsciiLines(r.stdout);
  assert.equal(lines.length, 1, `PrintUrl の出力は1行のはず: ${JSON.stringify(lines)}`);
  return lines[0];
}

function assertUrlShape(url) {
  assert.match(url, /^file:\/\/\/[0-9A-Za-z\-._~\/:%]*$/,
    `URL に英数字と -._~/:% 以外が混ざっています: ${url}`);
}

function urlToWinPath(url) {
  assert.ok(url.startsWith('file:///'), `URL が file:/// で始まっていません: ${url}`);
  return decodeURIComponent(url.slice('file:///'.length));
}

// 一式（launcher/launch.ps1 と必要なら本体）を「テスト 用/解読工房」へ写す
function makeCopy({ withHtml = true, subdir = 'テスト 用' } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaidoku-launcher-'));
  const appDir = path.join(tmp, subdir, '解読工房');
  fs.mkdirSync(path.join(appDir, 'launcher'), { recursive: true });
  fs.copyFileSync(launchPath, path.join(appDir, 'launcher', 'launch.ps1'));
  if (withHtml) {
    fs.copyFileSync(htmlPath, path.join(appDir, '解読工房.html'));
    fs.copyFileSync(icoPath, path.join(appDir, '解読工房.ico'));
  }
  return {
    tmp, appDir,
    launch: path.join(appDir, 'launcher', 'launch.ps1'),
    cleanup() { fs.rmSync(tmp, { recursive: true, force: true }); },
  };
}

function findAppPids(url) {
  const script = `Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'chrome.exe' -or $_.Name -eq 'msedge.exe') -and $_.CommandLine -like '*--app=${url}*' } | Select-Object -ExpandProperty ProcessId`;
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'buffer', timeout: 30000 });
  if (r.status !== 0) return [];
  return asAsciiLines(r.stdout).filter((s) => /^\d+$/.test(s)).map(Number);
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

function stopNewAppPids(url, before) {
  for (const pid of findAppPids(url).filter((p) => !before.has(p))) {
    spawnSync(PS, ['-NoProfile', '-Command', `Stop-Process -Id ${pid} -Force -ErrorAction SilentlyContinue`],
      { encoding: 'buffer', timeout: 15000 });
  }
}

// ブラウザ未起動の環境では --app=URL を持つプロセスが残る。既にブラウザが起動中の環境では
// 起動要求が既存プロセスへ渡って --app を持つプロセスは残らず、窓だけが開く（実機で確認済み）。
// そのため T49・T52 では「新規の --app プロセス」または「新規の解読工房の窓」のどちらかで成功とする。
const APP_TITLE = '解読工房';

function snapshotBrowserWindows() {
  // Get-Process では同一プロセスの窓が1つしか見えないため、全トップレベル窓を列挙する。
  const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -TypeDefinition 'using System; using System.Collections.Generic; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; public static class W { public delegate bool CB(IntPtr h, IntPtr l); [DllImport("user32.dll")] public static extern bool EnumWindows(CB cb, IntPtr l); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); public static List<string> List() { var r = new List<string>(); EnumWindows((h, l) => { if (IsWindowVisible(h)) { uint p; GetWindowThreadProcessId(h, out p); string n = "?"; try { n = Process.GetProcessById((int)p).ProcessName; } catch {} var sb = new StringBuilder(512); GetWindowText(h, sb, 512); r.Add(p + "|" + h.ToInt64() + "|" + n + "|" + sb.ToString()); } return true; }, IntPtr.Zero); return r; } }'; [W]::List()`;
  const r = spawnSync(PS, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { encoding: 'buffer', timeout: 60000 });
  if (r.status !== 0) return [];
  return decodeStdout(r.stdout).split(/\r\n|\n/).map((s) => s.trim()).filter(Boolean)
    .map((line) => {
      const [pid, handle, name, ...rest] = line.split('|');
      return { pid: Number(pid), handle, name, title: rest.join('|') };
    })
    .filter((w) => /^\d+$/.test(String(w.pid)) && (w.name === 'chrome' || w.name === 'msedge'));
}

const appWindowKeys = (wins) => new Set(
  wins.filter((w) => w.title === APP_TITLE).map((w) => `${w.pid}|${w.handle}|${w.title}`));

function closeWindows(handles) {
  if (!handles.length) return;
  const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class W { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l); }'; foreach ($h in ($env:TEST_HANDLES -split ',')) { [void][W]::PostMessage([IntPtr][long]$h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) }`;
  runPsCommand(script, { TEST_HANDLES: handles.join(',') });
}

async function waitForAppOpen(url, beforeApps, beforeWinKeys, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const freshApps = findAppPids(url).filter((p) => !beforeApps.has(p));
    if (freshApps.length) return { signal: 'process', pids: freshApps };
    const freshWins = snapshotBrowserWindows()
      .filter((w) => w.title === APP_TITLE && !beforeWinKeys.has(`${w.pid}|${w.handle}|${w.title}`));
    if (freshWins.length) return { signal: 'window', windows: freshWins };
    if (Date.now() >= deadline) return null;
    await sleep(350);
  }
}

// T49・T52 共通の後始末: プロセス経路で見つけたものは止め、窓経路で見つけたものは窓を閉じる
async function confirmAppOpenAndCleanup(url, launchFn) {
  const beforeApps = new Set(findAppPids(url));
  const beforeWinKeys = appWindowKeys(snapshotBrowserWindows());
  let found = null;
  try {
    await launchFn();
    found = await waitForAppOpen(url, beforeApps, beforeWinKeys, 10000);
    assert.notEqual(found, null, '--app の新規ブラウザプロセスも解読工房の窓も10秒以内に見つかりませんでした');
  } finally {
    if (found && found.signal === 'window') closeWindows(found.windows.map((w) => w.handle));
    stopNewAppPids(url, beforeApps);
    if (found && found.signal === 'window') await sleep(500);
  }
  return found;
}

function snapshotDesktopLnk() {
  const r = spawnSync(PS, ['-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"],
    { encoding: 'buffer', timeout: 30000 });
  assert.equal(r.status, 0, 'デスクトップフォルダを取得できませんでした');
  const dir = decodeStdout(r.stdout).trim();
  const lnk = path.join(dir, '解読工房.lnk');
  if (!fs.existsSync(lnk)) return { exists: false, mtimeMs: null };
  return { exists: true, mtimeMs: fs.statSync(lnk).mtimeMs };
}

function assertCRLF(buf, label) {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 10) assert.ok(i > 0 && buf[i - 1] === 13, `${label} に CR の無い改行があります（${i} バイト目）`);
  }
}

test('T40 文字コード：launch.ps1 は BOM付きUTF-8・CRLF、2つの .bat は CP932 が読めて CRLF', () => {
  const ps1 = fs.readFileSync(launchPath);
  assert.deepEqual([...ps1.subarray(0, 3)], [0xEF, 0xBB, 0xBF], 'launch.ps1 の先頭に BOM がありません');
  assert.doesNotThrow(() => new TextDecoder('utf-8', { fatal: true }).decode(ps1), 'launch.ps1 が UTF-8 として読めません');
  assertCRLF(ps1, 'launch.ps1');

  const bats = fs.readdirSync(rootDir).filter((n) => n.endsWith('.bat')).sort();
  assert.equal(bats.length, 2, `.bat は2つのはず: ${bats.join(', ')}`);
  const texts = {};
  for (const name of bats) {
    const b = fs.readFileSync(path.join(rootDir, name));
    assert.notDeepEqual([...b.subarray(0, 3)], [0xEF, 0xBB, 0xBF], `${name} に BOM が付いています`);
    assertCRLF(b, name);
    texts[name] = asCp932(b);
    assert.ok(texts[name].includes('launch.ps1'), `${name} が CP932 で読めていません`);
  }
  const launchBat = bats.find((n) => n.includes('起動'));
  const shortcutBat = bats.find((n) => n.includes('ショートカット'));
  assert.ok(launchBat && texts[launchBat].includes('起動できません'), '起動.bat の日本語メッセージが CP932 で読めません');
  assert.ok(shortcutBat && texts[shortcutBat].includes('作れません'), 'ショートカット.bat の日本語メッセージが CP932 で読めません');
});

test('T41 -PrintUrl が終了コード0で、1行の URL を出す', () => {
  const r = runLaunch(launchPath, ['-PrintUrl']);
  assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
  const lines = asAsciiLines(r.stdout);
  assert.equal(lines.length, 1, `出力は1行のはず: ${JSON.stringify(lines)}`);
  assert.ok(lines[0].startsWith('file:///'), `URL が file:/// で始まっていません: ${lines[0]}`);
});

test('T42 その URL は file:/// で始まり、英数字と -._~/:% だけでできている', () => {
  assertUrlShape(printUrlOf(launchPath));
});

test('T43 その URL の %XX を元に戻すと、root の 解読工房.html の場所と一致する', () => {
  const decoded = urlToWinPath(printUrlOf(launchPath));
  assert.ok(eqPath(decoded, htmlPath), `復元結果 ${decoded} が期待 ${htmlPath} と一致しません`);
});

test('T44 日本語とスペースの入ったフォルダに一式を写しても T41〜T43 が通る', () => {
  const copy = makeCopy();
  try {
    const url = printUrlOf(copy.launch);
    assertUrlShape(url);
    const decoded44 = urlToWinPath(url);
    const expected44 = path.join(copy.appDir, '解読工房.html');
    assert.ok(eqPath(decoded44, expected44), `復元パス=${decoded44} 期待=${expected44} URL=${url}`);
  } finally {
    copy.cleanup();
  }
});

test('T45 解読工房.html を消した写しで -PrintUrl を動かすと終了コード1で、標準出力に理由が出る', () => {
  const copy = makeCopy({ withHtml: false });
  try {
    const r = runLaunch(copy.launch, ['-PrintUrl']);
    assert.equal(r.status, 1, `status=${r.status} err=${r.error ?? ''}`);
    const out = decodeStdout(r.stdout);
    assert.ok(out.includes('解読工房.html'), `理由にファイル名がありません: ${out}`);
    assert.ok(out.includes('見つかりませんでした'), `理由が出ていません: ${out}`);
  } finally {
    copy.cleanup();
  }
});

function runShortcut(copy, linkDir) {
  // -PrintUrl を併せて渡し、成功時の通知（Say）も標準出力へ出させる（箱で止まらせない）
  return runLaunch(copy.launch, ['-Shortcut', '-LinkDir', linkDir, '-PrintUrl']);
}

function readUtf16Z(buf, start) {
  let end = start;
  while (buf.readUInt16LE(end) !== 0) end += 2;
  return buf.subarray(start, end).toString('utf16le');
}

// .lnk は COM で読むと英語ロケール環境で項目が空になることがあるため、バイナリを直接解析する。
function parseLnk(buf) {
  assert.equal(buf.readUInt32LE(0), 0x4C, 'lnk の署名が違います');
  const flags = buf.readUInt32LE(20);
  const iconIdx = buf.readInt32LE(56);
  const showCmd = buf.readUInt32LE(60);
  let off = 76;
  if (flags & 0x1) { const sz = buf.readUInt16LE(off); off += 2 + sz; }
  let targetPath = '';
  if (flags & 0x2) {
    const start = off;
    const total = buf.readUInt32LE(off);
    const headerSize = buf.readUInt32LE(off + 4);
    if (headerSize >= 0x24) {
      const lbpOffU = buf.readUInt32LE(off + 28);
      if (lbpOffU) targetPath = readUtf16Z(buf, start + lbpOffU);
    }
    if (!targetPath) {
      const lbpOffA = buf.readUInt32LE(off + 16);
      if (lbpOffA) targetPath = buf.subarray(start + lbpOffA, buf.indexOf(0, start + lbpOffA)).toString('latin1');
    }
    off += total;
  }
  const isUnicode = !!(flags & 0x80);
  const readStr = () => {
    const count = buf.readUInt16LE(off); off += 2;
    if (isUnicode) {
      const s = buf.subarray(off, off + count * 2).toString('utf16le'); off += count * 2; return s;
    }
    const s = buf.subarray(off, off + count).toString('latin1'); off += count; return s;
  };
  let description = ''; let workingDir = ''; let args = ''; let iconLoc = '';
  if (flags & 0x4) description = readStr();
  if (flags & 0x8) readStr();
  if (flags & 0x10) workingDir = readStr();
  if (flags & 0x20) args = readStr();
  if (flags & 0x40) iconLoc = readStr();
  return {
    TargetPath: targetPath, Arguments: args, WorkingDirectory: workingDir,
    IconLocation: `${iconLoc},${iconIdx}`, WindowStyle: showCmd, Description: description,
  };
}

function readShortcutDump(lnk) {
  return parseLnk(fs.readFileSync(lnk));
}

// .lnk の中身が仕様どおりかを確かめる（T46・T47・T53・T54 共通）
function assertLnkContents(lnk, copy) {
  const d = readShortcutDump(lnk);
  const expectedTarget = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.ok(eqPath(d.TargetPath, expectedTarget), `対象が違います: ${d.TargetPath}`);
  assert.equal(d.Arguments, `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${fs.realpathSync.native(copy.launch)}"`);
  assert.ok(eqPath(d.WorkingDirectory, copy.appDir), `作業フォルダが違います: ${d.WorkingDirectory}`);
  assert.ok(d.IconLocation.endsWith(',0'), `アイコンに ,0 がありません: ${d.IconLocation}`);
  assert.ok(eqPath(d.IconLocation.slice(0, -2), path.join(copy.appDir, '解読工房.ico')), `アイコンが違います: ${d.IconLocation}`);
  assert.equal(d.WindowStyle, 7);
  assert.equal(d.Description, '解読工房');
  return d;
}

test('T46 -Shortcut -LinkDir で 解読工房.lnk ができ、中身が仕様どおり', () => {
  const copy = makeCopy();
  try {
    const linkDir = path.join(copy.tmp, 'links');
    fs.mkdirSync(linkDir);
    const r = runShortcut(copy, linkDir);
    assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
    assert.ok(decodeStdout(r.stdout).includes('ショートカットを作りました'), '作成通知が標準出力に出ていません');
    const lnk = path.join(linkDir, '解読工房.lnk');
    assert.ok(fs.existsSync(lnk), '解読工房.lnk ができていません');

    assertLnkContents(lnk, copy);
  } finally {
    copy.cleanup();
  }
});

test('T47 T46 をもう一度動かしても、ショートカットは1つのまま（作り直される）', () => {
  const copy = makeCopy();
  try {
    const linkDir = path.join(copy.tmp, 'links');
    fs.mkdirSync(linkDir);
    const lnk = path.join(linkDir, '解読工房.lnk');
    const r47a = runShortcut(copy, linkDir);
    assert.equal(r47a.status, 0, `1回目 status=${r47a.status} stdout=${decodeStdout(r47a.stdout)} stderr=${decodeStdout(r47a.stderr ?? Buffer.alloc(0))}`);
    assert.ok(fs.existsSync(lnk), '1回目で 解読工房.lnk ができていません');
    // 中身の違うダミーで上書きする（「前からあれば何もしない」実装だとダミーのまま残る）
    fs.writeFileSync(lnk, Buffer.from('dummy-not-a-lnk', 'latin1'));
    const r47b = runShortcut(copy, linkDir);
    assert.equal(r47b.status, 0, `2回目 status=${r47b.status} stdout=${decodeStdout(r47b.stdout)} stderr=${decodeStdout(r47b.stderr ?? Buffer.alloc(0))}`);
    const lnks = fs.readdirSync(linkDir).filter((n) => n.toLowerCase().endsWith('.lnk'));
    assert.deepEqual(lnks, ['解読工房.lnk']);
    assertLnkContents(lnk, copy);
  } finally {
    copy.cleanup();
  }
});

test('T48 名前なしの値を -PrintUrl と一緒に渡してもエラーにならず T41 と同じ URL を出す（ショートカットは作られない）', () => {
  const urlA = printUrlOf(launchPath);
  const before = snapshotDesktopLnk();
  const r = runLaunch(launchPath, ['-PrintUrl', 'foo.png']);
  assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
  const lines = asAsciiLines(r.stdout);
  assert.equal(lines.length, 1, `出力は1行のはず: ${JSON.stringify(lines)}`);
  assert.equal(lines[0], urlA);
  assert.equal(fs.readdirSync(rootDir).filter((n) => n.toLowerCase().endsWith('.lnk')).length, 0, 'root に .lnk ができてはいけません');
  assert.deepEqual(snapshotDesktopLnk(), before, 'デスクトップのショートカットが変わってはいけません');
});

test('T49 -PrintUrl を付けずに動かすと --app=file:/// を持つブラウザのプロセスが10秒以内にできる', { timeout: 90000 }, async () => {
  const url = printUrlOf(launchPath);
  const found49 = await confirmAppOpenAndCleanup(url, () => {
    const r = runLaunch(launchPath, []);
    assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
  });
  console.log(`T49 signal: ${found49.signal}`);
});

test('T50 launch.ps1 に ?? や ?. など PowerShell 7 だけの書き方が無い（5.1 の構文チェックで通る）', () => {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(launchPath));
  assert.equal(text.includes('??'), false, 'launch.ps1 に ?? （null合体演算子）があります');
  assert.equal(text.includes('?.'), false, 'launch.ps1 に ?. （null条件演算子）があります');
  const script = '$t=$null; $e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($env:TEST_PS1_PATH,[ref]$t,[ref]$e); '
    + 'if ($e -and $e.Count -gt 0) { $e | ForEach-Object { Write-Output $_.Message }; exit 1 }';
  const r = runPsCommand(script, { TEST_PS1_PATH: launchPath });
  assert.equal(r.status, 0, `PowerShell 5.1 の構文チェック失敗: ${decodeStdout(r.stdout)} ${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
});

test('T51 launch.ps1 と2つの .bat に http:// や https:// への接続が無い', () => {
  const ps1 = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(launchPath)).toLowerCase();
  assert.equal(ps1.includes('http://') || ps1.includes('https://'), false);
  for (const name of fs.readdirSync(rootDir).filter((n) => n.endsWith('.bat'))) {
    const t = asCp932(fs.readFileSync(path.join(rootDir, name))).toLowerCase();
    assert.equal(t.includes('http://') || t.includes('https://'), false, `${name} に外部接続があります`);
  }
});

test('T52 解読工房を起動.bat を動かすと終了コード0で、T49 と同じプロセスができる', { timeout: 90000 }, async () => {
  const url = printUrlOf(launchPath);
  const found52 = await confirmAppOpenAndCleanup(url, () => {
    const bat = path.join(rootDir, '解読工房を起動.bat');
    const r = spawnSync('cmd.exe', ['/c', bat], { cwd: rootDir, encoding: 'buffer', timeout: 30000 });
    assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
  });
  console.log(`T52 signal: ${found52.signal}`);
});

test('T53 32bit PowerShell でも -Shortcut でショートカットが作れる', (t) => {
  const ps32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64\\WindowsPowerShell\\v1.0\\powershell.exe');
  if (!fs.existsSync(ps32)) {
    t.skip(`32bit PowerShell がありません: ${ps32}`);
    return;
  }
  const copy = makeCopy();
  try {
    const linkDir = path.join(copy.tmp, 'links');
    fs.mkdirSync(linkDir);
    const r = spawnSync(ps32, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', copy.launch, '-Shortcut', '-LinkDir', linkDir, '-PrintUrl'],
      { encoding: 'buffer', timeout: 60000 });
    assert.equal(r.status, 0, `32bit PowerShell 失敗: status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
    const lnk = path.join(linkDir, '解読工房.lnk');
    assert.ok(fs.existsSync(lnk), '解読工房.lnk ができていません');
    assertLnkContents(lnk, copy);
  } finally {
    copy.cleanup();
  }
});

test('T54 角括弧とスペースを含むフォルダに写しても -PrintUrl と -Shortcut が通る', () => {
  const copy = makeCopy({ subdir: '角括弧 [1]' });
  try {
    const url = printUrlOf(copy.launch);
    assertUrlShape(url);
    const decoded = urlToWinPath(url);
    const expected = path.join(copy.appDir, '解読工房.html');
    assert.ok(eqPath(decoded, expected), `復元パス=${decoded} 期待=${expected} URL=${url}`);
    const linkDir = path.join(copy.tmp, 'links');
    fs.mkdirSync(linkDir);
    const r = runShortcut(copy, linkDir);
    assert.equal(r.status, 0, `status=${r.status} err=${r.error ?? ''} stdout=${decodeStdout(r.stdout)} stderr=${decodeStdout(r.stderr ?? Buffer.alloc(0))}`);
    const lnk = path.join(linkDir, '解読工房.lnk');
    assert.ok(fs.existsSync(lnk), '解読工房.lnk ができていません');
    assertLnkContents(lnk, copy);
  } finally {
    copy.cleanup();
  }
});

test('T55 バイト検査：0x80 以上のバイトを含む見本は失敗し、英数字だけの見本は通る', () => {
  assert.doesNotThrow(() => assertAsciiBytes(Buffer.from('abcXYZ012-._~/:%', 'latin1')));
  const bad = Buffer.concat([Buffer.from('abc', 'latin1'), Buffer.from('解', 'utf8')]);
  assert.throws(() => assertAsciiBytes(bad), /3 バイト目.*0xE8/);
});
