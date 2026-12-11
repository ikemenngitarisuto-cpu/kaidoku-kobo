"""tools/review_pr.py の自動テスト（Issue #7 対応）。

gh と agy は偽物（FakeRunner）に差し替えて動かす。本物の agy は呼ばない。
実行: python -m unittest discover -s tests -p "test_*.py" -v

対応するテスト項目ID:
  T60 差分が上限を超えると agyを呼ばずに止まり理由が出る
  T61 PR本文の「#番号」からIssueを見つけ本文が依頼票に入る
  T62 依頼票にAGENTS.mdの全文と差分が入る
  T63 決めた形のJSONが返れば要約が出て終了コード0
  T64 形の違う返答なら生の返答が保存され終了コード1
  T65 --post なしではPRに何も書き込まない
  T66 --post ありでは要約をPRにちょうど1回コメントする
  T67 使用量の欄があれば logs/agy_usage.csv に1行増える
"""
import contextlib
import csv
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import review_pr  # noqa: E402

AGENTS_TEXT = "テスト用AGENTS.md全文です。\n1行目: 常にテストを書くこと。\n2行目: 秘密を書かないこと。\n"
VALID_REVIEW = {
    "判定": "要修正",
    "指摘": [{
        "重大度": "高", "種類": "不具合", "場所": "tools/x.py:3",
        "根拠": "None のときに落ちる", "直し方": "None のときは空文字にする",
    }],
    "テスト項目の確認": [
        {"ID": "T60", "確認": "はい", "理由": "上限を超える差分のテストがある"},
        {"ID": "T61", "確認": "いいえ", "理由": "依頼票の内容を見ていない"},
    ],
}


class FakeRunner:
    """gh と agy の偽物。呼ばれたコマンドを記録し、決めた返答を返す。"""

    def __init__(self, pr_title="テストPR", pr_body="本文です #7 参照", diff="+ 追加行\n",
                 issues=None, agy_stdout=None, agy_code=0):
        self.pr_title = pr_title
        self.pr_body = pr_body
        self.diff = diff
        self.issues = issues or {}
        self.agy_stdout = json.dumps(VALID_REVIEW, ensure_ascii=False) if agy_stdout is None else agy_stdout
        self.agy_code = agy_code
        self.calls = []
        self.agy_cmds = []
        self.issue_calls = []
        self.last_prompt = ""
        self.comments = []

    def __call__(self, cmd, cwd=None):
        self.calls.append((list(cmd), cwd))
        exe = Path(cmd[0]).name.lower()
        if exe.startswith("agy"):
            self.agy_cmds.append(list(cmd))
            arg = cmd[cmd.index("-p") + 1] if "-p" in cmd else ""
            if cwd and "review_request.md" in arg:
                self.last_prompt = (Path(cwd) / "review_request.md").read_text(encoding="utf-8")
            else:
                self.last_prompt = arg
            return self.agy_code, self.agy_stdout, ""
        if exe.startswith("gh") and cmd[1:3] == ["pr", "view"]:
            return 0, json.dumps({"title": self.pr_title, "body": self.pr_body}, ensure_ascii=False), ""
        if exe.startswith("gh") and cmd[1:3] == ["pr", "diff"]:
            return 0, self.diff, ""
        if exe.startswith("gh") and cmd[1:3] == ["issue", "view"]:
            self.issue_calls.append(cmd[3])
            if cmd[3] not in self.issues:
                return 1, "", "GraphQL: Could not resolve to an Issue"
            title, body = self.issues[cmd[3]]
            return 0, json.dumps({"title": title, "body": body}, ensure_ascii=False), ""
        if exe.startswith("gh") and cmd[1:3] == ["pr", "comment"]:
            self.comments.append(cmd[cmd.index("--body") + 1] if "--body" in cmd else "")
            return 0, "", ""
        return 127, "", "unknown fake command: {}".format(cmd)


class ReviewPrTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.agents_path = root / "AGENTS.md"
        self.agents_path.write_text(AGENTS_TEXT, encoding="utf-8")
        self.logs_dir = root / "logs"

    def run_main(self, argv, fake):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = review_pr.main(argv, runner=fake, agents_path=self.agents_path,
                                  logs_dir=self.logs_dir, gh_exe="gh", agy_exe="agy")
        return code, buf.getvalue()

    def default_fake(self, **kw):
        kw.setdefault("issues", {"7": ("作業PR", "Issue本文マーカー。T60からT67まで。")})
        return FakeRunner(**kw)

    def test_T60_diff_over_limit_stops_without_agy(self):
        # T60: 差分が上限（2,000行）を超えると、agyを呼ばずに止まり理由が出る
        diff = "diff --git a/big.py b/big.py\n" + "\n".join("x" for _ in range(2001))
        fake = self.default_fake(diff=diff)
        code, out = self.run_main(["12"], fake)
        self.assertEqual(code, 1)
        self.assertEqual(fake.agy_cmds, [], "agyを呼んではいけない")
        self.assertIn("2000行", out)
        self.assertIn("2002行", out)
        self.assertIn("ファイル別: big.py", out)
        self.assertIn("agyは呼びませんでした", out)

        # ちょうど2,000行は上限以内としてレビューされる
        fake2 = self.default_fake(diff="\n".join("x" for _ in range(2000)))
        code2, _ = self.run_main(["12"], fake2)
        self.assertEqual(code2, 0)
        self.assertEqual(len(fake2.agy_cmds), 1)

    def test_T61_referenced_issue_body_in_prompt(self):
        # T61: PR本文の「#番号」からIssueを見つけ、その本文が依頼票に入る
        fake = self.default_fake(pr_body="対応します #7。ついでに #7 と #99 も参照。")
        code, out = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertIn("参照Issue #7", fake.last_prompt)
        self.assertIn("Issue本文マーカー", fake.last_prompt)
        # 取得に失敗した #99 は依頼票に入らず、重複した #7 は1回だけ取る
        self.assertNotIn("参照Issue #99", fake.last_prompt)
        self.assertEqual(fake.issue_calls.count("7"), 1)
        self.assertIn("参照Issue #99 を取得できませんでした", out)

    def test_T62_prompt_contains_agents_full_text_and_diff(self):
        # T62: 依頼票にAGENTS.mdの全文と差分が入る
        diff = ("diff --git a/tools/x.py b/tools/x.py\n@@ -1 +1 @@\n+ 差分マーカーの行\n")
        fake = self.default_fake(diff=diff)
        code, _ = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertIn("1行目: 常にテストを書くこと。", fake.last_prompt)
        self.assertIn("2行目: 秘密を書かないこと。", fake.last_prompt)
        self.assertIn("+ 差分マーカーの行", fake.last_prompt)
        self.assertIn("本文です #7 参照", fake.last_prompt)
        # 機械検査メモにも変更ファイルとテスト項目ID候補が入る
        self.assertIn("機械検査メモ", fake.last_prompt)
        self.assertIn("tools/x.py", fake.last_prompt)
        self.assertIn("T60", fake.last_prompt)

    def test_issue_ref_extraction_ignores_color_codes(self):
        # T61の続き: 色コード・実体参照・自PR番号をIssue参照と誤認せず、日本語直結の「#7を参照」も拾う
        self.assertEqual(review_pr.referenced_issues("色 #1976d2 と &#10; と #7を参照 と #7", own_num="12"), ["7"])
        self.assertEqual(review_pr.referenced_issues("これは #12 自身", own_num="12"), [])
        self.assertEqual(review_pr.referenced_issues("参照なし"), [])
        # 差分本文中の「+++ b/...」を行ヘッダと誤認しない
        diff = "diff --git a/x.py b/x.py\n@@ -1 +1 @@\n+++ b/not-a-header.py\n"
        self.assertEqual(review_pr.changed_files_from_diff(diff), ["x.py"])

    def test_long_prompt_goes_through_file(self):
        # T62の続き: 長い依頼票は引数に載せず一時ファイル経由で渡る（見聞工房の長い文の扱いと同じ）
        fake = self.default_fake(diff="+ " + "x" * 7000 + "\n+ 後半マーカー\n")
        code, _ = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertIn("review_request.md", " ".join(fake.agy_cmds[0]))
        self.assertIn("後半マーカー", fake.last_prompt)
        self.assertIn("2行目: 秘密を書かないこと。", fake.last_prompt)

    def test_T63_valid_json_prints_summary_exit0(self):
        # T63: 決めた形のJSONが返れば要約が出て、終了コード0
        fake = self.default_fake()
        code, out = self.run_main(["12", "--model", "fake-model"], fake)
        self.assertEqual(code, 0)
        self.assertIn("レビュー結果: 要修正", out)
        self.assertIn("指摘 1件（高1・中0・低0）", out)
        self.assertIn("T60: はい", out)
        self.assertIn("fake-model", out)
        self.assertEqual(len(fake.agy_cmds), 1, "agyは1回だけ呼ぶ")
        self.assertIn("--model", fake.agy_cmds[0])
        self.assertIn("fake-model", fake.agy_cmds[0])
        self.assertIn("-p", fake.agy_cmds[0], "画面なし（-p）で呼ぶ")

    def test_T64_bad_reply_saved_to_logs_exit1(self):
        # T64: 形の違う返答なら、生の返答が保存され、終了コード1
        fake = self.default_fake(agy_stdout="すみません、JSONでは返せませんでした。")
        code, out = self.run_main(["12"], fake)
        self.assertEqual(code, 1)
        saved = sorted(self.logs_dir.glob("*.txt")) if self.logs_dir.exists() else []
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0].read_text(encoding="utf-8"), "すみません、JSONでは返せませんでした。")
        self.assertIn("保存", out)

        # 形はJSONでも中身が決めた形でなければ同じく保存して終了コード1
        bad_shape = json.dumps({"判定": "たぶんOK", "指摘": [], "テスト項目の確認": []}, ensure_ascii=False)
        fake2 = self.default_fake(agy_stdout=bad_shape)
        code2, _ = self.run_main(["12"], fake2)
        self.assertEqual(code2, 1)
        self.assertEqual(len(sorted(self.logs_dir.glob("*.txt"))), 2)

    def test_T65_no_post_does_not_comment(self):
        # T65: --post なしでは、PRに何も書き込まない
        fake = self.default_fake()
        code, _ = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(fake.comments, [])

    def test_T66_post_comments_summary_once(self):
        # T66: --post ありでは、要約をPRにちょうど1回コメントする
        fake = self.default_fake()
        code, out = self.run_main(["12", "--post"], fake)
        self.assertEqual(code, 0)
        self.assertEqual(len(fake.comments), 1)
        self.assertIn("レビュー結果: 要修正", fake.comments[0])
        self.assertIn(fake.comments[0], out, "画面の要約と同じ文がコメントされる")

    def test_T63_envelope_response_as_dict(self):
        # T63の続き: 封筒の response が文字列でなく辞書でも落ちずに要約が出る
        envelope = {"status": "SUCCESS", "response": VALID_REVIEW}
        raw = json.dumps({"event": "result", "result": envelope}, ensure_ascii=False)
        fake = self.default_fake(agy_stdout=raw)
        code, out = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertIn("レビュー結果: 要修正", out)

    def test_T64_nonzero_and_error_envelope_saved(self):
        # T64の続き: agyの終了コードが0でない場合と封筒の状態がERRORの場合も生の返答を保存して終了コード1
        fake = self.default_fake(agy_stdout="agy boom", agy_code=1)
        code, _ = self.run_main(["12"], fake)
        self.assertEqual(code, 1)
        saved = sorted(self.logs_dir.glob("*.txt"))
        self.assertEqual(len(saved), 1)
        self.assertEqual(saved[0].read_text(encoding="utf-8"), "agy boom")

        envelope = {"status": "ERROR", "error": "model unavailable"}
        raw = json.dumps({"event": "result", "result": envelope}, ensure_ascii=False)
        fake2 = self.default_fake(agy_stdout=raw)
        code2, _ = self.run_main(["12"], fake2)
        self.assertEqual(code2, 1)
        self.assertEqual(len(sorted(self.logs_dir.glob("*.txt"))), 2)

    def test_T67_usage_appended_to_csv(self):
        # T67: 使用量の欄があれば、logs/agy_usage.csv に1行増える
        envelope = {"status": "SUCCESS", "response": json.dumps(VALID_REVIEW, ensure_ascii=False),
                    "usage": {"input_tokens": 10, "output_tokens": 5}}
        raw = "\n".join([
            json.dumps({"event": "init", "init": {"model": "fake"}}),
            json.dumps({"event": "result", "result": envelope}, ensure_ascii=False),
        ])
        # 使用量の欄が無ければファイルを作らない
        plain = self.default_fake()
        code0, _ = self.run_main(["12"], plain)
        self.assertEqual(code0, 0)
        csv_path = self.logs_dir / "agy_usage.csv"
        self.assertFalse(csv_path.exists())

        fake = self.default_fake(agy_stdout=raw)
        code, _ = self.run_main(["12"], fake)
        self.assertEqual(code, 0)
        self.assertTrue(csv_path.exists())
        self.assertTrue(csv_path.read_bytes().startswith(b"\xef\xbb\xbf"), "BOM付きUTF-8")
        rows = list(csv.reader(io.StringIO(csv_path.read_text(encoding="utf-8-sig"))))
        self.assertEqual(rows[0], ["日時", "PR番号", "モデル", "使用量"])
        self.assertEqual(len(rows), 2, "見出し＋データ1行")
        self.assertEqual(rows[1][1], "12")
        self.assertIn("input_tokens", rows[1][3])

        code2, _ = self.run_main(["12"], fake)
        self.assertEqual(code2, 0)
        rows2 = list(csv.reader(io.StringIO(csv_path.read_text(encoding="utf-8-sig"))))
        self.assertEqual(len(rows2), 3, "もう1回で1行増える")


if __name__ == "__main__":
    unittest.main()
