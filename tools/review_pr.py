#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""PRの差分を agy（Gemini）に自動でレビューさせる道具（Issue #7）。

使い方:
  python tools/review_pr.py <PR番号> [--model <モデル名>] [--post]

- gh で PRの題名・本文・差分を取り、本文が「#番号」で参照する Issue の本文も取る。
- 依頼票（agyへの指示）に AGENTS.md の全文・PR本文・参照Issue・差分を入れる。
- 差分が上限（初期値2,000行）を超えたら agy を呼ばずに止まる。
- agy は見聞工房（kenbun.py）と同じ呼び方で、公式のまま画面なし1回だけ呼ぶ。
- 返答は決めた形のJSONだけとし、形が違う場合は生の返答を logs/ に保存して終了コード1。
- --post のときだけ、要約を同じ内容でPRにコメントする。

終了コード: 0 = レビュー完了 / 1 = 失敗（取得失敗・差分超過・形が違う返答など）
標準ライブラリだけで動く（Python 3.8 以上）。
"""
import argparse
import csv
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_AGENTS_PATH = REPO_ROOT / "AGENTS.md"
DEFAULT_LOGS_DIR = REPO_ROOT / "logs"
MAX_DIFF_LINES = 2000
LONG_PROMPT = 6000  # これより長い依頼票は一時フォルダのファイルにして読ませる（見聞工房と同じ扱い）
AGY_TIMEOUT_SEC = 600

VERDICTS = ("OK", "要修正", "要確認")
SEVERITIES = ("高", "中", "低")
KINDS = ("不具合", "AGENTS.md違反", "テスト不足", "その他")
TEST_RESULTS = ("はい", "いいえ", "不明")

NO_AGY_MSG = ("agy（Antigravity CLI）が見つかりません。PowerShell で次を実行して入れてください:\n"
              "  irm https://antigravity.google/cli/install.ps1 | iex\n"
              "入れたあと、新しいターミナルで agy を一度起動し、Google AI Pro のアカウントでログインしてください。")


class ReviewError(Exception):
    pass


def default_runner(cmd, cwd=None):
    """コマンドを実行して (終了コード, 標準出力, 標準エラー) を返す。時間切れは 124。"""
    try:
        p = subprocess.run(cmd, cwd=cwd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=AGY_TIMEOUT_SEC + 90)
        return p.returncode, p.stdout.decode("utf-8", "replace"), p.stderr.decode("utf-8", "replace")
    except subprocess.TimeoutExpired as e:
        out = e.stdout.decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
        err = e.stderr.decode("utf-8", "replace") if isinstance(e.stderr, bytes) else (e.stderr or "")
        return 124, out, err
    except FileNotFoundError as e:
        return 127, "", str(e)


def find_exe(name):
    return shutil.which(name)


def _run_json(runner, cmd, what):
    code, out, err = runner(cmd, None)
    if code != 0:
        raise ReviewError("{}: {}".format(what, (err or out).strip()[-500:]))
    try:
        data = json.loads(out)
    except Exception:
        raise ReviewError("{}の結果をJSONとして読めませんでした".format(what))
    return data if isinstance(data, dict) else {}


def gh_pr_info(pr_num, runner, gh):
    data = _run_json(runner, [gh, "pr", "view", str(pr_num), "--json", "title,body"], "PRの取得")
    return str(data.get("title") or ""), str(data.get("body") or "")


def gh_diff(pr_num, runner, gh):
    code, out, err = runner([gh, "pr", "diff", str(pr_num)], None)
    if code != 0:
        raise ReviewError("差分の取得: {}".format((err or out).strip()[-500:]))
    return out


def gh_issue_info(num, runner, gh):
    data = _run_json(runner, [gh, "issue", "view", str(num), "--json", "title,body"],
                     "Issue #{}の取得".format(num))
    return str(data.get("title") or ""), str(data.get("body") or "")


ISSUE_REF_RE = re.compile(r"(?<![0-9A-Za-z/&])#([1-9]\d*)(?![0-9A-Za-z])")
TEST_ID_RE = re.compile(r"(?<![A-Za-z0-9])T\d+(?!\d)")
REQUIRED_PR_HEADINGS = ("変えたこと", "確かめ方", "自信のないところ", "対応したテスト項目ID")


def referenced_issues(pr_body, own_num=None):
    """PR本文の「#番号」参照を、重複を取り除いて順番に集める。

    色コード（#1976d2）やURLアンカー（/#123）、実体参照（&#10;）は拾わない。
    own_num を渡すと、そのPR自身の番号は除く。
    """
    seen = []
    for m in ISSUE_REF_RE.finditer(pr_body or ""):
        if m.group(1) == str(own_num or ""):
            continue
        if m.group(1) not in seen:
            seen.append(m.group(1))
    return seen


def _header_path(line):
    """「diff --git」行から b/ 側のパスを取り出す。クォート付きパスにも一応対応する。"""
    if '"' in line:
        for q in re.findall(r'"([^"]+)"', line):
            if q.startswith("b/"):
                return q[2:]
        return None
    parts = line.split()
    if len(parts) >= 4 and parts[3].startswith("b/"):
        return parts[3][2:]
    return None


def changed_files_from_diff(diff):
    """差分のヘッダから変更ファイルの一覧を順番に取り出す（重複なし）。"""
    files = []
    for line in (diff or "").splitlines():
        if line.startswith("diff --git "):
            path = _header_path(line)
            if path and path != "/dev/null" and path not in files:
                files.append(path)
    return files


def diff_file_line_counts(diff):
    """「diff --git」単位で差分の行数を数える。"""
    counts = {}
    current = None
    for line in (diff or "").splitlines():
        if line.startswith("diff --git "):
            current = _header_path(line) or "(不明)"
            counts.setdefault(current, 0)
        if current is not None:
            counts[current] += 1
    return counts


def preflight_memo(diff, pr_body, issue_bodies):
    """agyに渡す前に機械的に拾える事実を依頼票の冒頭に添えるメモを作る。"""
    files = changed_files_from_diff(diff)
    headings = [(h, h in (pr_body or "")) for h in REQUIRED_PR_HEADINGS]
    ids = []
    for text in [pr_body or ""] + [b or "" for b in issue_bodies]:
        for m in TEST_ID_RE.findall(text):
            if m not in ids:
                ids.append(m)
    L = ["【機械検査メモ】（プログラムが機械的に抽出した候補です。最終判断は依頼票の本文で行ってください）",
         "変更ファイル: {}".format("、".join(files) if files else "（抽出できませんでした）"),
         "PR本文の必須項目: " + " / ".join("{}={}".format(h, "あり" if ok else "なし") for h, ok in headings),
         "テスト項目ID候補: {}".format("、".join(ids) if ids else "（なし）")]
    return "\n".join(L)


def build_prompt(agents_md, pr_num, pr_title, pr_body, issues, diff):
    """agyへの依頼票を作る。issues は (番号文字列, 題名, 本文) の組のリスト。"""
    L = ["あなたは「見聞工房」の検品役です。書き手のMuseとは別の立場で、次のPRの差分をレビューしてください。"
         "不具合・AGENTS.md違反・テストの甘さを見つけるのが仕事です。同意や無難なまとめは要りません。",
         "読むだけ。ファイルの作成・書き換えやコマンドの実行はしないでください。", "",
         preflight_memo(diff, pr_body, [b for _, _, b in issues]), "",
         "【AGENTS.md全文】", agents_md.strip(), "",
         "【PR #{}】".format(pr_num), "題名: {}".format(pr_title), "本文:", pr_body.strip() or "（本文なし）", ""]
    for num, title, body in issues:
        L += ["【参照Issue #{}】".format(num), "題名: {}".format(title), "本文:", body.strip() or "（本文なし）", ""]
    L += ["【差分】", "```", diff.rstrip("\n"), "```", "",
          "守ること:",
          "- 指摘は、差分のどこが問題かを場所で示し、根拠と直し方を添える。問題がなければ指摘は空の配列にする。",
          "- 参照Issueにテスト項目（ID）がある場合は、IDごとに、テストが本当にその項目を確かめているかを 確認 欄で答える。"
          "テストが無かったり項目とずれていたりしたら いいえ にし、判断できなければ 不明 にする。",
          "- 文章は日本語。結果は次の形のJSONだけで返す。本文や説明文は付けない（値は例）:",
          '{"判定":"要修正","指摘":[{"重大度":"高","種類":"不具合","場所":"tools/x.py:12",'
          '"根拠":"なぜ問題か","直し方":"どう直すか"}],'
          '"テスト項目の確認":[{"ID":"T1","確認":"はい","理由":"どのテストが確かめているか"}]}',
          "判定 は OK・要修正・要確認 のどれか。重大度 は 高・中・低 のどれか。"
          "種類 は 不具合・AGENTS.md違反・テスト不足・その他 のどれか。確認 は はい・いいえ・不明 のどれか。",
          "- 参照Issueの個別の制約（触ってよいファイル等）は、AGENTS.mdの一般ルールより優先してください。"
          "例えば「触ってよいファイル」に無いGUI向けの要求（アイコン同梱など）をこのPRの指摘にしないでください。",
          "- 差分に秘密情報らしき値があっても、指摘にその値を転記せず「秘密情報らしき値」とだけ書いて場所を示してください。"]
    return "\n".join(L) + "\n=== END OF REQUEST ===\n"


def extract_json(text):
    """文章の中からJSONオブジェクトを取り出す。見つからなければ None。"""
    if not isinstance(text, str) or not text:
        return None
    cands = re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
    i, j = text.find("{"), text.rfind("}")
    if i != -1 and j > i:
        cands.append(text[i:j + 1])
    for c in cands:
        try:
            v = json.loads(c)
            if isinstance(v, dict):
                return v
        except Exception:
            continue
    return None


def _looks_like_envelope(d):
    return isinstance(d, dict) and "status" in d and ("response" in d or "structured_output" in d or "error" in d)


def _find_envelope(obj, depth=0):
    if depth > 4:
        return None
    if _looks_like_envelope(obj):
        return obj
    if isinstance(obj, dict):
        for v in obj.values():
            r = _find_envelope(v, depth + 1)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _find_envelope(v, depth + 1)
            if r is not None:
                return r
    return None


def split_agy_output(raw):
    """agyの生の返答から (封筒, 解析したレビューJSON, 使用量) を取り出す。

    封筒は stream-json の result イベントの中身（見聞工房の parse_agy_output と同じ読み方）。
    どれか取れない項目は None。
    """
    envelope = None
    for line in (raw or "").splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            obj = json.loads(line)
        except Exception:
            continue
        if not isinstance(obj, dict):
            continue
        ev = obj.get("event") or obj.get("type")
        pl = obj.get(ev) if isinstance(ev, str) and isinstance(obj.get(ev), dict) else \
            (obj.get("payload") if isinstance(obj.get("payload"), dict) else obj)
        if ev == "result":
            envelope = _find_envelope(pl) or pl
    if envelope is None:
        try:
            envelope = _find_envelope(json.loads(raw))
        except Exception:
            pass
    if envelope is None:
        for line in reversed((raw or "").splitlines()):
            line = line.strip()
            if line.startswith("{"):
                try:
                    envelope = _find_envelope(json.loads(line))
                except Exception:
                    continue
                if envelope is not None:
                    break
    parsed = None
    if isinstance(envelope, dict):
        so = envelope.get("structured_output")
        if isinstance(so, str):
            so = extract_json(so)
        if isinstance(so, dict) and so:
            parsed = so
        else:
            resp = envelope.get("response")
            if isinstance(resp, dict) and resp:
                parsed = resp
            elif isinstance(resp, str):
                parsed = extract_json(resp)
    if parsed is None and envelope is None:
        parsed = extract_json(raw or "")
    # 使用量は封筒の実測値だけを台帳に書く。返答本文（モデルの申告）は数字の根拠にしない。
    usage = envelope.get("usage") if isinstance(envelope, dict) else None
    return envelope, parsed, usage


def validate_review(obj):
    """レビューJSONの形を確かめる。問題があれば理由のリストを返す（空なら正常）。"""
    errors = []
    if not isinstance(obj, dict):
        return ["返答がJSONオブジェクトではありません"]
    verdict = obj.get("判定")
    if verdict not in VERDICTS:
        errors.append("判定 が {} のどれかになっていません: {!r}".format("・".join(VERDICTS), verdict))
    findings = obj.get("指摘")
    if not isinstance(findings, list):
        errors.append("指摘 が配列になっていません")
        findings = []
    for i, f in enumerate(findings):
        where = "指摘[{}]".format(i + 1)
        if not isinstance(f, dict):
            errors.append("{} がオブジェクトになっていません".format(where))
            continue
        if f.get("重大度") not in SEVERITIES:
            errors.append("{} の重大度 が 高・中・低 のどれかになっていません: {!r}".format(where, f.get("重大度")))
        if f.get("種類") not in KINDS:
            errors.append("{} の種類 が 不具合・AGENTS.md違反・テスト不足・その他 のどれかになっていません: {!r}".format(where, f.get("種類")))
        for key in ("場所", "根拠", "直し方"):
            if not isinstance(f.get(key), str) or not f[key].strip():
                errors.append("{} の{} が空です".format(where, key))
    checks = obj.get("テスト項目の確認")
    if not isinstance(checks, list):
        errors.append("テスト項目の確認 が配列になっていません")
        checks = []
    for i, c in enumerate(checks):
        where = "テスト項目の確認[{}]".format(i + 1)
        if not isinstance(c, dict):
            errors.append("{} がオブジェクトになっていません".format(where))
            continue
        if not isinstance(c.get("ID"), str) or not c["ID"].strip():
            errors.append("{} のID が空です".format(where))
        if c.get("確認") not in TEST_RESULTS:
            errors.append("{} の確認 が はい・いいえ・不明 のどれかになっていません: {!r}".format(where, c.get("確認")))
        if not isinstance(c.get("理由"), str) or not c["理由"].strip():
            errors.append("{} の理由 が空です".format(where))
    return errors


def _one_line(text):
    return " ".join(str(text or "").split())


def summarize(pr_num, review, model):
    """レビュー結果の短い日本語要約を作る（画面表示とPRコメントで同じ文を使う）。"""
    findings = review.get("指摘") or []
    checks = review.get("テスト項目の確認") or []
    counts = {s: sum(1 for f in findings if f.get("重大度") == s) for s in SEVERITIES}
    model_label = model or "agy の既定モデル"
    L = ["PR #{} レビュー結果: {}（モデル: {}）".format(pr_num, review.get("判定"), model_label),
         "指摘 {}件（高{}・中{}・低{}）".format(len(findings), counts["高"], counts["中"], counts["低"])]
    for f in findings[:10]:
        L.append("- [{}／{}] {} — 根拠: {} / 直し方: {}".format(
            f.get("重大度"), f.get("種類"), _one_line(f.get("場所")),
            _one_line(f.get("根拠")), _one_line(f.get("直し方"))))
    if len(findings) > 10:
        L.append("- ほか{}件の指摘があります".format(len(findings) - 10))
    if checks:
        L.append("テスト項目: " + " / ".join(
            "{}: {}（{}）".format(c.get("ID"), c.get("確認"), _one_line(c.get("理由"))) for c in checks))
    else:
        L.append("テスト項目: 確認なし")
    return "\n".join(L)


def append_usage(logs_dir, pr_num, model, usage):
    """使用量があれば logs/agy_usage.csv（BOM付きUTF-8）に1行追記する。追記したら True。"""
    if usage is None:
        return False
    logs_dir = Path(logs_dir)
    logs_dir.mkdir(parents=True, exist_ok=True)
    path = logs_dir / "agy_usage.csv"
    is_new = not path.exists() or path.stat().st_size == 0
    usage_text = usage if isinstance(usage, str) else json.dumps(usage, ensure_ascii=False)
    with open(str(path), "a", encoding="utf-8", newline="") as f:
        if is_new:
            f.write("\ufeff")
            csv.writer(f, lineterminator="\r\n").writerow(["日時", "PR番号", "モデル", "使用量"])
        csv.writer(f, lineterminator="\r\n").writerow(
            [dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S"), str(pr_num), model or "", usage_text])
    return True


def save_raw(logs_dir, raw):
    """agyの生の返答を logs/ に保存してパスを返す。"""
    logs_dir = Path(logs_dir)
    logs_dir.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
    path = logs_dir / "review_result_{}.txt".format(stamp)
    n = 2
    while path.exists():
        path = logs_dir / "review_result_{}_{}.txt".format(stamp, n)
        n += 1
    path.write_text(raw or "", encoding="utf-8")
    return path


def invoke_agy(agy, prompt, model, runner):
    """agy を見聞工房と同じ呼び方で1回だけ呼ぶ。(終了コード, 標準出力, 標準エラー) を返す。

    長い依頼票は引数に載せず、一時フォルダのファイルにして読ませる（見聞工房の扱いと同じ）。
    """
    def build_cmd(arg):
        cmd = [agy, "-p", arg, "--output-format", "stream-json",
               "--print-timeout", "{}s".format(AGY_TIMEOUT_SEC)]
        if model:
            cmd += ["--model", model]
        return cmd

    if len(prompt) <= LONG_PROMPT:
        return runner(build_cmd(prompt), None)
    with tempfile.TemporaryDirectory(prefix="review_pr_") as td:
        (Path(td) / "review_request.md").write_text(prompt, encoding="utf-8")
        short = ("作業フォルダの review_request.md が依頼票です。末尾の === END OF REQUEST === が見えるまで全文を読んでください。"
                 "ファイルの作成・変更やコマンドの実行はしないでください。"
                 "結果は依頼票の指示どおりJSONだけで返してください。")
        return runner(build_cmd(short), td)


def post_comment(pr_num, summary, runner, gh):
    return runner([gh, "pr", "comment", str(pr_num), "--body", summary], None)


def _setup_stdio():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def main(argv=None, runner=None, agents_path=None, logs_dir=None, max_diff_lines=MAX_DIFF_LINES,
         gh_exe=None, agy_exe=None):
    _setup_stdio()
    ap = argparse.ArgumentParser(description="PRの差分をagyに自動でレビューさせる（Issue #7）")
    ap.add_argument("pr", help="PR番号")
    ap.add_argument("--model", default=None, help="agyに使うモデル名（省略時はagyの既定モデル）")
    ap.add_argument("--post", action="store_true", help="要約をPRにコメントする（既定では画面に出すだけ）")
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[1-9][0-9]*", str(args.pr)):
        ap.error("PR番号は正の整数で指定してください: {}".format(args.pr))

    runner = runner or default_runner
    agents_path = Path(agents_path) if agents_path else DEFAULT_AGENTS_PATH
    logs_dir = Path(logs_dir) if logs_dir else DEFAULT_LOGS_DIR

    gh = gh_exe or find_exe("gh")
    if not gh:
        print("gh（GitHub CLI）が見つかりません。PATHに入れてログインしてから、もう一度試してください。")
        return 1
    try:
        pr_title, pr_body = gh_pr_info(args.pr, runner, gh)
        diff = gh_diff(args.pr, runner, gh)
    except ReviewError as e:
        print("PRを取得できませんでした: {}".format(e))
        return 1

    diff_lines = len(diff.splitlines())
    if diff_lines > max_diff_lines:
        print("差分が{}行を超えているため、レビューを止めます（{}行）。".format(max_diff_lines, diff_lines))
        for path, count in sorted(diff_file_line_counts(diff).items(), key=lambda kv: -kv[1])[:3]:
            print("ファイル別: {} {}行".format(path, count))
        print("agyは呼びませんでした。差分を小さくするか、PRを分けてからもう一度試してください。")
        return 1

    issues = []
    for num in referenced_issues(pr_body, own_num=args.pr):
        try:
            title, body = gh_issue_info(num, runner, gh)
            issues.append((num, title, body))
        except ReviewError:
            print("参照Issue #{} を取得できませんでした（依頼票には入れません）".format(num))

    try:
        agents_md = agents_path.read_text(encoding="utf-8-sig")
    except OSError as e:
        print("AGENTS.md を読み込めませんでした（{}）: {}".format(agents_path, e))
        return 1

    prompt = build_prompt(agents_md, args.pr, pr_title, pr_body, issues, diff)

    agy = agy_exe or find_exe("agy")
    if not agy:
        print(NO_AGY_MSG)
        return 1

    print("agy にレビューを頼んでいます（PR #{}, 差分{}行）…".format(args.pr, diff_lines), flush=True)
    code, out, err = invoke_agy(agy, prompt, args.model, runner)
    envelope, parsed, usage = split_agy_output(out)
    append_usage(logs_dir, args.pr, args.model, usage)

    if code != 0:
        saved = save_raw(logs_dir, out if out.strip() else err)
        print("agy の呼び出しに失敗しました（終了コード{}）。生の返答を保存しました: {}".format(code, saved))
        detail = (err or out).strip()
        if detail:
            print(detail[-1200:])
        return 1

    errors = []
    if isinstance(envelope, dict) and str(envelope.get("status") or "").upper() == "ERROR":
        errors.append("返答の状態がエラーです: {}".format(str(envelope.get("error") or "")[:300]))
    errors += validate_review(parsed) if parsed is not None else ["返答をJSONとして読めませんでした"]
    if errors:
        saved = save_raw(logs_dir, out)
        print("agyの返答が決めた形と違うため、生の返答を保存して終了します: {}".format(saved))
        for e in errors:
            print("- {}".format(e))
        return 1

    summary = summarize(args.pr, parsed, args.model)
    print("")
    print(summary)
    if args.post:
        pcode, _, perr = post_comment(args.pr, summary, runner, gh)
        if pcode != 0:
            print("PRへのコメントに失敗しました: {}".format((perr or "").strip()[-500:]))
            return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
